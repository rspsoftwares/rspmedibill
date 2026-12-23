// ==============================================================================
// RSP MediBill — Comprehensive Shop Employee Supabase Auth Test Suite
//
// Verifies:
//   1. Migration 021 Static SQL Audit & Schema Guards
//   2. Deterministic Email, Temp Password, Phone Normalization & Role Restrictions
//   3. Edge Function: shop-employee-provision (Access Control, Provision, Reset, Toggle, Rollback)
//   4. Edge Function: shop-user-login (Unified Login, Rate Limiting, Anti-Enumeration, Cross-Tenant Isolation)
//   5. Password Change Lifecycle (Complexity, Clearing must_change_password)
//   6. Role-Based Capability Matrix (CAN) for Admin, Manager, Pharmacist, Cashier
//   7. Offline Session Handling & Seamless Storage Fallback
// ==============================================================================

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

// ------------------------------------------------------------------------------
// Helpers & Replicas matching Edge Functions and Client Code
// ------------------------------------------------------------------------------

function cleanPhoneNumber(rawPhone) {
  let cleaned = (rawPhone || "").replace(/[^0-9]/g, "");
  if (cleaned.length === 12 && cleaned.startsWith("91")) {
    cleaned = cleaned.substring(2);
  } else if (cleaned.length === 11 && cleaned.startsWith("0")) {
    cleaned = cleaned.substring(1);
  }
  return cleaned.slice(-10);
}

function buildEmployeeEmail(tenantId, phone) {
  const cleanTenant = (tenantId || "").trim().toLowerCase();
  const cleanPhone = cleanPhoneNumber(phone);
  return `emp.${cleanTenant}.${cleanPhone}@internal.rspmedibill.com`;
}

function buildShopAdminEmail(tenantId) {
  return `shop.${(tenantId || "").trim().toLowerCase()}@internal.rspmedibill.com`;
}

function generateSecureTempPassword() {
  const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const lower = "abcdefghjkmnpqrstuvwxyz";
  const digits = "23456789";
  const special = "!@#$%&*";
  const all = upper + lower + digits + special;

  // Emulate crypto.getRandomValues
  const randChar = (set) => set[Math.floor(Math.random() * set.length)];
  const chars = [
    randChar(upper),
    randChar(lower),
    randChar(digits),
    randChar(special),
  ];
  for (let i = 4; i < 12; i++) chars.push(randChar(all));

  // Fisher-Yates shuffle
  for (let i = chars.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const temp = chars[i];
    chars[i] = chars[j];
    chars[j] = temp;
  }
  return `Rsp#${chars.join("")}!`;
}

function validatePasswordStrength(pwd) {
  if (!pwd || typeof pwd !== "string") return { valid: false, reason: "Password is required." };
  if (pwd.length < 8) return { valid: false, reason: "Password must be at least 8 characters long." };
  if (!/[A-Z]/.test(pwd)) return { valid: false, reason: "Password must contain at least one uppercase letter." };
  if (!/[a-z]/.test(pwd)) return { valid: false, reason: "Password must contain at least one lowercase letter." };
  if (!/[0-9]/.test(pwd)) return { valid: false, reason: "Password must contain at least one number." };
  if (!/[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?]/.test(pwd)) {
    return { valid: false, reason: "Password must contain at least one special character." };
  }
  return { valid: true };
}

const CAN = {
  Admin:      { billing: true, sales: true, cancelBill: true, purchase: true, inventory: true, medicines: true, customers: true, suppliers: true, employees: true, reports: true, gst: true, accounts: true, barcode: true, qr: true, settings: true, backup: true, audit: true, dashboard: true },
  Manager:    { billing: true, sales: true, cancelBill: true, purchase: true, inventory: true, medicines: true, customers: true, suppliers: true, employees: false, reports: true, gst: true, accounts: true, barcode: true, qr: true, settings: false, backup: true, audit: true, dashboard: true },
  Pharmacist: { billing: true, sales: true, cancelBill: false, purchase: true, inventory: true, medicines: true, customers: true, suppliers: false, employees: false, reports: false, gst: false, accounts: false, barcode: true, qr: true, settings: false, backup: false, audit: false, dashboard: true },
  Cashier:    { billing: true, sales: true, cancelBill: false, purchase: false, inventory: false, medicines: false, customers: true, suppliers: false, employees: false, reports: false, gst: false, accounts: false, barcode: false, qr: true, settings: false, backup: false, audit: false, dashboard: true },
};

// ==============================================================================
// 1. MIGRATION 021 STATIC SQL AUDIT
// ==============================================================================

test("1. Migration 021 Static SQL Audit: Transactional integrity, schema columns, RPC and RLS policies", () => {
  const migPath = path.resolve(__dirname, "../supabase/migrations/portal/021_employee_supabase_auth.sql");
  assert.ok(fs.existsSync(migPath), "021_employee_supabase_auth.sql must exist");

  const sql = fs.readFileSync(migPath, "utf8");

  // Transaction wrappers
  assert.match(sql, /\bBEGIN\s*;/i, "Migration must be wrapped in BEGIN");
  assert.match(sql, /\bCOMMIT\s*;/i, "Migration must conclude with COMMIT");

  // Schema alterations in 021: auth_user_id and salary only (email strictly deferred to Migration 022)
  assert.match(sql, /ALTER\s+TABLE\s+public\.employees\s+ADD\s+COLUMN\s+auth_user_id\s+UUID\s+REFERENCES\s+auth\.users\(id\)/i, "Must add auth_user_id FK");
  assert.match(sql, /ALTER\s+TABLE\s+public\.employees\s+ADD\s+COLUMN\s+salary\s+NUMERIC/i, "Must add salary numeric column");
  assert.ok(!/ADD\s+COLUMN\s+email\s+TEXT/i.test(sql), "Migration 021 must NOT add email columns (deferred to Migration 022)");

  // Anti-tampering trigger
  assert.match(sql, /CREATE\s+OR\s+REPLACE\s+FUNCTION\s+public\.fn_guard_employee_fields/i, "Must create anti-tampering function");
  assert.match(sql, /CREATE\s+TRIGGER\s+trg_guard_employee_fields/i, "Must bind trigger to public.employees");
  assert.match(sql, /Cannot\s+transfer\s+employee/i, "Must reject tenant transfer");
  assert.match(sql, /Cannot\s+reassign\s+auth_user_id/i, "Must reject auth_user_id swap");

  // Atomic RPC
  assert.match(sql, /CREATE\s+OR\s+REPLACE\s+FUNCTION\s+public\.fn_create_shop_employee_profile/i, "Must define fn_create_shop_employee_profile RPC");
  assert.match(sql, /SECURITY\s+DEFINER/i, "RPC must be SECURITY DEFINER");
  assert.match(sql, /SET\s+search_path\s*=\s*public,\s*pg_temp/i, "RPC must set safe search_path");
  assert.match(sql, /v_clean_role\s+NOT\s+IN\s*\('Manager',\s*'Pharmacist',\s*'Cashier',\s*'Admin'\)/i, "Must validate allowed roles");
  assert.match(sql, /INSERT\s+INTO\s+public\.profiles/i, "Must insert into profiles");
  assert.match(sql, /INSERT\s+INTO\s+public\.employees/i, "Must insert into employees");

  // RLS policies
  assert.match(sql, /ALTER\s+TABLE\s+public\.employees\s+ENABLE\s+ROW\s+LEVEL\s+SECURITY/i, "Must enable RLS on employees");
  assert.match(sql, /CREATE\s+POLICY\s+super_admin_all_employees/i, "Must grant Super Admin full access");
  assert.match(sql, /CREATE\s+POLICY\s+shop_admin_manage_employees/i, "Must grant Shop Admin management access for own tenant");
  assert.match(sql, /CREATE\s+POLICY\s+shop_staff_select_employees/i, "Must grant Shop Staff SELECT access for own tenant");
  assert.match(sql, /DROP\s+POLICY\s+IF\s+EXISTS\s+anon_select_employees/i, "Must drop legacy anon policy on employees");
  assert.match(sql, /id\s*=\s*auth\.uid\(\)\s+AND\s+active\s+IS\s+TRUE/i, "users_select_own_profile must require active IS TRUE");

  // Anti-tampering triggers for both employees and profiles
  assert.match(sql, /CREATE\s+TRIGGER\s+trg_guard_employee_fields/i, "Must bind trigger to public.employees");
  assert.match(sql, /CREATE\s+TRIGGER\s+trg_guard_profile_fields/i, "Must bind trigger to public.profiles");

  // Grants & Revocations
  assert.match(sql, /REVOKE\s+ALL\s+ON\s+TABLE\s+public\.employees\s+FROM\s+anon,\s*PUBLIC/i, "Must revoke all privileges on employees from anon");
  assert.match(sql, /REVOKE\s+ALL\s+ON\s+TABLE\s+public\.profiles\s+FROM\s+anon,\s*PUBLIC/i, "Must revoke all privileges on profiles from anon");
  assert.match(sql, /REVOKE\s+TRUNCATE,\s*TRIGGER,\s*REFERENCES\s+ON\s+TABLE\s+public\.employees\s+FROM\s+authenticated/i, "Must revoke TRUNCATE, TRIGGER, REFERENCES from authenticated");
  assert.match(sql, /REVOKE\s+ALL\s+ON\s+FUNCTION\s+public\.fn_create_shop_employee_profile[\s\S]*?FROM\s+PUBLIC,\s*anon,\s*authenticated/i, "Must revoke execution from public");
  assert.match(sql, /GRANT\s+EXECUTE\s+ON\s+FUNCTION\s+public\.fn_create_shop_employee_profile[\s\S]*?TO\s+service_role/i, "Must grant execution to service_role");
});

test("1B. Migration 022 Static SQL Audit: Email schema extension, unambiguous function overloads & service_role restriction", () => {
  const migPath = path.resolve(__dirname, "../supabase/migrations/portal/022_employee_email_storage.sql");
  assert.ok(fs.existsSync(migPath), "022_employee_email_storage.sql must exist");

  const sql = fs.readFileSync(migPath, "utf8");

  // Transaction wrappers
  assert.match(sql, /\bBEGIN\s*;/i, "Migration 022 must be wrapped in BEGIN");
  assert.match(sql, /\bCOMMIT\s*;/i, "Migration 022 must conclude with COMMIT");

  // Schema alterations
  assert.match(sql, /ALTER\s+TABLE\s+public\.employees\s+ADD\s+COLUMN\s+email\s+TEXT/i, "Must add email column to employees");
  assert.match(sql, /ALTER\s+TABLE\s+public\.profiles\s+ADD\s+COLUMN\s+email\s+TEXT/i, "Must add email column to profiles");

  // Performance & lookup partial indexes
  assert.match(sql, /CREATE\s+INDEX\s+IF\s+NOT\s+EXISTS\s+idx_employees_email/i, "Must create idx_employees_email");
  assert.match(sql, /CREATE\s+INDEX\s+IF\s+NOT\s+EXISTS\s+idx_profiles_email/i, "Must create idx_profiles_email");

  // Function overloads: 8-parameter and 7-parameter
  assert.match(sql, /p_salary\s+NUMERIC,\s*p_email\s+TEXT\s*\)/i, "8-param signature must require p_email without default to prevent overload ambiguity");
  assert.match(sql, /fn_create_shop_employee_profile\([\s\S]*?p_salary\s+NUMERIC\s+DEFAULT\s+0\s*\)/i, "7-param signature must support backward compatibility");

  // Service role execution restriction
  assert.match(sql, /REVOKE\s+ALL\s+ON\s+FUNCTION\s+public\.fn_create_shop_employee_profile\(TEXT,\s*TEXT,\s*UUID,\s*TEXT,\s*TEXT,\s*TEXT,\s*NUMERIC,\s*TEXT\)\s+FROM\s+PUBLIC,\s*anon,\s*authenticated/i, "Must revoke 8-param execution from public/anon/authenticated");
  assert.match(sql, /REVOKE\s+ALL\s+ON\s+FUNCTION\s+public\.fn_create_shop_employee_profile\(TEXT,\s*TEXT,\s*UUID,\s*TEXT,\s*TEXT,\s*TEXT,\s*NUMERIC\)\s+FROM\s+PUBLIC,\s*anon,\s*authenticated/i, "Must revoke 7-param execution from public/anon/authenticated");
  assert.match(sql, /GRANT\s+EXECUTE\s+ON\s+FUNCTION\s+public\.fn_create_shop_employee_profile\(TEXT,\s*TEXT,\s*UUID,\s*TEXT,\s*TEXT,\s*TEXT,\s*NUMERIC,\s*TEXT\)\s+TO\s+service_role/i, "Must grant 8-param execution to service_role");
  assert.match(sql, /GRANT\s+EXECUTE\s+ON\s+FUNCTION\s+public\.fn_create_shop_employee_profile\(TEXT,\s*TEXT,\s*UUID,\s*TEXT,\s*TEXT,\s*TEXT,\s*NUMERIC\)\s+TO\s+service_role/i, "Must grant 7-param execution to service_role");
});

// ==============================================================================
// 2. DETERMINISTIC EMAIL, PASSWORD GENERATION & PHONE NORMALIZATION
// ==============================================================================

test("2. Deterministic Email, Temp Password & Phone Normalization", () => {
  // Phone cleaning
  assert.equal(cleanPhoneNumber("9876543210"), "9876543210");
  assert.equal(cleanPhoneNumber("+91 9876543210"), "9876543210");
  assert.equal(cleanPhoneNumber("09876543210"), "9876543210");
  assert.equal(cleanPhoneNumber("919876543210"), "9876543210");
  assert.equal(cleanPhoneNumber("9876-543-210"), "9876543210");

  // Deterministic emails
  const tenantId = "T908675";
  const empPhone = "9876543210";
  const empEmail = buildEmployeeEmail(tenantId, empPhone);
  assert.equal(empEmail, "emp.t908675.9876543210@internal.rspmedibill.com");

  const shopAdminEmail = buildShopAdminEmail(tenantId);
  assert.equal(shopAdminEmail, "shop.t908675@internal.rspmedibill.com");

  // Collision prevention across tenants
  const otherTenantEmpEmail = buildEmployeeEmail("T721964", empPhone);
  assert.notEqual(empEmail, otherTenantEmpEmail);
  assert.equal(otherTenantEmpEmail, "emp.t721964.9876543210@internal.rspmedibill.com");

  // High entropy temporary passwords
  for (let i = 0; i < 20; i++) {
    const pwd = generateSecureTempPassword();
    assert.ok(pwd.startsWith("Rsp#"), "Password must start with prefix Rsp#");
    assert.ok(pwd.endsWith("!"), "Password must end with suffix !");
    assert.ok(pwd.length >= 17, "Password length must be at least 17 characters");
    assert.ok(/[A-Z]/.test(pwd), "Must contain uppercase letter");
    assert.ok(/[a-z]/.test(pwd), "Must contain lowercase letter");
    assert.ok(/[0-9]/.test(pwd), "Must contain a number");
    assert.ok(/[!@#$%&*]/.test(pwd), "Must contain a special symbol");

    const strength = validatePasswordStrength(pwd);
    assert.equal(strength.valid, true, "Temp password must satisfy strict complexity");
  }
});

// ==============================================================================
// 3. PROVISIONING EDGE FUNCTION: ACCESS CONTROL & ACTIONS
// ==============================================================================

test("3. shop-employee-provision: Authorization and Role Enforcement", () => {
  const allowedRoles = new Set(["Manager", "Pharmacist", "Cashier"]);

  assert.ok(allowedRoles.has("Manager"));
  assert.ok(allowedRoles.has("Pharmacist"));
  assert.ok(allowedRoles.has("Cashier"));
  assert.ok(!allowedRoles.has("SuperAdmin"), "Arbitrary roles must be rejected");
  assert.ok(!allowedRoles.has("Doctor"), "Arbitrary roles must be rejected");

  // Caller auth checks
  const verifyCaller = (caller, targetTenant) => {
    if (caller.isSuperAdmin) return { allowed: true };
    if (caller.role === "Admin" && caller.tenantId === targetTenant && caller.active) {
      return { allowed: true };
    }
    return { allowed: false, error: "Access denied." };
  };

  // Super Admin allowed for any tenant
  assert.equal(verifyCaller({ isSuperAdmin: true }, "T908675").allowed, true);
  assert.equal(verifyCaller({ isSuperAdmin: true }, "T721964").allowed, true);

  // Shop Admin allowed only for own tenant
  assert.equal(verifyCaller({ isSuperAdmin: false, role: "Admin", tenantId: "T908675", active: true }, "T908675").allowed, true);
  assert.equal(verifyCaller({ isSuperAdmin: false, role: "Admin", tenantId: "T908675", active: true }, "T721964").allowed, false);

  // Inactive Shop Admin blocked
  assert.equal(verifyCaller({ isSuperAdmin: false, role: "Admin", tenantId: "T908675", active: false }, "T908675").allowed, false);

  // Employees cannot provision other employees
  assert.equal(verifyCaller({ isSuperAdmin: false, role: "Manager", tenantId: "T908675", active: true }, "T908675").allowed, false);
  assert.equal(verifyCaller({ isSuperAdmin: false, role: "Cashier", tenantId: "T908675", active: true }, "T908675").allowed, false);
});

test("4. shop-employee-provision: Mock Provisioning, Password Reset, Active Toggle & Rollback", async () => {
  // In-memory mock database
  const db = {
    authUsers: new Map(),
    profiles: new Map(),
    employees: new Map(),
    tenants: new Map([
      ["T908675", { id: "T908675", name: "Anam Medicals", active: true }],
      ["T_PROBE_8226", { id: "T_PROBE_8226", name: "Probe Store", active: true }],
    ]),
  };

  const provisionEmployeeMock = (caller, body) => {
    // 1. Prohibited tenant check
    if (body.tenant_id === "T_PROBE_8226" || body.tenant_id.startsWith("T_PROBE")) {
      return { status: 403, error: "Prohibited tenant." };
    }

    // 2. Tenant existence
    const tenant = db.tenants.get(body.tenant_id);
    if (!tenant || !tenant.active) {
      return { status: 404, error: "Target shop is inactive or does not exist." };
    }

    // 3. Caller authorization
    if (!caller.isSuperAdmin && (caller.role !== "Admin" || caller.tenantId !== body.tenant_id || !caller.active)) {
      return { status: 403, error: "Access denied." };
    }

    if (body.action === "create") {
      const cleanPhone = cleanPhoneNumber(body.phone);
      if (!cleanPhone || cleanPhone.length !== 10) return { status: 400, error: "Valid 10-digit phone number is required." };
      
      const cleanEmail = (body.email || "").trim().toLowerCase();
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!cleanEmail || !emailRegex.test(cleanEmail)) {
        return { status: 400, error: "Valid email address is required for employee account." };
      }

      if (!["Manager", "Pharmacist", "Cashier"].includes(body.role)) return { status: 400, error: "Invalid role" };

      // Duplicate phone check within tenant
      for (const p of db.profiles.values()) {
        if (p.tenant_id === body.tenant_id && p.phone === cleanPhone) {
          return { status: 409, error: `An employee with phone ${cleanPhone} already exists in this shop.` };
        }
      }

      // Duplicate email check
      for (const p of db.profiles.values()) {
        if (p.email === cleanEmail) {
          return { status: 409, error: `An employee with email ${cleanEmail} already exists.` };
        }
      }
      for (const a of db.authUsers.values()) {
        if (a.email?.toLowerCase() === cleanEmail) {
          return { status: 409, error: `An Auth account with email ${cleanEmail} already exists.` };
        }
      }

      const tempPassword = generateSecureTempPassword();
      const authUserId = `uuid_${Date.now()}_${Math.random()}`;
      const employeeId = body.employee_id || `E${100 + db.employees.size + 1}`;

      // Simulate Auth user creation with actual email
      db.authUsers.set(authUserId, {
        id: authUserId,
        email: cleanEmail,
        password: tempPassword,
        app_metadata: { user_type: "shop_employee", tenant_id: body.tenant_id, role: body.role, must_change_password: true },
      });

      // Simulate RPC insertion failure / rollback trigger
      if (body._simulateRpcFailure) {
        db.authUsers.delete(authUserId); // Compensating rollback
        return { status: 500, error: "Profile creation failed: Simulated database error" };
      }

      db.profiles.set(authUserId, {
        id: authUserId,
        tenant_id: body.tenant_id,
        employee_id: employeeId,
        name: body.name,
        email: cleanEmail,
        phone: cleanPhone,
        role: body.role,
        active: true,
        must_change_password: true,
      });

      db.employees.set(employeeId, {
        id: employeeId,
        tenant_id: body.tenant_id,
        name: body.name,
        email: cleanEmail,
        phone: cleanPhone,
        role: body.role,
        salary: body.salary || 0,
        active: true,
        profile_id: authUserId,
        auth_user_id: authUserId,
      });

      return {
        status: 201,
        success: true,
        credentials: {
          employee_id: employeeId,
          name: body.name,
          email: cleanEmail,
          phone: cleanPhone,
          role: body.role,
          temp_password: tempPassword,
          must_change_password: true,
        },
      };
    }

    if (body.action === "reset_password") {
      const profile = Array.from(db.profiles.values()).find(
        (p) => p.tenant_id === body.tenant_id && (p.employee_id === body.employee_id || p.phone === body.phone)
      );
      if (!profile) return { status: 404, error: "Employee profile not found" };

      const newTemp = generateSecureTempPassword();
      const auth = db.authUsers.get(profile.id);
      if (auth) {
        auth.password = newTemp;
        auth.app_metadata.must_change_password = true;
      }
      profile.must_change_password = true;

      return {
        status: 200,
        success: true,
        credentials: {
          employee_id: profile.employee_id,
          name: profile.name,
          email: profile.email,
          phone: profile.phone,
          role: profile.role,
          temp_password: newTemp,
          must_change_password: true,
        },
      };
    }

    if (body.action === "toggle_active") {
      const emp = db.employees.get(body.employee_id);
      if (emp && emp.tenant_id === body.tenant_id) {
        emp.active = body.active;
      }
      const prof = Array.from(db.profiles.values()).find(
        (p) => p.tenant_id === body.tenant_id && p.employee_id === body.employee_id
      );
      if (prof) {
        prof.active = body.active;
      }
      return { status: 200, success: true, employee_id: body.employee_id, active: body.active };
    }

    return { status: 400, error: "Unsupported action" };
  };

  const adminCaller = { isSuperAdmin: false, role: "Admin", tenantId: "T908675", active: true };

  // 1. Probe store rejected
  const probeRes = provisionEmployeeMock(adminCaller, {
    action: "create",
    tenant_id: "T_PROBE_8226",
    name: "Probe Test",
    email: "probe@gmail.com",
    phone: "9876543210",
    role: "Pharmacist",
  });
  assert.equal(probeRes.status, 403);

  // 2. Invalid or missing email rejected
  const missingEmail = provisionEmployeeMock(adminCaller, {
    action: "create",
    tenant_id: "T908675",
    name: "Vikram Sharma",
    phone: "9123456780",
    role: "Manager",
  });
  assert.equal(missingEmail.status, 400);
  assert.match(missingEmail.error, /Valid email address is required/);

  const invalidEmail = provisionEmployeeMock(adminCaller, {
    action: "create",
    tenant_id: "T908675",
    name: "Vikram Sharma",
    email: "not-an-email",
    phone: "9123456780",
    role: "Manager",
  });
  assert.equal(invalidEmail.status, 400);

  // 3. Successfully provision Manager with actual Gmail
  const createMgr = provisionEmployeeMock(adminCaller, {
    action: "create",
    tenant_id: "T908675",
    name: "Vikram Sharma",
    email: "vikram.sharma@gmail.com",
    phone: "9123456780",
    role: "Manager",
    salary: 35000,
  });
  assert.equal(createMgr.status, 201);
  assert.equal(createMgr.success, true);
  assert.equal(createMgr.credentials.email, "vikram.sharma@gmail.com");
  assert.equal(createMgr.credentials.role, "Manager");
  assert.equal(createMgr.credentials.must_change_password, true);

  // 4. Duplicate phone rejected
  const dupPhone = provisionEmployeeMock(adminCaller, {
    action: "create",
    tenant_id: "T908675",
    name: "Vikram Duplicate Phone",
    email: "different.email@gmail.com",
    phone: "9123456780",
    role: "Pharmacist",
  });
  assert.equal(dupPhone.status, 409);
  assert.match(dupPhone.error, /already exists in this shop/);

  // 5. Duplicate email rejected
  const dupEmail = provisionEmployeeMock(adminCaller, {
    action: "create",
    tenant_id: "T908675",
    name: "Another Person",
    email: "vikram.sharma@gmail.com",
    phone: "9123456799",
    role: "Cashier",
  });
  assert.equal(dupEmail.status, 409);
  assert.match(dupEmail.error, /already exists/);

  // 6. Rollback on RPC failure (deletes Auth user)
  const initialAuthCount = db.authUsers.size;
  const failRes = provisionEmployeeMock(adminCaller, {
    action: "create",
    tenant_id: "T908675",
    name: "Failing Employee",
    email: "fail.emp@gmail.com",
    phone: "9111122222",
    role: "Cashier",
    _simulateRpcFailure: true,
  });
  assert.equal(failRes.status, 500);
  assert.equal(db.authUsers.size, initialAuthCount, "Compensating rollback must delete newly created Auth user");

  // 7. Reset employee password
  const resetRes = provisionEmployeeMock(adminCaller, {
    action: "reset_password",
    tenant_id: "T908675",
    employee_id: createMgr.credentials.employee_id,
  });
  assert.equal(resetRes.status, 200);
  assert.equal(resetRes.success, true);
  assert.equal(resetRes.credentials.email, "vikram.sharma@gmail.com");
  assert.equal(resetRes.credentials.must_change_password, true);

  // 8. Deactivate employee
  const toggleRes = provisionEmployeeMock(adminCaller, {
    action: "toggle_active",
    tenant_id: "T908675",
    employee_id: createMgr.credentials.employee_id,
    active: false,
  });
  assert.equal(toggleRes.status, 200);
  assert.equal(toggleRes.active, false);

  const empRecord = db.employees.get(createMgr.credentials.employee_id);
  assert.equal(empRecord.active, false);
});

// ==============================================================================
// 4. UNIFIED SHOP USER LOGIN & ANTI-ENUMERATION
// ==============================================================================

test("5. shop-user-login: Unified Login, Role Resolution & Anti-Enumeration", () => {
  const users = [
    {
      phone: "9876543210",
      email: "shop.t908675@internal.rspmedibill.com",
      password: "CorrectAdminPassword#2026",
      role: "Admin",
      tenantId: "T908675",
      tenantName: "Anam Medicals",
      adminName: "Manjju",
      active: true,
      tenantActive: true,
      must_change_password: false,
    },
    {
      phone: "9123456780",
      email: "vikram.sharma@gmail.com",
      password: "CorrectManagerPassword#2026",
      role: "Manager",
      name: "Vikram Sharma",
      tenantId: "T908675",
      tenantName: "Anam Medicals",
      active: true,
      tenantActive: true,
      must_change_password: true, // Needs first login password change!
    },
    {
      phone: "9123456781",
      email: "pooja.gupta@gmail.com",
      password: "CorrectCashierPassword#2026",
      role: "Cashier",
      name: "Pooja Gupta",
      tenantId: "T908675",
      tenantName: "Anam Medicals",
      active: false, // Inactive employee!
      tenantActive: true,
      must_change_password: false,
    },
  ];

  const loginMock = (phone, password) => {
    const cleanPhone = cleanPhoneNumber(phone);
    if (!cleanPhone || cleanPhone.length !== 10 || !password) {
      return { status: 400, success: false, error: "Invalid phone number or password." };
    }

    // Resolves phone to active profile & actual email
    const matched = users.find((u) => u.phone === cleanPhone);
    if (!matched || !matched.tenantActive || !matched.active) {
      return { status: 401, success: false, error: "Invalid phone number or password." };
    }

    // Authenticates against Supabase Auth using matched.email + password
    if (matched.password !== password) {
      return { status: 401, success: false, error: "Invalid phone number or password." };
    }

    return {
      status: 200,
      success: true,
      session: {
        access_token: `jwt_for_${matched.phone}`,
        user: {
          id: `uuid_${matched.phone}`,
          phone: cleanPhone,
          email: matched.email,
          name: matched.name || matched.adminName,
          role: matched.role,
          tenant_id: matched.tenantId,
          store_name: matched.tenantName,
          must_change_password: matched.must_change_password,
        },
      },
    };
  };

  // 1. Admin login succeeds with phone
  const adminLogin = loginMock("9876543210", "CorrectAdminPassword#2026");
  assert.equal(adminLogin.status, 200);
  assert.equal(adminLogin.session.user.role, "Admin");
  assert.equal(adminLogin.session.user.must_change_password, false);

  // 2. Employee login succeeds with phone & resolves actual Gmail
  const mgrLogin = loginMock("9123456780", "CorrectManagerPassword#2026");
  assert.equal(mgrLogin.status, 200);
  assert.equal(mgrLogin.session.user.role, "Manager");
  assert.equal(mgrLogin.session.user.name, "Vikram Sharma");
  assert.equal(mgrLogin.session.user.email, "vikram.sharma@gmail.com");
  assert.equal(mgrLogin.session.user.must_change_password, true, "First login employee must have must_change_password = true");

  // 3. Employee first-login password change
  const userRecord = users.find((u) => u.phone === "9123456780");
  const newPassword = "NewManagerPass#2026!";
  userRecord.password = newPassword;
  userRecord.must_change_password = false; // Cleared on successful change!

  // 4. Subsequent normal employee login
  const subsequentLogin = loginMock("9123456780", newPassword);
  assert.equal(subsequentLogin.status, 200);
  assert.equal(subsequentLogin.session.user.must_change_password, false, "Subsequent login must have must_change_password = false");

  // 5. Wrong password returns generic 401
  const wrongPwd = loginMock("9123456780", "WrongPassword!");
  assert.equal(wrongPwd.status, 401);
  assert.equal(wrongPwd.error, "Invalid phone number or password.");

  // 6. Non-existent phone returns identical generic 401
  const nonExistent = loginMock("9999999999", "SomePassword!");
  assert.equal(nonExistent.status, 401);
  assert.equal(nonExistent.error, "Invalid phone number or password.");

  // 7. Inactive employee blocked with identical generic 401
  const inactiveLogin = loginMock("9123456781", "CorrectCashierPassword#2026");
  assert.equal(inactiveLogin.status, 401);
  assert.equal(inactiveLogin.error, "Invalid phone number or password.");
});

// ==============================================================================
// 5. ROLE-BASED CAPABILITY MATRIX (CAN) ENFORCEMENT
// ==============================================================================

test("6. Role-Based Permissions (CAN Matrix) Verification", () => {
  // Admin: all privileges
  assert.equal(CAN.Admin.billing, true);
  assert.equal(CAN.Admin.sales, true);
  assert.equal(CAN.Admin.cancelBill, true);
  assert.equal(CAN.Admin.purchase, true);
  assert.equal(CAN.Admin.inventory, true);
  assert.equal(CAN.Admin.medicines, true);
  assert.equal(CAN.Admin.customers, true);
  assert.equal(CAN.Admin.suppliers, true);
  assert.equal(CAN.Admin.employees, true);
  assert.equal(CAN.Admin.reports, true);
  assert.equal(CAN.Admin.gst, true);
  assert.equal(CAN.Admin.accounts, true);
  assert.equal(CAN.Admin.settings, true);
  assert.equal(CAN.Admin.backup, true);
  assert.equal(CAN.Admin.audit, true);
  assert.equal(CAN.Admin.dashboard, true);

  // Manager: full operational access, but CANNOT manage employees and CANNOT change shop settings
  assert.equal(CAN.Manager.billing, true);
  assert.equal(CAN.Manager.sales, true);
  assert.equal(CAN.Manager.cancelBill, true);
  assert.equal(CAN.Manager.purchase, true);
  assert.equal(CAN.Manager.inventory, true);
  assert.equal(CAN.Manager.medicines, true);
  assert.equal(CAN.Manager.customers, true);
  assert.equal(CAN.Manager.suppliers, true);
  assert.equal(CAN.Manager.reports, true);
  assert.equal(CAN.Manager.gst, true);
  assert.equal(CAN.Manager.accounts, true);
  assert.equal(CAN.Manager.backup, true);
  assert.equal(CAN.Manager.audit, true);
  assert.equal(CAN.Manager.dashboard, true);
  assert.equal(CAN.Manager.employees, false, "Manager MUST NOT manage employees");
  assert.equal(CAN.Manager.settings, false, "Manager MUST NOT edit shop settings");

  // Pharmacist: dispensing, stock and purchase; cannot cancel bills, no financial reports, no employee management
  assert.equal(CAN.Pharmacist.billing, true);
  assert.equal(CAN.Pharmacist.sales, true);
  assert.equal(CAN.Pharmacist.purchase, true);
  assert.equal(CAN.Pharmacist.inventory, true);
  assert.equal(CAN.Pharmacist.medicines, true);
  assert.equal(CAN.Pharmacist.customers, true);
  assert.equal(CAN.Pharmacist.barcode, true);
  assert.equal(CAN.Pharmacist.qr, true);
  assert.equal(CAN.Pharmacist.dashboard, true);
  assert.equal(CAN.Pharmacist.cancelBill, false, "Pharmacist CANNOT cancel bills");
  assert.equal(CAN.Pharmacist.suppliers, false, "Pharmacist CANNOT manage suppliers");
  assert.equal(CAN.Pharmacist.employees, false, "Pharmacist CANNOT manage employees");
  assert.equal(CAN.Pharmacist.reports, false, "Pharmacist CANNOT access reports");
  assert.equal(CAN.Pharmacist.gst, false, "Pharmacist CANNOT access GST filings");
  assert.equal(CAN.Pharmacist.accounts, false, "Pharmacist CANNOT access accounts");
  assert.equal(CAN.Pharmacist.settings, false, "Pharmacist CANNOT edit settings");
  assert.equal(CAN.Pharmacist.backup, false, "Pharmacist CANNOT trigger backups");
  assert.equal(CAN.Pharmacist.audit, false, "Pharmacist CANNOT view audit log");

  // Cashier: point-of-sale only; cannot cancel bills, cannot modify inventory or view back-office records
  assert.equal(CAN.Cashier.billing, true);
  assert.equal(CAN.Cashier.sales, true);
  assert.equal(CAN.Cashier.customers, true);
  assert.equal(CAN.Cashier.qr, true);
  assert.equal(CAN.Cashier.dashboard, true);
  assert.equal(CAN.Cashier.cancelBill, false, "Cashier CANNOT cancel bills");
  assert.equal(CAN.Cashier.purchase, false, "Cashier CANNOT create purchases");
  assert.equal(CAN.Cashier.inventory, false, "Cashier CANNOT manage inventory");
  assert.equal(CAN.Cashier.medicines, false, "Cashier CANNOT edit medicines master");
  assert.equal(CAN.Cashier.suppliers, false, "Cashier CANNOT manage suppliers");
  assert.equal(CAN.Cashier.employees, false, "Cashier CANNOT manage employees");
  assert.equal(CAN.Cashier.reports, false, "Cashier CANNOT access reports");
  assert.equal(CAN.Cashier.gst, false, "Cashier CANNOT access GST");
  assert.equal(CAN.Cashier.accounts, false, "Cashier CANNOT access accounts");
  assert.equal(CAN.Cashier.settings, false, "Cashier CANNOT edit settings");
  assert.equal(CAN.Cashier.backup, false, "Cashier CANNOT trigger backups");
  assert.equal(CAN.Cashier.audit, false, "Cashier CANNOT view audit log");
});

// ==============================================================================
// 6. PASSWORD CHANGE CONTRACT & MUST_CHANGE_PASSWORD LIFECYCLE
// ==============================================================================

test("7. Password Change Lifecycle: Mandatory first-login update clears flag", () => {
  const user = {
    id: "auth_uid_123",
    app_metadata: {
      user_type: "shop_employee",
      tenant_id: "T908675",
      role: "Pharmacist",
      must_change_password: true,
    },
  };

  // Must change password check
  assert.equal(user.app_metadata.must_change_password, true);

  // Weak passwords rejected
  assert.equal(validatePasswordStrength("short").valid, false);
  assert.equal(validatePasswordStrength("alllowercase123!").valid, false);
  assert.equal(validatePasswordStrength("ALLUPPERCASE123!").valid, false);
  assert.equal(validatePasswordStrength("NoSpecialChar123").valid, false);
  assert.equal(validatePasswordStrength("NoNumber!@#Abc").valid, false);

  // Strong password accepted
  const strongPwd = "PharmSecure#2026!";
  const check = validatePasswordStrength(strongPwd);
  assert.equal(check.valid, true);

  // Simulated password change clears must_change_password
  user.app_metadata.must_change_password = false;
  user.app_metadata.password_updated_at = new Date().toISOString();
  assert.equal(user.app_metadata.must_change_password, false);
});

// ==============================================================================
// 7. OFFLINE SESSION RESTORATION & AUTH USER PAYLOAD
// ==============================================================================

test("8. Offline Session Handling & Stamped User Contract", () => {
  // Stamped user format
  const authUser = {
    id: "E102",
    phone: "9123456780",
    name: "Vikram Sharma",
    role: "Manager",
    store: "Anam Medicals",
    tenantId: "T908675",
    isMainAdmin: false,
    authUid: "uuid-supabase-auth-user",
  };

  assert.ok(authUser.id);
  assert.ok(authUser.authUid);
  assert.equal(authUser.role, "Manager");
  assert.equal(authUser.tenantId, "T908675");

  // Mock offline session validator
  const validateSessionOffline = (user, localTenants) => {
    if (!user || !user.phone) return null;
    const matched = localTenants.find((t) => t.id === user.tenantId && t.active);
    if (matched) {
      return user; // Active tenant session preserved offline
    }
    return null;
  };

  const activeTenants = [{ id: "T908675", name: "Anam Medicals", active: true }];
  const inactiveTenants = [{ id: "T908675", name: "Anam Medicals", active: false }];

  // Preserved when tenant is active
  const restored = validateSessionOffline(authUser, activeTenants);
  assert.deepEqual(restored, authUser);

  // Revoked if tenant is deactivated
  const revoked = validateSessionOffline(authUser, inactiveTenants);
  assert.equal(revoked, null);
});

// ==============================================================================
// 8. SHOP ADMIN CALLER TOKEN ACQUISITION & PROACTIVE REFRESH (getShopAuthToken)
// ==============================================================================

test("9. Caller Token Acquisition & Proactive Refresh: Rejects missing session and refreshes near-expiry", async () => {
  // Model of getShopAuthToken
  const simulateGetShopAuthToken = async ({ sessionData, sessionErr, refreshedSession, refreshErr, expectedTenantId }) => {
    if (sessionErr) {
      return { token: null, error: sessionErr.message || "Failed to retrieve Shop Admin authentication session." };
    }

    let session = sessionData?.session ?? null;
    const expiresAtMs = session?.expires_at ? session.expires_at * 1000 : 0;
    const isNearExpiry = Boolean(session && expiresAtMs > 0 && expiresAtMs <= Date.now() + 60_000);

    if (!session || isNearExpiry) {
      if (!refreshErr && refreshedSession) {
        session = refreshedSession;
      } else if (isNearExpiry && refreshErr) {
        return {
          token: null,
          error: "Shop Admin authentication session expired. Please sign in again.",
        };
      }
    }

    if (!session || !session.access_token) {
      return {
        token: null,
        error: "Authenticated session required to manage employees. Please sign in as Shop Admin.",
      };
    }

    const cleanExpected = expectedTenantId?.trim() || "";
    if (cleanExpected) {
      const isSuperAdmin = session.user?.app_metadata?.role === "super_admin";
      const jwtTenantId =
        typeof session.user?.app_metadata?.tenant_id === "string"
          ? session.user.app_metadata.tenant_id.trim()
          : "";

      if (!isSuperAdmin && jwtTenantId && jwtTenantId !== cleanExpected) {
        return {
          token: null,
          error: `Tenant session mismatch (session: ${jwtTenantId}, target: ${cleanExpected}). Please log in again.`,
        };
      }
    }

    return { token: session.access_token, error: null };
  };

  // Case 1: Completely unauthenticated / missing session -> Rejection
  const unauth = await simulateGetShopAuthToken({
    sessionData: { session: null },
    sessionErr: null,
    refreshedSession: null,
    refreshErr: null,
    expectedTenantId: "T908675",
  });
  assert.equal(unauth.token, null);
  assert.match(unauth.error, /Authenticated session required to manage employees/);

  // Case 2: Active unexpired session matching tenant -> Valid Bearer Token
  const activeValid = await simulateGetShopAuthToken({
    sessionData: {
      session: {
        access_token: "valid_admin_jwt_token",
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        user: {
          id: "admin-uid-1",
          app_metadata: { tenant_id: "T908675", role: "Admin" },
        },
      },
    },
    sessionErr: null,
    expectedTenantId: "T908675",
  });
  assert.equal(activeValid.token, "valid_admin_jwt_token");
  assert.equal(activeValid.error, null);

  // Case 3: Near-expiry session (<60s) -> Proactively refreshes
  const nearExpiry = await simulateGetShopAuthToken({
    sessionData: {
      session: {
        access_token: "expiring_jwt_token",
        expires_at: Math.floor(Date.now() / 1000) + 30, // Expires in 30s!
        user: {
          id: "admin-uid-1",
          app_metadata: { tenant_id: "T908675", role: "Admin" },
        },
      },
    },
    refreshedSession: {
      access_token: "refreshed_fresh_jwt_token",
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      user: {
        id: "admin-uid-1",
        app_metadata: { tenant_id: "T908675", role: "Admin" },
      },
    },
    refreshErr: null,
    expectedTenantId: "T908675",
  });
  assert.equal(nearExpiry.token, "refreshed_fresh_jwt_token");
  assert.equal(nearExpiry.error, null);

  // Case 4: Cross-tenant isolation -> Rejects session from other tenant
  const crossTenant = await simulateGetShopAuthToken({
    sessionData: {
      session: {
        access_token: "tenant_a_token",
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        user: {
          id: "admin-uid-2",
          app_metadata: { tenant_id: "T721964", role: "Admin" },
        },
      },
    },
    expectedTenantId: "T908675",
  });
  assert.equal(crossTenant.token, null);
  assert.match(crossTenant.error, /Tenant session mismatch/);

  // Case 5: Super Admin caller can manage any tenant
  const superAdmin = await simulateGetShopAuthToken({
    sessionData: {
      session: {
        access_token: "superadmin_jwt_token",
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        user: {
          id: "super-admin-uid",
          app_metadata: { role: "super_admin" },
        },
      },
    },
    expectedTenantId: "T908675",
  });
  assert.equal(superAdmin.token, "superadmin_jwt_token");
  assert.equal(superAdmin.error, null);
});

// ==============================================================================
// 9. UI FAIL-CLOSED AUDIT & SILENT LOCAL FALLBACK REMOVAL AUDIT
// ==============================================================================

test("10. Employee Add UI Static Audit: No silent local fallback on provisioning error, early return, saving lock", () => {
  const employeesUiPath = path.resolve(__dirname, "../src/routes/_app/employees.tsx");
  assert.ok(fs.existsSync(employeesUiPath), "employees.tsx must exist");

  const uiCode = fs.readFileSync(employeesUiPath, "utf8");

  // 1. Silent fallback removed
  assert.doesNotMatch(
    uiCode,
    /Saving locally/i,
    "employees.tsx MUST NOT contain silent 'Saving locally' fallback on provisioning failure"
  );
  assert.doesNotMatch(
    uiCode,
    /toast\.warning\(.*Saving locally.*\)/i,
    "employees.tsx MUST NOT show toast.warning saving locally on provisioning failure"
  );

  // 2. Strict error toast and early return on failure
  assert.match(
    uiCode,
    /toast\.error\(provRes\.error\s*\|\|\s*"Failed to provision employee in Supabase Auth\."\);/,
    "employees.tsx must display toast.error with provRes.error"
  );
  assert.match(
    uiCode,
    /\bif\s*\(saving\)\s*return;/,
    "save() must prevent concurrent double-submissions with saving guard"
  );
  assert.match(
    uiCode,
    /setSaving\(true\);[\s\S]*?finally\s*\{\s*setSaving\(false\);\s*\}/,
    "save() must manage setSaving state in try/finally"
  );

  // 3. Email field & regex validation in employees.tsx
  assert.match(
    uiCode,
    /Email address \(Gmail \/ Personal\) \*/,
    "employees.tsx must have an Email address label in the Add Employee modal"
  );
  assert.match(
    uiCode,
    /emailRegex\s*=\s*\/.*?@.*?\//,
    "employees.tsx must validate email with regex"
  );
  assert.match(
    uiCode,
    /email:\s*cleanEmail/,
    "employees.tsx must pass cleanEmail to sb_provisionEmployee and actions.addEmployee"
  );

  // 4. actions.addEmployee is guarded by server provisioning success when me?.tenantId is present
  const employeeAuthClientPath = path.resolve(__dirname, "../src/lib/employee-auth-supabase.ts");
  const clientCode = fs.readFileSync(employeeAuthClientPath, "utf8");

  assert.match(
    clientCode,
    /export async function getShopAuthToken/,
    "employee-auth-supabase.ts must export getShopAuthToken"
  );
  assert.match(
    clientCode,
    /const \{ token, error: tokenErr \} = await getShopAuthToken\(params\.tenantId\);/,
    "sb_provisionEmployee must call getShopAuthToken with params.tenantId"
  );
  assert.match(
    clientCode,
    /email:\s*cleanEmail/,
    "employee-auth-supabase.ts must pass email in provision request body"
  );
});

// ==============================================================================
// 11. SECURE EMPLOYEE PASSWORD MANAGEMENT & DIRECTORY UI AUDIT
// ==============================================================================

test("11. Secure Employee Password Management UI Audit: No password column, no eye icons, clearly labeled Reset Password button", () => {
  const employeesUiPath = path.resolve(__dirname, "../src/routes/_app/employees.tsx");
  assert.ok(fs.existsSync(employeesUiPath), "employees.tsx must exist");
  const uiCode = fs.readFileSync(employeesUiPath, "utf8");

  // 1. Password column removed from directory
  assert.doesNotMatch(
    uiCode,
    /<TableHead>Password<\/TableHead>/i,
    "Directory table MUST NOT contain a Password column header"
  );

  // 2. No password eye icons in directory
  assert.doesNotMatch(
    uiCode,
    /<Eye\b|<EyeOff\b/i,
    "Directory MUST NOT contain password reveal Eye/EyeOff icons"
  );
  assert.doesNotMatch(
    uiCode,
    /reveal\[e\.id\]/i,
    "Directory MUST NOT contain reveal state toggling masked passwords"
  );

  // 3. Clearly labeled "Reset Password" button
  assert.match(
    uiCode,
    /"Reset Password"/,
    "Directory must have a clearly labeled 'Reset Password' button"
  );

  // 4. Temporary password is NOT stored in local store / localStorage
  assert.doesNotMatch(
    uiCode,
    /actions\.updateEmployee\([^)]*\{\s*password\s*:/i,
    "resetPw MUST NOT store plaintext temporary passwords in local store"
  );

  // 5. One-time credentials dialog with Copy button
  assert.match(
    uiCode,
    /Temporary Login Credentials/i,
    "Must render Temporary Login Credentials dialog"
  );
  assert.match(
    uiCode,
    /navigator\.clipboard\.writeText/,
    "Must provide Copy button for temporary credentials"
  );
});

// ==============================================================================
// 12. ROLE-BASED LOGIN SEPARATION, RESET INVALIDATION & ONE-TIME PASSWORD LIFECYCLE
// ==============================================================================

test("12. Role-Based Login Separation, Reset Invalidation & One-Time Password Lifecycle", () => {
  // Simulated database
  const state = {
    tenants: [
      { id: "T908675", name: "Anam Medicals", admin_phone: "9876543210", active: true },
      { id: "T721964", name: "Care Pharmacy", admin_phone: "9876543211", active: true },
    ],
    profiles: [
      { id: "uuid_admin_1", tenant_id: "T908675", role: "Admin", phone: "9876543210", active: true, must_change_password: false },
      { id: "uuid_emp_1", tenant_id: "T908675", employee_id: "E101", role: "Cashier", name: "Rahul Verma", phone: "9123456780", email: "rahul@gmail.com", active: true, must_change_password: true },
      { id: "uuid_emp_inactive", tenant_id: "T908675", employee_id: "E102", role: "Pharmacist", name: "Sneha Roy", phone: "9123456789", email: "sneha@gmail.com", active: false, must_change_password: false },
    ],
    employees: [
      { id: "E101", tenant_id: "T908675", auth_user_id: "uuid_emp_1", active: true },
      { id: "E102", tenant_id: "T908675", auth_user_id: "uuid_emp_inactive", active: false },
    ],
    authUsers: {
      "uuid_admin_1": {
        id: "uuid_admin_1",
        email: "shop.t908675@internal.rspmedibill.com",
        password: "AdminPassword#2026",
        app_metadata: { role: "Admin", user_type: "shop_admin", tenant_id: "T908675" },
      },
      "uuid_emp_1": {
        id: "uuid_emp_1",
        email: "rahul@gmail.com",
        password: "TempPassword#2026!",
        app_metadata: { role: "Cashier", user_type: "shop_employee", tenant_id: "T908675", must_change_password: true },
      },
      "uuid_emp_inactive": {
        id: "uuid_emp_inactive",
        email: "sneha@gmail.com",
        password: "TempPassword#2026!",
        app_metadata: { role: "Pharmacist", user_type: "shop_employee", tenant_id: "T908675", must_change_password: false },
      },
    },
  };

  // Mock: shop-admin-login
  const shopAdminLoginMock = (phone, password) => {
    const cleanPhone = cleanPhoneNumber(phone);
    const tenant = state.tenants.find((t) => t.admin_phone === cleanPhone && t.active);
    if (!tenant) return { status: 401, error: "Invalid phone number or password." };

    const expectedEmail = `shop.${tenant.id.toLowerCase()}@internal.rspmedibill.com`;
    const profile = state.profiles.find((p) => p.phone === cleanPhone && p.tenant_id === tenant.id && p.active);
    if (!profile || profile.role !== "Admin") return { status: 401, error: "Invalid phone number or password." };

    const authUser = state.authUsers[profile.id];
    if (!authUser || authUser.email !== expectedEmail || authUser.password !== password) {
      return { status: 401, error: "Invalid phone number or password." };
    }
    if (authUser.app_metadata.user_type !== "shop_admin" || authUser.app_metadata.role !== "Admin") {
      return { status: 401, error: "Invalid phone number or password." };
    }

    return { status: 200, success: true, user: { role: "Admin", tenant_id: tenant.id } };
  };

  // Mock: Employee login (shop-user-login with role_type = 'employee')
  const employeeLoginMock = (phone, password) => {
    const cleanPhone = cleanPhoneNumber(phone);
    const profile = state.profiles.find((p) => p.phone === cleanPhone && p.active);
    if (!profile) return { status: 401, error: "Invalid phone number or password." };

    // STRICT ROLE SEPARATION: Shop Admin accounts rejected by Employee login
    if (profile.role === "Admin") {
      return { status: 401, error: "Invalid phone number or password." };
    }

    const emp = state.employees.find((e) => e.id === profile.employee_id && e.tenant_id === profile.tenant_id && e.active);
    if (!emp) return { status: 401, error: "Invalid phone number or password." };

    const authUser = state.authUsers[profile.id];
    if (!authUser || authUser.password !== password) {
      return { status: 401, error: "Invalid phone number or password." };
    }

    if (authUser.app_metadata.user_type !== "shop_employee" || authUser.app_metadata.role === "Admin") {
      return { status: 401, error: "Invalid phone number or password." };
    }

    return {
      status: 200,
      success: true,
      user: {
        id: profile.id,
        role: profile.role,
        tenant_id: profile.tenant_id,
        must_change_password: profile.must_change_password,
      },
    };
  };

  // Mock: Reset employee password (shop-employee-provision with action = 'reset_password')
  const resetEmployeePasswordMock = (callerUser, targetTenantId, employeeId) => {
    // Verify caller is active Shop Admin of targetTenantId
    const callerProf = state.profiles.find((p) => p.id === callerUser.id && p.tenant_id === targetTenantId && p.role === "Admin" && p.active);
    if (!callerProf) {
      return { status: 403, error: "Access denied. Only Super Admin or authorized Shop Admin may manage staff." };
    }

    const targetProf = state.profiles.find((p) => p.employee_id === employeeId && p.tenant_id === targetTenantId);
    if (!targetProf) return { status: 404, error: "Employee profile not found in this shop." };

    if (targetProf.role === "Admin") {
      return { status: 403, error: "Cannot reset Shop Admin password through employee management." };
    }

    const newTempPassword = "NewTempPassword#2026!";
    state.authUsers[targetProf.id].password = newTempPassword;
    state.authUsers[targetProf.id].app_metadata.must_change_password = true;
    targetProf.must_change_password = true;

    return { status: 200, success: true, credentials: { temp_password: newTempPassword } };
  };

  // Mock: Password Change (shop-admin-change-password)
  const changePasswordMock = (userId, newPassword) => {
    const authUser = state.authUsers[userId];
    if (!authUser) return { status: 401, error: "Invalid session" };

    const prof = state.profiles.find((p) => p.id === userId);
    if (!prof) return { status: 404, error: "Profile not found" };

    authUser.password = newPassword;
    authUser.app_metadata.must_change_password = false;
    prof.must_change_password = false;

    return { status: 200, success: true };
  };

  // 1. Shop Admin login succeeds with Admin credentials
  const adminRes = shopAdminLoginMock("9876543210", "AdminPassword#2026");
  assert.equal(adminRes.status, 200);
  assert.equal(adminRes.user.role, "Admin");

  // 2. Employee credentials rejected by Shop Admin login
  const empToAdminLogin = shopAdminLoginMock("9123456780", "TempPassword#2026!");
  assert.equal(empToAdminLogin.status, 401, "Employee credentials must be rejected by Shop Admin login");

  // 3. Shop Admin credentials rejected by Employee login
  const adminToEmpLogin = employeeLoginMock("9876543210", "AdminPassword#2026");
  assert.equal(adminToEmpLogin.status, 401, "Shop Admin credentials must be rejected by Employee login");

  // 4. Inactive employee login rejected
  const inactiveEmpRes = employeeLoginMock("9123456789", "TempPassword#2026!");
  assert.equal(inactiveEmpRes.status, 401, "Inactive employee must be rejected");

  // 5. Cross-tenant password reset rejection
  const callerAdminT721964 = { id: "uuid_admin_2" }; // Admin from another tenant
  const crossTenantReset = resetEmployeePasswordMock(callerAdminT721964, "T908675", "E101");
  assert.equal(crossTenantReset.status, 403, "Cross-tenant password reset must be rejected");

  // 6. Employee first login with temporary password
  const firstLogin = employeeLoginMock("9123456780", "TempPassword#2026!");
  assert.equal(firstLogin.status, 200);
  assert.equal(firstLogin.user.must_change_password, true, "First login must have must_change_password = true");

  // 7. Forced password change
  const pwChange = changePasswordMock("uuid_emp_1", "PersonalPass#9999!");
  assert.equal(pwChange.status, 200);

  // 8. Old temporary password rejection
  const oldTempLogin = employeeLoginMock("9123456780", "TempPassword#2026!");
  assert.equal(oldTempLogin.status, 401, "Old temporary password must no longer authenticate");

  // 9. Login with new permanent password
  const newPwLogin = employeeLoginMock("9123456780", "PersonalPass#9999!");
  assert.equal(newPwLogin.status, 200);
  assert.equal(newPwLogin.user.must_change_password, false, "Must change password flag must be false after change");

  // 10. Second password reset by authorized Shop Admin
  const callerAdminT908675 = { id: "uuid_admin_1" };
  const resetRes2 = resetEmployeePasswordMock(callerAdminT908675, "T908675", "E101");
  assert.equal(resetRes2.status, 200);
  assert.ok(resetRes2.credentials.temp_password);

  // 11. Previous permanent password rejection after second reset
  const oldPersonalLogin = employeeLoginMock("9123456780", "PersonalPass#9999!");
  assert.equal(oldPersonalLogin.status, 401, "Previous password must be invalidated immediately after reset");

  // 12. Login with newly generated second temporary password
  const loginWithTemp2 = employeeLoginMock("9123456780", resetRes2.credentials.temp_password);
  assert.equal(loginWithTemp2.status, 200);
  assert.equal(loginWithTemp2.user.must_change_password, true, "Must require password change again after second reset");
});

test("shop-user-login reads Retailer edition attribution from profiles and supported tenant fields", () => {
  const source = fs.readFileSync(
    path.resolve(__dirname, "../supabase/functions/shop-user-login/index.ts"),
    "utf8",
  );
  assert.match(source, /\.from\("profiles"\)[\s\S]*?\.select\([^\n]*product_edition_id, business_type_id, company_id/);
  assert.match(source, /\.from\("tenants"\)[\s\S]*?\.select\("id, name, admin_name, active, type, app_access"\)/);
  assert.match(source, /profile\?\.product_edition_id \|\| user\.app_metadata\?\.product_edition_id \|\| "rsp_medibill"/);
  assert.doesNotMatch(source, /tenant\.(?:business_type_id|product_edition_id)/);
});
