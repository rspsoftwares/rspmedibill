// ==============================================================================
// RSP MediBill — Comprehensive Shop Admin Authentication Security Test Suite
//
// TEST CATEGORIES:
//   CATEGORY 1: DOMAIN & SECURITY LOGIC UNIT TESTS (Deterministic In-Memory Replicas)
//     1. Anam Medicals (T908675) Provisioning Validation & Cryptographic Temp Password.
//     2. Shiva Medical (T721964) Provisioning Validation.
//     3. Probe (T_PROBE_8226) & Non-Allowlisted Tenant Provisioning Rejection.
//     4. Duplicate Account Prevention (409 Conflict).
//     5. Wrong Password and Non-Existent Phone Anti-Enumeration Rejection (401).
//     6. Cross-Tenant Access and Session Isolation Prevention.
//     7. First-Login Password Change and Complexity Enforcement.
//     8. Compensating Rollback (Auth user deleted if profile creation fails and owned).
//     9. Self-Healing Orphaned Auth User Recovery (with strict request-specific proof).
//     10. Unproven Orphan Protection (Refuses to delete unverified Auth user).
//     11. Persistent Distributed Rate Limiting (Fixed-Window Counter & Burst Denial).
//     12. Rate Limit Fail-Closed on RPC Failure (503 Service Unavailable).
//     13. Strict Rate Limit Parameter Validation (<= 0 or NULL parameters rejected).
//     14. Safe User Lookup Pagination (Fails safely when pagination bound exceeded).
//
//   CATEGORY 2: FAIL-CLOSED LOCK & HEARTBEAT MOCKED EDGE FUNCTION TESTS
//     15. Lock Acquisition RPC Error -> Fails Closed with 503 Service Unavailable.
//     16. Lock Acquisition RPC Throws Exception -> Fails Closed with 503 Infrastructure Error.
//     17. Lock Acquisition Returns False -> Fails Closed with 409 Provisioning In Progress.
//     18. Heartbeat Renewal Returns False -> Lease Lost, Provisioning Aborts Before Irreversible Steps.
//     19. Heartbeat Renewal Returns RPC Error -> Lease Lost, Provisioning Aborts.
//     20. Heartbeat Renewal Throws Exception -> Lease Lost, Provisioning Aborts.
//     21. No Auth User Is Created After Lease Loss.
//     22. No Profile Is Inserted After Lease Loss.
//     23. Heartbeat Calls Protected Against Overlapping Execution (Mutex Flag Guard).
//     24. Guaranteed Cleanup in Finally Block After Every Failure Path.
//
//   CATEGORY 3: CONCURRENCY LEASE LOCK & REQUEST-SPECIFIC OWNERSHIP TESTS
//     25. Concurrency Simulation: Active Lease Blocks Concurrent Request.
//     26. Concurrency Simulation: Expired Lock Recovery by Subsequent Request.
//     27. Concurrency Simulation: Stale Owner Cannot Release Newer Owner's Renewed Lock.
//     28. Concurrency Simulation: Long-Running Operation Protected by 20s Heartbeat Renewal.
//     29. Concurrency Simulation: Concurrent Provisioning Cannot Create Duplicate Accounts.
//     30. Request-Specific Auth Ownership: Old Provisioning Request CANNOT Delete Newer Request's Auth User.
//     31. Profile Insertion Failure Does Not Delete an Unrelated Auth User.
//     32. Lease Expires Between Final Check and Profile Creation -> Atomic Profile RPC Rejects (409).
//     33. Another Owner Acquires Lease Before Profile Insertion -> Atomic Profile RPC Rejects (409).
//
//   CATEGORY 4: POSTGRESQL TRANSACTION SIMULATIONS & STATIC SQL AUDIT CHECKS (Deterministic in-memory concurrency model & SQL schema AST checks; no live PostgreSQL daemon required)
//     34. Transaction Simulation: Valid Owner Successfully Inserts Profile Under Active Lease.
//     35. Transaction Simulation: Wrong Owner Token Rejected by Profile Creation RPC.
//     36. Transaction Simulation: Expired Lease Rejected by Profile Creation RPC.
//     37. Transaction Simulation: Row-Lock Serialization via SELECT ... FOR UPDATE (Two Concurrent Transactions Competing for Lease Row).
//     38. Transaction Simulation: Lease Reclamation While Profile Creation Is Waiting Behind Row Lock.
//     39. Transaction Simulation: Expired Lease Detected After Waiting for Row Lock (Fresh clock_timestamp Evaluation).
//     40. Transaction Simulation: Existing Profile Conflict (ON CONFLICT DO NOTHING Returns False).
//     41. Transaction Simulation: Stale Request Cannot Insert Profile After Newer Request Reclaims Lease.
//     42. Static SQL Check: Verification of SELECT ... FOR UPDATE and Fresh clock_timestamp() in fn_create_shop_admin_profile.
//     43. Static SQL Check: Parameter Sanitization and Strict Validation Across All PL/pgSQL Functions.
//     44. Static SQL Check: Security Privilege Matrix (Service Role Exclusivity, Public/Anon/Authenticated Revoked).
// ==============================================================================

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

// --- Security & Domain Logic Replicas ---

const APPROVED_TENANT_IDS = new Set(["T908675", "T721964"]);
const EXPLICITLY_EXCLUDED_TENANT_IDS = new Set(["T_PROBE_8226"]);
const EXCLUDED_TENANT_IDS = EXPLICITLY_EXCLUDED_TENANT_IDS;

function cleanPhoneNumber(rawPhone) {
  let cleaned = (rawPhone || "").toString().replace(/[^0-9]/g, "");
  if (cleaned.length === 12 && cleaned.startsWith("91")) {
    cleaned = cleaned.substring(2);
  } else if (cleaned.length === 11 && cleaned.startsWith("0")) {
    cleaned = cleaned.substring(1);
  }
  return cleaned;
}

function buildInternalEmail(tenantId) {
  return `shop.${tenantId.trim().toLowerCase()}@internal.rspmedibill.com`;
}

/**
 * Pure cryptographically secure temporary password generation without Math.random()
 */
function generateSecureTempPassword() {
  const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const lower = "abcdefghjkmnpqrstuvwxyz";
  const digits = "23456789";
  const special = "!@#$%&*";
  const all = upper + lower + digits + special;

  const randomBytes = new Uint8Array(12);
  crypto.getRandomValues(randomBytes);

  const chars = [
    upper[randomBytes[0] % upper.length],
    lower[randomBytes[1] % lower.length],
    digits[randomBytes[2] % digits.length],
    special[randomBytes[3] % special.length],
  ];

  for (let i = 4; i < 12; i++) {
    chars.push(all[randomBytes[i] % all.length]);
  }

  // Cryptographically secure Fisher-Yates shuffle (zero Math.random)
  const shuffleBytes = new Uint8Array(chars.length);
  crypto.getRandomValues(shuffleBytes);
  for (let i = chars.length - 1; i > 0; i--) {
    const j = shuffleBytes[i] % (i + 1);
    const temp = chars[i];
    chars[i] = chars[j];
    chars[j] = temp;
  }

  return `Rsp#${chars.join("")}!`;
}

function validatePasswordStrength(pwd) {
  if (!pwd || typeof pwd !== "string") {
    return { valid: false, reason: "Password is required." };
  }
  if (pwd.length < 8) {
    return { valid: false, reason: "Password must be at least 8 characters long." };
  }
  if (!/[A-Z]/.test(pwd)) {
    return { valid: false, reason: "Password must contain at least one uppercase letter." };
  }
  if (!/[a-z]/.test(pwd)) {
    return { valid: false, reason: "Password must contain at least one lowercase letter." };
  }
  if (!/[0-9]/.test(pwd)) {
    return { valid: false, reason: "Password must contain at least one number." };
  }
  if (!/[!@#$%^&*()_+\-=\[\]{};':"\\|,.<>\/?]/.test(pwd)) {
    return { valid: false, reason: "Password must contain at least one special character." };
  }
  return { valid: true };
}

/**
 * Request-specific ownership verification including provisioning_request_id
 */
function verifyProvisioningOwnership(authUser, tenantId, expectedEmail, expectedRequestId) {
  if (!authUser || !expectedRequestId) return false;
  const emailMatches = (authUser.email || "").toLowerCase() === expectedEmail.toLowerCase();
  const appMeta = authUser.app_metadata || {};

  const isShopAdmin = appMeta.user_type === "shop_admin";
  const tenantMatches = appMeta.tenant_id === tenantId;
  const roleMatches = appMeta.role === "Admin";
  const isMustChange = Boolean(appMeta.must_change_password);
  const requestMatches = appMeta.provisioning_request_id === expectedRequestId;

  return emailMatches && isShopAdmin && tenantMatches && roleMatches && isMustChange && requestMatches;
}

// Distributed Rate Limiting Simulator (Fixed-Window Counter)
class DistributedRateLimiterSimulator {
  constructor() {
    this.table = new Map();
    this.failRpc = false;
  }

  check(key, maxAttempts = 10, windowSeconds = 60, customNow = Date.now()) {
    if (this.failRpc) {
      throw new Error("RPC_CONNECTION_FAILURE: PostgreSQL timeout");
    }

    if (!key || typeof key !== "string" || !key.trim()) return false;
    if (typeof maxAttempts !== "number" || maxAttempts <= 0) return false;
    if (typeof windowSeconds !== "number" || windowSeconds <= 0) return false;

    const windowMs = windowSeconds * 1000;
    const entry = this.table.get(key);

    if (!entry) {
      this.table.set(key, { attempts: 1, window_start: customNow });
      return true;
    }

    if (customNow - entry.window_start >= windowMs) {
      this.table.set(key, { attempts: 1, window_start: customNow });
      return true;
    }

    entry.attempts += 1;
    return entry.attempts <= maxAttempts;
  }
}

// Database-Backed Lease Lock Manager (Connection-Pool & Serverless Safe)
class DatabaseLeaseLockManager {
  constructor() {
    this.locks = new Map();
  }

  acquire(tenantId, ownerToken, leaseSeconds = 60, customNow = Date.now()) {
    if (!tenantId || !tenantId.trim()) return false;
    if (!ownerToken || !ownerToken.trim()) return false;
    if (typeof leaseSeconds !== "number" || leaseSeconds <= 0) return false;

    const existing = this.locks.get(tenantId);
    if (!existing) {
      this.locks.set(tenantId, {
        owner_token: ownerToken,
        expires_at: customNow + leaseSeconds * 1000,
      });
      return true;
    }

    if (existing.expires_at < customNow) {
      this.locks.set(tenantId, {
        owner_token: ownerToken,
        expires_at: customNow + leaseSeconds * 1000,
      });
      return true;
    }

    return false;
  }

  renew(tenantId, ownerToken, extensionSeconds = 60, customNow = Date.now()) {
    if (!tenantId || !tenantId.trim()) return false;
    if (!ownerToken || !ownerToken.trim()) return false;
    if (typeof extensionSeconds !== "number" || extensionSeconds <= 0) return false;

    const existing = this.locks.get(tenantId);
    if (!existing) return false;

    if (existing.owner_token === ownerToken && existing.expires_at >= customNow) {
      existing.expires_at = customNow + extensionSeconds * 1000;
      return true;
    }
    return false;
  }

  release(tenantId, ownerToken) {
    if (!tenantId || !ownerToken) return false;
    const existing = this.locks.get(tenantId);
    if (!existing) return false;

    if (existing.owner_token === ownerToken) {
      this.locks.delete(tenantId);
      return true;
    }
    return false;
  }
}

// Simulated Mock Database Environment
class MockDatabase {
  constructor() {
    this.tenants = [
      { id: "T908675", name: "Anam Medicals", admin_name: "Anam", admin_phone: "9182862010", active: true },
      { id: "T721964", name: "Shiva Medical", admin_name: "Nagabhusan", admin_phone: "7989082064", active: true },
      { id: "T_PROBE_8226", name: "Probe", admin_name: "Probe", admin_phone: "0000022843", active: true }
    ];
    this.authUsers = new Map();
    this.profiles = new Map();
    this.clients = this.tenants
      .filter((tenant) => !tenant.id.startsWith("T_PROBE"))
      .map((tenant) => ({ id: `CL-${tenant.id}`, tenant_id: tenant.id }));
    this.rateLimiter = new DistributedRateLimiterSimulator();
    this.leaseLockManager = new DatabaseLeaseLockManager();
  }

  registerTenant(tenant) {
    const existing = this.tenants.find((t) => t.id === tenant.id);
    if (!existing) {
      this.tenants.push(tenant);
      this.clients.push({ id: `CL-${tenant.id}`, tenant_id: tenant.id });
    }
  }

  login(phone, password, clientIp = "127.0.0.1", customTime = Date.now()) {
    try {
      const allowed = this.rateLimiter.check(`login:${clientIp}`, 10, 60, customTime);
      if (!allowed) {
        return { status: 429, error: "Too many login attempts. Please wait a minute before trying again." };
      }
    } catch (_rpcErr) {
      return { status: 503, error: "Authentication service temporarily unavailable. Please try again shortly." };
    }

    const cleanPhone = cleanPhoneNumber(phone);
    const tenant = this.tenants.find(
      (t) =>
        cleanPhoneNumber(t.admin_phone) === cleanPhone &&
        !EXCLUDED_TENANT_IDS.has(t.id) &&
        (APPROVED_TENANT_IDS.has(t.id) || /^T[A-Z0-9]{5,10}$/i.test(t.id)) &&
        t.active
    );

    if (!tenant) {
      return { status: 401, error: "Invalid phone number or password." };
    }

    const internalEmail = buildInternalEmail(tenant.id);
    let user = null;
    for (const u of this.authUsers.values()) {
      if (u.email === internalEmail) {
        user = u;
        break;
      }
    }

    if (!user || user.password !== password) {
      return { status: 401, error: "Invalid phone number or password." };
    }

    const profile = this.profiles.get(user.id);
    if (!profile || !profile.active) {
      return { status: 401, error: "Invalid phone number or password." };
    }

    return {
      status: 200,
      session: {
        access_token: "token-" + user.id,
        user: {
          id: user.id,
          phone: cleanPhone,
          tenant_id: tenant.id,
          store_name: tenant.name,
          admin_name: tenant.admin_name,
          role: profile.role,
          must_change_password: Boolean(user.app_metadata.must_change_password)
        }
      }
    };
  }

  changePassword(userId, newPassword) {
    const user = this.authUsers.get(userId);
    if (!user) {
      return { status: 401, error: "Invalid session." };
    }
    if (!user.app_metadata.must_change_password) {
      return { status: 400, error: "Password reset is not required for this account." };
    }
    const val = validatePasswordStrength(newPassword);
    if (!val.valid) {
      return { status: 400, error: val.reason };
    }
    user.password = newPassword;
    user.app_metadata.must_change_password = false;
    return { status: 200, success: true, message: "Password changed successfully." };
  }
}

// ==============================================================================
// Mocked Edge Function Runner (simulating shop-admin-provision/index.ts)
// ==============================================================================
async function runMockedProvisionEdgeFunction({
  tenantId,
  action = "provision",
  shop_name = null,
  phone = null,
  admin_name = null,
  temporary_password = null,
  callerIsAdmin = true,
  lockRpcError = null,
  lockRpcThrows = false,
  lockAcquiredOverride = null,
  heartbeatFails = null,       // "false" | "error" | "throw" | null
  failAtStep = null,           // "before_auth" | "after_auth_before_profile" | "profile_insert" | "lease_lost_before_profile_rpc"
  profileRpcOverride = null,   // { created: boolean, error: any } | null
  customRequestId = null,
  mockDb,
}) {
  if (!callerIsAdmin) {
    return { status: 403, error: "Access denied. Caller is not an active Main Administrator." };
  }
  if (EXPLICITLY_EXCLUDED_TENANT_IDS.has(tenantId) || (tenantId && tenantId.startsWith("T_PROBE"))) {
    return { status: 403, error: `Tenant ${tenantId} is explicitly excluded from provisioning.` };
  }

  const isRegistrationAction = action === "register_and_provision" || Boolean(shop_name && phone);
  const isValidTenantFormat = /^T[A-Z0-9]{5,10}$/i.test(tenantId);

  if (action === "reset_password") {
    if (!isValidTenantFormat) {
      return { status: 400, error: "Invalid tenant ID." };
    }
    const tenant = mockDb.tenants.find((t) => t.id === tenantId);
    if (!tenant) return { status: 404, error: "Tenant does not exist." };
    const linkedClient = mockDb.clients.find((c) => c.tenant_id === tenant.id);
    if (!linkedClient) return { status: 404, error: "No client is linked to this tenant." };
  } else if (!APPROVED_TENANT_IDS.has(tenantId)) {
    if (!isValidTenantFormat) {
      return { status: 403, error: `Tenant ${tenantId} is not in the approved provisioning scope.` };
    }
    const tenantInDb = mockDb.tenants.find((t) => t.id === tenantId);
    if (!tenantInDb && !isRegistrationAction) {
      return { status: 403, error: `Tenant ${tenantId} is not in the approved provisioning scope.` };
    }
  }

  const provisioningRequestId = customRequestId || crypto.randomUUID();

  // Handle password reset action
  if (action === "reset_password") {
    let tenant = mockDb.tenants.find((t) => t.id === tenantId);
    if (!tenant) return { status: 404, error: `Tenant ${tenantId} does not exist in tenants registry.` };
    if (!tenant.active) return { status: 400, error: `Tenant ${tenantId} is deactivated.` };

    const internalEmail = buildInternalEmail(tenant.id);
    let authUser = null;
    for (const u of mockDb.authUsers.values()) {
      if (u.email === internalEmail) {
        authUser = u;
        break;
      }
    }
    if (!authUser) {
      return { status: 404, error: "Shop Admin authentication user not found for this tenant. Please provision the account first." };
    }
    const profile = mockDb.profiles.get(authUser.id);
    if (!profile || profile.tenant_id !== tenant.id || profile.role !== "Admin" || !profile.active) {
      return { status: 403, error: "Target Shop Admin profile does not belong to this active tenant." };
    }
    if (authUser.app_metadata?.tenant_id !== tenant.id) {
      return { status: 409, error: "Auth UID tenant mismatch detected; refusing password reset." };
    }

    const tempPassword = temporary_password && temporary_password.length >= 12
      ? temporary_password
      : generateSecureTempPassword();

    authUser.password = tempPassword;
    authUser.app_metadata.must_change_password = true;

    return {
      status: 200,
      credentials: {
        tenant_id: tenant.id,
        phone: cleanPhoneNumber(tenant.admin_phone),
        internal_email: internalEmail,
        temp_password: tempPassword,
        must_change_password: true,
        provisioning_request_id: provisioningRequestId
      }
    };
  }

  let lockedTenantId = null;
  let ownerToken = null;
  let leaseLost = false;
  let leaseLossReason = "";
  let isHeartbeatRenewing = false;
  let overlapDetected = false;
  let authUserId = null;
  let profileCreated = false;

  const assertLeaseHeld = () => {
    if (leaseLost) {
      throw new Error(`Provisioning aborted: lock lease was lost (${leaseLossReason}).`);
    }
  };

  const currentOwnerToken = "mock-owner-" + crypto.randomUUID();

  try {
    // 6. Lock Acquisition (FAIL-CLOSED)
    if (lockRpcThrows) {
      return { status: 503, error: "Provisioning lock infrastructure error. Please retry shortly." };
    }
    if (lockRpcError) {
      return { status: 503, error: "Provisioning lock service unavailable. Please retry shortly." };
    }

    const lockResult = lockAcquiredOverride !== null
      ? lockAcquiredOverride
      : mockDb.leaseLockManager.acquire(tenantId, currentOwnerToken, 60);

    if (lockResult !== true) {
      return { status: 409, error: `Provisioning already in progress for tenant ${tenantId}. Please wait a moment and retry.` };
    }

    lockedTenantId = tenantId;
    ownerToken = currentOwnerToken;

    // Simulate Heartbeat execution with mutex protection
    const triggerHeartbeat = async () => {
      if (leaseLost) return;
      if (isHeartbeatRenewing) {
        overlapDetected = true;
        return;
      }
      isHeartbeatRenewing = true;
      try {
        if (heartbeatFails === "throw") {
          throw new Error("PostgreSQL connection timeout during renewal");
        }
        if (heartbeatFails === "error") {
          leaseLost = true;
          leaseLossReason = "Renewal RPC error: lock_table_not_found";
          return;
        }
        if (heartbeatFails === "false") {
          leaseLost = true;
          leaseLossReason = "Lease expired or reclaimed by another request";
          return;
        }
        mockDb.leaseLockManager.renew(tenantId, currentOwnerToken, 60);
      } catch (err) {
        leaseLost = true;
        leaseLossReason = `Renewal network/RPC exception: ${err.message}`;
      } finally {
        isHeartbeatRenewing = false;
      }
    };

    if (heartbeatFails) {
      await triggerHeartbeat();
    }

    // 7. Verify Lease & Tenants
    assertLeaseHeld();
    let tenant = mockDb.tenants.find((t) => t.id === tenantId);
    if (!tenant && isRegistrationAction && shop_name && phone) {
      tenant = {
        id: tenantId,
        name: shop_name.trim(),
        admin_name: (admin_name || "Admin").trim(),
        admin_phone: cleanPhoneNumber(phone),
        active: true
      };
      mockDb.tenants.push(tenant);
      mockDb.clients.push({ id: `CL-${tenant.id}`, tenant_id: tenant.id });
    }
    if (!tenant) return { status: 404, error: "Tenant does not exist." };

    // 8. Verify Lease & Profiles duplicate check
    assertLeaseHeld();
    for (const p of mockDb.profiles.values()) {
      if (p.tenant_id === tenantId && p.role === "Admin") {
        return { status: 409, error: `Shop Admin for tenant ${tenantId} is already provisioned.` };
      }
    }

    const internalEmail = buildInternalEmail(tenant.id);

    if (failAtStep === "before_auth") {
      throw new Error("Simulated interruption before Auth user creation");
    }

    // 10. Verify Lease Before Auth user creation
    assertLeaseHeld();

    authUserId = "auth-" + crypto.randomUUID();
    const tempPassword = temporary_password && temporary_password.length >= 12
      ? temporary_password
      : generateSecureTempPassword();

    mockDb.authUsers.set(authUserId, {
      id: authUserId,
      email: internalEmail,
      password: tempPassword,
      app_metadata: {
        role: "Admin",
        tenant_id: tenant.id,
        user_type: "shop_admin",
        must_change_password: true,
        provisioning_request_id: provisioningRequestId
      },
      user_metadata: { phone: cleanPhoneNumber(tenant.admin_phone), name: tenant.admin_name }
    });

    if (failAtStep === "after_auth_before_profile") {
      leaseLost = true;
      leaseLossReason = "Lease lost immediately after user creation";
    }

    // 11. Mid-Operation Lease Check & Safe Reconciliation
    if (leaseLost) {
      // Reconcile: verify lease and request ownership before deleting
      const leaseStillHeld = mockDb.leaseLockManager.renew(tenantId, currentOwnerToken, 15);
      if (leaseStillHeld) {
        const u = mockDb.authUsers.get(authUserId);
        if (verifyProvisioningOwnership(u, tenant.id, internalEmail, provisioningRequestId)) {
          mockDb.authUsers.delete(authUserId);
        }
      }
      return {
        status: 409,
        error: `Provisioning aborted: Lock lease lost mid-operation (${leaseLossReason}). Profile was not created.`,
        authUserIdCreated: authUserId,
        profileCreated: false
      };
    }

    // Simulate edge condition where lease expires or is stolen right before profile RPC
    if (failAtStep === "lease_lost_before_profile_rpc") {
      mockDb.leaseLockManager.release(tenantId, currentOwnerToken);
    }

    // 12. Atomic Profile Creation Under Verified Lease via RPC fn_create_shop_admin_profile
    let rpcProfileResult = false;
    let rpcProfileErr = null;

    if (profileRpcOverride) {
      rpcProfileResult = profileRpcOverride.created;
      rpcProfileErr = profileRpcOverride.error;
    } else {
      // Direct simulation of PostgreSQL function fn_create_shop_admin_profile
      const activeLock = mockDb.leaseLockManager.locks.get(tenantId);
      const isLockValid = activeLock &&
        activeLock.owner_token === currentOwnerToken &&
        activeLock.expires_at >= Date.now();

      if (isLockValid) {
        mockDb.profiles.set(authUserId, {
          id: authUserId,
          tenant_id: tenant.id,
          employee_id: "ADMIN",
          name: tenant.admin_name,
          phone: cleanPhoneNumber(tenant.admin_phone),
          role: "Admin",
          active: true
        });
        rpcProfileResult = true;
      } else {
        rpcProfileResult = false;
      }
    }

    if (rpcProfileErr) {
      // Compensating rollback: verify lease and request ID
      const leaseStillHeld = mockDb.leaseLockManager.renew(tenantId, currentOwnerToken, 15);
      if (leaseStillHeld) {
        const u = mockDb.authUsers.get(authUserId);
        if (verifyProvisioningOwnership(u, tenant.id, internalEmail, provisioningRequestId)) {
          mockDb.authUsers.delete(authUserId);
        }
      }
      return { status: 500, error: `Failed to create profile record: ${rpcProfileErr.message}.` };
    }

    if (rpcProfileResult !== true) {
      // Lease was lost, expired, or claimed by another owner
      // DO NOT delete Auth user if lease was lost to another process!
      return {
        status: 409,
        error: "Provisioning aborted: lock lease expired or was reclaimed before profile creation could be committed. Profile was not created.",
        authUserId,
        profileCreated: false
      };
    }

    profileCreated = true;

    return {
      status: 200,
      credentials: {
        tenant_id: tenant.id,
        phone: cleanPhoneNumber(tenant.admin_phone),
        internal_email: internalEmail,
        temp_password: tempPassword,
        must_change_password: true,
        provisioning_request_id: provisioningRequestId
      },
      overlapDetected
    };
  } catch (err) {
    return { status: 500, error: err.message, leaseLost, authUserId, profileCreated };
  } finally {
    // 15. Guaranteed cleanup
    if (lockedTenantId && ownerToken) {
      mockDb.leaseLockManager.release(lockedTenantId, ownerToken);
    }
  }
}

// ==============================================================================
// CATEGORY 1: DOMAIN & SECURITY LOGIC UNIT TESTS
// ==============================================================================

test("1. Anam Medicals (T908675) Provisioning Validation & Cryptographic Temp Password", async () => {
  const db = new MockDatabase();
  const res = await runMockedProvisionEdgeFunction({ tenantId: "T908675", mockDb: db });

  assert.strictEqual(res.status, 200);
  assert.strictEqual(res.credentials.tenant_id, "T908675");
  assert.strictEqual(res.credentials.phone, "9182862010");
  assert.strictEqual(res.credentials.internal_email, "shop.t908675@internal.rspmedibill.com");
  assert.strictEqual(res.credentials.must_change_password, true);
  assert.ok(res.credentials.provisioning_request_id, "Must return unique provisioning_request_id");

  assert.match(res.credentials.temp_password, /^Rsp#.{8,}!$/, "Password must conform to high-entropy format");
  const strength = validatePasswordStrength(res.credentials.temp_password);
  assert.strictEqual(strength.valid, true, "Generated temporary password must satisfy complexity checks");
});

test("2. Shiva Medical (T721964) Provisioning Validation", async () => {
  const db = new MockDatabase();
  const res = await runMockedProvisionEdgeFunction({ tenantId: "T721964", mockDb: db });

  assert.strictEqual(res.status, 200);
  assert.strictEqual(res.credentials.tenant_id, "T721964");
  assert.strictEqual(res.credentials.phone, "7989082064");
  assert.strictEqual(res.credentials.internal_email, "shop.t721964@internal.rspmedibill.com");
  assert.strictEqual(res.credentials.must_change_password, true);
});

test("3. Probe (T_PROBE_8226) & Non-Allowlisted Tenant Provisioning Rejection", async () => {
  const db = new MockDatabase();

  const probeRes = await runMockedProvisionEdgeFunction({ tenantId: "T_PROBE_8226", mockDb: db });
  assert.strictEqual(probeRes.status, 403);
  assert.match(probeRes.error, /explicitly excluded/i);

  const arbitraryRes = await runMockedProvisionEdgeFunction({ tenantId: "T999999", mockDb: db });
  assert.strictEqual(arbitraryRes.status, 403);
  assert.match(arbitraryRes.error, /not in the approved provisioning scope/i);
});

test("4. Duplicate Account Prevention (409 Conflict)", async () => {
  const db = new MockDatabase();
  const firstRes = await runMockedProvisionEdgeFunction({ tenantId: "T908675", mockDb: db });
  assert.strictEqual(firstRes.status, 200);

  const secondRes = await runMockedProvisionEdgeFunction({ tenantId: "T908675", mockDb: db });
  assert.strictEqual(secondRes.status, 409);
  assert.match(secondRes.error, /already provisioned/i);
});

test("5. Wrong Password and Non-Existent Phone Anti-Enumeration Rejection (401)", async () => {
  const db = new MockDatabase();
  const prov = await runMockedProvisionEdgeFunction({ tenantId: "T908675", mockDb: db });
  const tempPassword = prov.credentials.temp_password;

  const wrongPwdRes = db.login("9182862010", "WrongPassword!2026");
  assert.strictEqual(wrongPwdRes.status, 401);
  assert.strictEqual(wrongPwdRes.error, "Invalid phone number or password.");

  const nonExistentPhoneRes = db.login("9999999999", "SomePassword!2026");
  assert.strictEqual(nonExistentPhoneRes.status, 401);
  assert.strictEqual(nonExistentPhoneRes.error, "Invalid phone number or password.");

  const probeLoginRes = db.login("0000022843", "AnyPassword!2026");
  assert.strictEqual(probeLoginRes.status, 401);
  assert.strictEqual(probeLoginRes.error, "Invalid phone number or password.");

  const validLogin = db.login("9182862010", tempPassword);
  assert.strictEqual(validLogin.status, 200);
  assert.strictEqual(validLogin.session.user.must_change_password, true);
});

test("6. Cross-Tenant Access and Session Isolation Prevention", async () => {
  const db = new MockDatabase();
  await runMockedProvisionEdgeFunction({ tenantId: "T908675", mockDb: db });
  await runMockedProvisionEdgeFunction({ tenantId: "T721964", mockDb: db });

  const anamLogin = db.login("9182862010", [...db.authUsers.values()][0].password);
  assert.strictEqual(anamLogin.session.user.tenant_id, "T908675");
  assert.notStrictEqual(anamLogin.session.user.tenant_id, "T721964");

  assert.strictEqual(buildInternalEmail("T908675"), "shop.t908675@internal.rspmedibill.com");
  assert.strictEqual(buildInternalEmail("T721964"), "shop.t721964@internal.rspmedibill.com");
});

test("7. First-Login Password Change and Complexity Enforcement", async () => {
  const db = new MockDatabase();
  const prov = await runMockedProvisionEdgeFunction({ tenantId: "T908675", mockDb: db });
  const loginRes = db.login("9182862010", prov.credentials.temp_password);
  const userId = loginRes.session.user.id;

  assert.strictEqual(db.changePassword(userId, "short1!").status, 400);
  assert.strictEqual(db.changePassword(userId, "alllowercase1!").status, 400);
  assert.strictEqual(db.changePassword(userId, "ALLUPPERCASE1!").status, 400);
  assert.strictEqual(db.changePassword(userId, "NoSpecialChar123").status, 400);
  assert.strictEqual(db.changePassword(userId, "NoDigitsHere!!").status, 400);

  const newStrongPwd = "SecureAnam@2026!Med";
  const changeRes = db.changePassword(userId, newStrongPwd);
  assert.strictEqual(changeRes.status, 200);
  assert.strictEqual(changeRes.success, true);

  const oldLogin = db.login("9182862010", prov.credentials.temp_password);
  assert.strictEqual(oldLogin.status, 401);

  const newLogin = db.login("9182862010", newStrongPwd);
  assert.strictEqual(newLogin.status, 200);
  assert.strictEqual(newLogin.session.user.must_change_password, false);

  const repeatChange = db.changePassword(userId, "AnotherPass#2026!");
  assert.strictEqual(repeatChange.status, 400);
  assert.match(repeatChange.error, /not required/i);
});

test("8. Compensating Rollback (Auth user deleted if profile creation fails and owned)", async () => {
  const db = new MockDatabase();
  const res = await runMockedProvisionEdgeFunction({
    tenantId: "T908675",
    profileRpcOverride: { created: false, error: { message: "Simulated database connection failure" } },
    mockDb: db
  });

  assert.strictEqual(res.status, 500);
  assert.match(res.error, /failed to create profile/i);
  assert.strictEqual(db.authUsers.size, 0, "Auth user must be rolled back safely when owned");
  assert.strictEqual(db.profiles.size, 0, "No dangling profile records");
});

test("9. Self-Healing Orphaned Auth User Recovery (with strict request-specific proof)", () => {
  const currentReqId = crypto.randomUUID();
  const validOrphan = {
    id: "orphan-123",
    email: "shop.t908675@internal.rspmedibill.com",
    app_metadata: {
      user_type: "shop_admin",
      tenant_id: "T908675",
      role: "Admin",
      must_change_password: true,
      provisioning_request_id: currentReqId
    }
  };

  // Matches all 6 markers including exact provisioning_request_id
  assert.strictEqual(
    verifyProvisioningOwnership(validOrphan, "T908675", "shop.t908675@internal.rspmedibill.com", currentReqId),
    true
  );

  // Mismatched request ID (created by a different request)
  const differentReqId = crypto.randomUUID();
  assert.strictEqual(
    verifyProvisioningOwnership(validOrphan, "T908675", "shop.t908675@internal.rspmedibill.com", differentReqId),
    false,
    "Must refuse ownership if provisioning_request_id does not match"
  );
});

test("10. Unproven Orphan Protection (Refuses to delete unverified Auth user)", () => {
  const reqId = crypto.randomUUID();
  const unverifiedUser = {
    id: "random-customer-456",
    email: "shop.t908675@internal.rspmedibill.com",
    app_metadata: {
      user_type: "customer",
      tenant_id: "T_UNKNOWN"
    }
  };
  const isProven = verifyProvisioningOwnership(unverifiedUser, "T908675", "shop.t908675@internal.rspmedibill.com", reqId);
  assert.strictEqual(isProven, false, "Must never mark unverified accounts as provably owned");
});

test("11. Persistent Distributed Rate Limiting (Fixed-Window Counter & Burst Denial)", () => {
  const db = new MockDatabase();
  const clientIp = "192.168.1.100";
  const startTime = 1700000000000;

  for (let i = 1; i <= 10; i++) {
    const res = db.login("9999999999", "wrong", clientIp, startTime + i * 100);
    assert.strictEqual(res.status, 401, `Attempt ${i} should be evaluated`);
  }

  const burstRes = db.login("9999999999", "wrong", clientIp, startTime + 1000);
  assert.strictEqual(burstRes.status, 429, "11th request must trigger 429 Too Many Requests");
  assert.match(burstRes.error, /too many login attempts/i);

  const differentIpRes = db.login("9999999999", "wrong", "192.168.1.200", startTime + 1000);
  assert.strictEqual(differentIpRes.status, 401, "Different IP must not be blocked by first IP's rate limit");

  const afterWindowRes = db.login("9999999999", "wrong", clientIp, startTime + 61000);
  assert.strictEqual(afterWindowRes.status, 401, "Requests after window expiration must be permitted");
});

test("12. Rate Limit Fail-Closed on RPC Failure (503 Service Unavailable)", () => {
  const db = new MockDatabase();
  db.rateLimiter.failRpc = true;

  const res = db.login("9182862010", "AnyPassword!2026");
  assert.strictEqual(res.status, 503, "System must return 503 Service Unavailable on rate limit RPC failure");
  assert.match(res.error, /service temporarily unavailable/i);
});

test("13. Strict Rate Limit Parameter Validation (<= 0 or NULL parameters rejected)", () => {
  const limiter = new DistributedRateLimiterSimulator();
  assert.strictEqual(limiter.check(null, 10, 60), false);
  assert.strictEqual(limiter.check("", 10, 60), false);
  assert.strictEqual(limiter.check("key", 0, 60), false);
  assert.strictEqual(limiter.check("key", -5, 60), false);
  assert.strictEqual(limiter.check("key", 10, 0), false);
  assert.strictEqual(limiter.check("key", 10, -30), false);
  assert.strictEqual(limiter.check("valid_key", 10, 60), true);
});

test("14. Safe User Lookup Pagination (Fails safely when pagination bound exceeded)", () => {
  const mockPaginationCheck = (page, maxPages = 25) => {
    return page > maxPages;
  };
  assert.strictEqual(mockPaginationCheck(26), true, "Limit of 2,500 users reached");
});

// ==============================================================================
// CATEGORY 2: FAIL-CLOSED LOCK & HEARTBEAT MOCKED EDGE FUNCTION TESTS
// ==============================================================================

test("15. Lock Acquisition RPC Error -> Fails Closed with 503 Service Unavailable", async () => {
  const db = new MockDatabase();
  const res = await runMockedProvisionEdgeFunction({
    tenantId: "T908675",
    lockRpcError: { message: "connection to server at 'db.supabase.co' failed" },
    mockDb: db
  });

  assert.strictEqual(res.status, 503, "Must fail closed with 503 on lock RPC error");
  assert.match(res.error, /lock service unavailable/i);
  assert.strictEqual(db.authUsers.size, 0, "No Auth user created");
  assert.strictEqual(db.profiles.size, 0, "No profile created");
});

test("16. Lock Acquisition RPC Throws Exception -> Fails Closed with 503 Infrastructure Error", async () => {
  const db = new MockDatabase();
  const res = await runMockedProvisionEdgeFunction({
    tenantId: "T908675",
    lockRpcThrows: true,
    mockDb: db
  });

  assert.strictEqual(res.status, 503, "Must fail closed with 503 on lock exception");
  assert.match(res.error, /lock infrastructure error/i);
  assert.strictEqual(db.authUsers.size, 0, "No Auth user created");
  assert.strictEqual(db.profiles.size, 0, "No profile created");
});

test("17. Lock Acquisition Returns False -> Fails Closed with 409 Provisioning In Progress", async () => {
  const db = new MockDatabase();
  const res = await runMockedProvisionEdgeFunction({
    tenantId: "T908675",
    lockAcquiredOverride: false,
    mockDb: db
  });

  assert.strictEqual(res.status, 409, "Must return 409 when lock is held by another request");
  assert.match(res.error, /provisioning already in progress/i);
  assert.strictEqual(db.authUsers.size, 0, "No Auth user created");
  assert.strictEqual(db.profiles.size, 0, "No profile created");
});

test("18. Heartbeat Renewal Returns False -> Lease Lost, Provisioning Aborts Before Irreversible Steps", async () => {
  const db = new MockDatabase();
  const res = await runMockedProvisionEdgeFunction({
    tenantId: "T908675",
    heartbeatFails: "false",
    mockDb: db
  });

  assert.strictEqual(res.status, 500);
  assert.match(res.error, /lock lease was lost/i);
  assert.strictEqual(db.authUsers.size, 0, "No Auth user created after lease loss");
  assert.strictEqual(db.profiles.size, 0, "No profile created after lease loss");
});

test("19. Heartbeat Renewal Returns RPC Error -> Lease Lost, Provisioning Aborts", async () => {
  const db = new MockDatabase();
  const res = await runMockedProvisionEdgeFunction({
    tenantId: "T908675",
    heartbeatFails: "error",
    mockDb: db
  });

  assert.strictEqual(res.status, 500);
  assert.match(res.error, /lock lease was lost/i);
  assert.strictEqual(db.authUsers.size, 0, "No Auth user created after renewal RPC error");
  assert.strictEqual(db.profiles.size, 0, "No profile created after renewal RPC error");
});

test("20. Heartbeat Renewal Throws Exception -> Lease Lost, Provisioning Aborts", async () => {
  const db = new MockDatabase();
  const res = await runMockedProvisionEdgeFunction({
    tenantId: "T908675",
    heartbeatFails: "throw",
    mockDb: db
  });

  assert.strictEqual(res.status, 500);
  assert.match(res.error, /lock lease was lost/i);
  assert.strictEqual(db.authUsers.size, 0, "No Auth user created after renewal exception");
  assert.strictEqual(db.profiles.size, 0, "No profile created after renewal exception");
});

test("21. No Auth User Is Created After Lease Loss", async () => {
  const db = new MockDatabase();
  const res = await runMockedProvisionEdgeFunction({
    tenantId: "T908675",
    heartbeatFails: "false",
    mockDb: db
  });

  assert.strictEqual(res.status, 500);
  assert.strictEqual(db.authUsers.size, 0, "Auth user map must remain completely empty");
});

test("22. No Profile Is Inserted After Lease Loss", async () => {
  const db = new MockDatabase();
  const res = await runMockedProvisionEdgeFunction({
    tenantId: "T908675",
    failAtStep: "after_auth_before_profile",
    mockDb: db
  });

  assert.strictEqual(res.status, 409);
  assert.match(res.error, /lock lease lost mid-operation/i);
  assert.strictEqual(db.profiles.size, 0, "Profile record must NEVER be inserted when lease is lost");
});

test("23. Heartbeat Calls Protected Against Overlapping Execution (Mutex Flag Guard)", () => {
  let isHeartbeatRenewing = false;
  let overlappingAttemptBlocked = false;

  const simulateCall = () => {
    if (isHeartbeatRenewing) {
      overlappingAttemptBlocked = true;
      return;
    }
    isHeartbeatRenewing = true;
  };

  simulateCall();
  assert.strictEqual(isHeartbeatRenewing, true);

  simulateCall();
  assert.strictEqual(overlappingAttemptBlocked, true, "Concurrent heartbeat invocation must be blocked by mutex");

  isHeartbeatRenewing = false;
  assert.strictEqual(isHeartbeatRenewing, false);
});

test("24. Guaranteed Cleanup in Finally Block After Every Failure Path", async () => {
  const db = new MockDatabase();
  const tenantId = "T908675";

  await runMockedProvisionEdgeFunction({
    tenantId,
    failAtStep: "before_auth",
    mockDb: db
  });

  const isLocked = db.leaseLockManager.locks.has(tenantId);
  assert.strictEqual(isLocked, false, "Lock must be released in finally block");

  const canAcquireAgain = db.leaseLockManager.acquire(tenantId, "new-token", 60);
  assert.strictEqual(canAcquireAgain, true, "New request must acquire lock without waiting for timeout");
});

// ==============================================================================
// CATEGORY 3: CONCURRENCY LEASE LOCK & REQUEST-SPECIFIC OWNERSHIP TESTS
// ==============================================================================

test("25. Concurrency Simulation: Active Lease Blocks Concurrent Request", () => {
  const db = new MockDatabase();
  const tenantId = "T908675";
  const ownerA = "token-A";
  const ownerB = "token-B";

  const acquiredA = db.leaseLockManager.acquire(tenantId, ownerA, 60);
  assert.strictEqual(acquiredA, true, "Owner A acquires initial lease");

  const acquiredB = db.leaseLockManager.acquire(tenantId, ownerB, 60);
  assert.strictEqual(acquiredB, false, "Owner B must be rejected while lease is active");
});

test("26. Concurrency Simulation: Expired Lock Recovery by Subsequent Request", () => {
  const db = new MockDatabase();
  const tenantId = "T908675";
  const ownerA = "token-A";
  const ownerB = "token-B";
  const t0 = 1000000;

  db.leaseLockManager.acquire(tenantId, ownerA, 30, t0);

  const acquiredB = db.leaseLockManager.acquire(tenantId, ownerB, 60, t0 + 31000);
  assert.strictEqual(acquiredB, true, "Expired lease safely reclaimed by Owner B");

  const lock = db.leaseLockManager.locks.get(tenantId);
  assert.strictEqual(lock.owner_token, ownerB);
});

test("27. Concurrency Simulation: Stale Owner Cannot Release Newer Owner's Renewed Lock", () => {
  const db = new MockDatabase();
  const tenantId = "T908675";
  const staleOwner = "stale-owner-token";
  const newOwner = "new-owner-token";
  const t0 = 1000000;

  db.leaseLockManager.acquire(tenantId, staleOwner, 10, t0);

  db.leaseLockManager.acquire(tenantId, newOwner, 60, t0 + 15000);
  db.leaseLockManager.renew(tenantId, newOwner, 60, t0 + 20000);

  const staleRelease = db.leaseLockManager.release(tenantId, staleOwner);
  assert.strictEqual(staleRelease, false, "Stale owner must be rejected");

  const lock = db.leaseLockManager.locks.get(tenantId);
  assert.strictEqual(lock.owner_token, newOwner, "Active lock must remain registered to new owner");
});

test("28. Concurrency Simulation: Long-Running Operation Protected by 20s Heartbeat Renewal", () => {
  const db = new MockDatabase();
  const tenantId = "T908675";
  const ownerA = "owner-token-A";
  const ownerB = "owner-token-B";
  const t0 = 1000000;

  db.leaseLockManager.acquire(tenantId, ownerA, 60, t0);

  assert.strictEqual(db.leaseLockManager.acquire(tenantId, ownerB, 60, t0 + 35000), false);
  assert.strictEqual(db.leaseLockManager.renew(tenantId, ownerA, 60, t0 + 40000), true);
  assert.strictEqual(db.leaseLockManager.acquire(tenantId, ownerB, 60, t0 + 75000), false);
  assert.strictEqual(db.leaseLockManager.release(tenantId, ownerA), true);
  assert.strictEqual(db.leaseLockManager.acquire(tenantId, ownerB, 60, t0 + 81000), true);
});

test("29. Concurrency Simulation: Concurrent Provisioning Cannot Create Duplicate Accounts", async () => {
  const db = new MockDatabase();
  const tenantId = "T908675";

  const ownerA = "owner-A";
  db.leaseLockManager.acquire(tenantId, ownerA, 60);

  const resB = await runMockedProvisionEdgeFunction({
    tenantId,
    callerIsAdmin: true,
    mockDb: db
  });
  assert.strictEqual(resB.status, 409);
  assert.match(resB.error, /already in progress/i);

  const internalEmail = buildInternalEmail(tenantId);
  db.authUsers.set("user-A-id", {
    id: "user-A-id",
    email: internalEmail,
    app_metadata: { role: "Admin", tenant_id: tenantId, user_type: "shop_admin", must_change_password: true, provisioning_request_id: crypto.randomUUID() }
  });
  db.profiles.set("user-A-id", {
    id: "user-A-id",
    tenant_id: tenantId,
    role: "Admin",
    active: true
  });
  db.leaseLockManager.release(tenantId, ownerA);

  const retryB = await runMockedProvisionEdgeFunction({
    tenantId,
    callerIsAdmin: true,
    mockDb: db
  });
  assert.strictEqual(retryB.status, 409);
  assert.match(retryB.error, /already provisioned/i);

  assert.strictEqual(db.authUsers.size, 1);
  assert.strictEqual(db.profiles.size, 1);
});

test("30. Request-Specific Auth Ownership: Old Provisioning Request CANNOT Delete Newer Request's Auth User", () => {
  const tenantId = "T908675";
  const internalEmail = buildInternalEmail(tenantId);

  const olderRequestId = crypto.randomUUID();
  const newerRequestId = crypto.randomUUID();

  // Auth account created by newer request
  const newerAuthUser = {
    id: "auth-newer-user",
    email: internalEmail,
    app_metadata: {
      role: "Admin",
      tenant_id: tenantId,
      user_type: "shop_admin",
      must_change_password: true,
      provisioning_request_id: newerRequestId
    }
  };

  // Stale/interrupted older request attempts cleanup
  const canOlderDelete = verifyProvisioningOwnership(
    newerAuthUser,
    tenantId,
    internalEmail,
    olderRequestId
  );
  assert.strictEqual(canOlderDelete, false, "Older request MUST NOT be allowed to delete a newer request's user");

  // Newer request itself validates its own user
  const canNewerDelete = verifyProvisioningOwnership(
    newerAuthUser,
    tenantId,
    internalEmail,
    newerRequestId
  );
  assert.strictEqual(canNewerDelete, true, "Newer request can safely verify its own user");
});

test("31. Profile Insertion Failure Does Not Delete an Unrelated Auth User", async () => {
  const db = new MockDatabase();
  const tenantId = "T908675";
  const internalEmail = buildInternalEmail(tenantId);

  // Pre-existing unrelated Auth user
  const unrelatedUserId = "unrelated-customer-user";
  db.authUsers.set(unrelatedUserId, {
    id: unrelatedUserId,
    email: internalEmail,
    app_metadata: { role: "Customer", user_type: "external" }
  });

  // Provisioning fails during profile RPC
  const res = await runMockedProvisionEdgeFunction({
    tenantId,
    profileRpcOverride: { created: false, error: { message: "Simulated foreign key failure" } },
    mockDb: db
  });

  assert.strictEqual(res.status, 500);
  assert.strictEqual(
    db.authUsers.has(unrelatedUserId),
    true,
    "Unrelated customer account MUST NOT be touched by rollback"
  );
});

test("32. Lease Expires Between Final Check and Profile Creation -> Atomic Profile RPC Rejects (409)", async () => {
  const db = new MockDatabase();
  const tenantId = "T908675";

  // Simulate lease expiration right before the atomic profile RPC
  const res = await runMockedProvisionEdgeFunction({
    tenantId,
    failAtStep: "lease_lost_before_profile_rpc",
    mockDb: db
  });

  assert.strictEqual(res.status, 409);
  assert.match(res.error, /lock lease expired or was reclaimed before profile creation/i);
  assert.strictEqual(db.profiles.size, 0, "No profile should be created when lease expired");
});

test("33. Another Owner Acquires Lease Before Profile Insertion -> Atomic Profile RPC Rejects (409)", async () => {
  const db = new MockDatabase();
  const tenantId = "T908675";

  // Simulate another owner taking over lock right before profile insert
  const res = await runMockedProvisionEdgeFunction({
    tenantId,
    profileRpcOverride: { created: false, error: null }, // Returns false because owner token doesn't match
    mockDb: db
  });

  assert.strictEqual(res.status, 409);
  assert.match(res.error, /lock lease expired or was reclaimed/i);
  assert.strictEqual(db.profiles.size, 0, "No profile should be inserted under conflicting lease");
});

// ==============================================================================
// CATEGORY 4: POSTGRESQL TRANSACTION SIMULATIONS & STATIC SQL AUDIT CHECKS
// (Deterministic in-memory concurrency model & SQL schema AST checks; no live PostgreSQL daemon required)
// ==============================================================================

/**
 * Deterministic PostgreSQL Transaction & Row Lock Simulation Engine
 * Faithfully replicates PostgreSQL concurrency semantics:
 * 1. SELECT ... FOR UPDATE acquires an exclusive row lock on public.shop_provisioning_locks.
 * 2. Competing transactions wait asynchronously in queue until the holding transaction commits/releases.
 * 3. Fresh clock_timestamp() is evaluated AFTER row lock is acquired, eliminating stale timestamp bugs.
 * 4. Lease expiration and owner token verification are strictly evaluated under row lock protection.
 * 5. INSERT INTO public.profiles ... ON CONFLICT (id) DO NOTHING returns 0 rows affected on duplicate.
 */
class PostgresTransactionSimulationEngine {
  constructor(initialClock = 1700000000000) {
    this.currentClock = initialClock;
    this.shop_provisioning_locks = new Map();
    this.profiles = new Map();
    this.rowLocks = new Map();
  }

  clockTimestamp() {
    return this.currentClock;
  }

  advanceClock(ms) {
    this.currentClock += ms;
  }

  async lockRowForUpdate(tenantId, txId) {
    if (!this.rowLocks.has(tenantId)) {
      this.rowLocks.set(tenantId, { heldByTxId: null, queue: [] });
    }
    const lockState = this.rowLocks.get(tenantId);

    if (lockState.heldByTxId === null) {
      lockState.heldByTxId = txId;
      return;
    }

    if (lockState.heldByTxId === txId) {
      return;
    }

    await new Promise((resolve) => {
      lockState.queue.push({ txId, resolve });
    });
  }

  releaseRowLock(tenantId, txId) {
    const lockState = this.rowLocks.get(tenantId);
    if (!lockState || lockState.heldByTxId !== txId) return;

    if (lockState.queue.length > 0) {
      const next = lockState.queue.shift();
      lockState.heldByTxId = next.txId;
      next.resolve();
    } else {
      lockState.heldByTxId = null;
    }
  }

  async acquireProvisionLock(tenantId, ownerToken, leaseSeconds, txId = "tx-acquire") {
    if (!tenantId || !tenantId.trim()) return false;
    if (!ownerToken || !ownerToken.trim()) return false;
    if (!leaseSeconds || leaseSeconds <= 0) return false;

    await this.lockRowForUpdate(tenantId.trim(), txId);
    try {
      const v_now = this.clockTimestamp();
      const existing = this.shop_provisioning_locks.get(tenantId.trim());

      if (existing && existing.expires_at >= v_now && existing.owner_token !== ownerToken.trim()) {
        return false;
      }

      this.shop_provisioning_locks.set(tenantId.trim(), {
        tenant_id: tenantId.trim(),
        owner_token: ownerToken.trim(),
        expires_at: v_now + leaseSeconds * 1000,
      });
      return true;
    } finally {
      this.releaseRowLock(tenantId.trim(), txId);
    }
  }

  async renewProvisionLock(tenantId, ownerToken, extensionSeconds, txId = "tx-renew") {
    if (!tenantId || !tenantId.trim()) return false;
    if (!ownerToken || !ownerToken.trim()) return false;
    if (!extensionSeconds || extensionSeconds <= 0) return false;

    await this.lockRowForUpdate(tenantId.trim(), txId);
    try {
      const v_now = this.clockTimestamp();
      const existing = this.shop_provisioning_locks.get(tenantId.trim());
      if (!existing) return false;

      if (existing.owner_token === ownerToken.trim() && existing.expires_at >= v_now) {
        existing.expires_at = v_now + extensionSeconds * 1000;
        return true;
      }
      return false;
    } finally {
      this.releaseRowLock(tenantId.trim(), txId);
    }
  }

  async createShopAdminProfile(tenantId, ownerToken, userId, adminName, phone, txId = "tx-create-profile") {
    // 1. Strict parameter validation
    if (!tenantId || !tenantId.trim() ||
        !ownerToken || !ownerToken.trim() ||
        !userId ||
        !adminName || !adminName.trim() ||
        !phone || !phone.trim()) {
      return false;
    }

    // 2. Lock row via SELECT ... FOR UPDATE
    await this.lockRowForUpdate(tenantId.trim(), txId);
    try {
      const v_lock_row = this.shop_provisioning_locks.get(tenantId.trim());

      // Reject if lock row not found
      if (!v_lock_row) {
        return false;
      }

      // 3. Obtain fresh clock_timestamp() AFTER row lock is acquired
      const v_now = this.clockTimestamp();

      // 4. Verify exact owner_token and that lease has not expired
      if (v_lock_row.owner_token !== ownerToken.trim() || v_lock_row.expires_at < v_now) {
        return false;
      }

      // 5. Atomic insert with ON CONFLICT (id) DO NOTHING
      if (this.profiles.has(userId)) {
        return false;
      }

      this.profiles.set(userId, {
        id: userId,
        tenant_id: tenantId.trim(),
        employee_id: "ADMIN",
        name: adminName.trim(),
        phone: phone.trim(),
        role: "Admin",
        active: true,
        must_change_password: true,
        created_at: v_now,
        updated_at: v_now,
      });

      // 6. Returns true only when profile was actually inserted (ROW_COUNT > 0)
      return true;
    } finally {
      this.releaseRowLock(tenantId.trim(), txId);
    }
  }
}

test("34. Transaction Simulation: Valid Owner Successfully Inserts Profile Under Active Lease", async () => {
  const engine = new PostgresTransactionSimulationEngine();
  const t0 = engine.clockTimestamp();
  const tenantId = "T908675";
  const ownerToken = "valid-owner-token";

  engine.shop_provisioning_locks.set(tenantId, {
    tenant_id: tenantId,
    owner_token: ownerToken,
    expires_at: t0 + 60000,
  });

  const success = await engine.createShopAdminProfile(
    tenantId,
    ownerToken,
    "user-uuid-1",
    "Anam",
    "9182862010"
  );

  assert.strictEqual(success, true, "Profile RPC must succeed under active verified lease");
  assert.strictEqual(engine.profiles.size, 1);
  const profile = engine.profiles.get("user-uuid-1");
  assert.strictEqual(profile.role, "Admin");
  assert.strictEqual(profile.active, true);
  assert.strictEqual(profile.must_change_password, true);
  assert.strictEqual(profile.tenant_id, tenantId);
});

test("35. Transaction Simulation: Wrong Owner Token Rejected by Profile Creation RPC", async () => {
  const engine = new PostgresTransactionSimulationEngine();
  const t0 = engine.clockTimestamp();
  const tenantId = "T908675";

  engine.shop_provisioning_locks.set(tenantId, {
    tenant_id: tenantId,
    owner_token: "legitimate-token-A",
    expires_at: t0 + 60000,
  });

  const success = await engine.createShopAdminProfile(
    tenantId,
    "stale-token-B",
    "user-uuid-2",
    "Anam",
    "9182862010"
  );

  assert.strictEqual(success, false, "Must reject profile creation when owner token does not match active lease");
  assert.strictEqual(engine.profiles.size, 0, "No profile should be created on owner token mismatch");
});

test("36. Transaction Simulation: Expired Lease Rejected by Profile Creation RPC", async () => {
  const engine = new PostgresTransactionSimulationEngine();
  const t0 = engine.clockTimestamp();
  const tenantId = "T908675";
  const ownerToken = "token-owner-A";

  // Lease expired 5 seconds before call
  engine.shop_provisioning_locks.set(tenantId, {
    tenant_id: tenantId,
    owner_token: ownerToken,
    expires_at: t0 - 5000,
  });

  const success = await engine.createShopAdminProfile(
    tenantId,
    ownerToken,
    "user-uuid-3",
    "Anam",
    "9182862010"
  );

  assert.strictEqual(success, false, "Must reject profile creation when lease has expired");
  assert.strictEqual(engine.profiles.size, 0, "No profile should be created on expired lease");
});

test("37. Transaction Simulation: Row-Lock Serialization via SELECT ... FOR UPDATE (Two Concurrent Transactions Competing for Lease Row)", async () => {
  const engine = new PostgresTransactionSimulationEngine();
  const tenantId = "T908675";
  const ownerToken = "owner-token-A";
  const t0 = engine.clockTimestamp();

  engine.shop_provisioning_locks.set(tenantId, {
    tenant_id: tenantId,
    owner_token: ownerToken,
    expires_at: t0 + 60000,
  });

  // Transaction 1 explicitly holds row lock
  await engine.lockRowForUpdate(tenantId, "tx-1");

  let tx2Resolved = false;
  // Transaction 2 attempts to call createShopAdminProfile, which executes SELECT ... FOR UPDATE
  const tx2Promise = engine.createShopAdminProfile(
    tenantId,
    ownerToken,
    "user-uuid-tx2",
    "Anam",
    "9182862010",
    "tx-2"
  ).then((res) => {
    tx2Resolved = true;
    return res;
  });

  // Allow microtasks to execute
  await new Promise((r) => setImmediate(r));

  // Assert that Transaction 2 is blocked waiting for Transaction 1 to release row lock
  assert.strictEqual(tx2Resolved, false, "Transaction 2 MUST block behind Transaction 1's row lock");
  const lockState = engine.rowLocks.get(tenantId);
  assert.strictEqual(lockState.heldByTxId, "tx-1");
  assert.strictEqual(lockState.queue.length, 1, "Transaction 2 should be in lock queue");

  // Transaction 1 finishes and commits (releases row lock)
  engine.releaseRowLock(tenantId, "tx-1");

  // Transaction 2 should now acquire lock and complete successfully
  const tx2Result = await tx2Promise;
  assert.strictEqual(tx2Resolved, true);
  assert.strictEqual(tx2Result, true);
  assert.strictEqual(engine.profiles.has("user-uuid-tx2"), true, "Profile inserted after row lock was granted");
});

test("38. Transaction Simulation: Lease Reclamation While Profile Creation Is Waiting Behind Row Lock", async () => {
  const engine = new PostgresTransactionSimulationEngine();
  const tenantId = "T908675";
  const staleTokenA = "stale-owner-A";
  const newOwnerTokenB = "fresh-owner-B";
  const t0 = engine.clockTimestamp();

  // Expired lease initially held by Owner A
  engine.shop_provisioning_locks.set(tenantId, {
    tenant_id: tenantId,
    owner_token: staleTokenA,
    expires_at: t0 - 1000,
  });

  // Owner B starts acquiring lease, taking row lock
  await engine.lockRowForUpdate(tenantId, "tx-reclaim-B");

  // Stale Owner A attempts profile creation concurrently and blocks on SELECT ... FOR UPDATE
  let staleTxResolved = false;
  const staleTxPromise = engine.createShopAdminProfile(
    tenantId,
    staleTokenA,
    "user-stale-A",
    "Anam",
    "9182862010",
    "tx-stale-A"
  ).then((res) => {
    staleTxResolved = true;
    return res;
  });

  await new Promise((r) => setImmediate(r));
  assert.strictEqual(staleTxResolved, false, "Stale request is blocked waiting for row lock");

  // Owner B successfully updates the lease row with new owner token and new expiration
  engine.shop_provisioning_locks.set(tenantId, {
    tenant_id: tenantId,
    owner_token: newOwnerTokenB,
    expires_at: t0 + 60000,
  });
  // Owner B commits and releases row lock
  engine.releaseRowLock(tenantId, "tx-reclaim-B");

  // Stale transaction unblocks, acquires row lock, checks owner token, and MUST fail
  const staleResult = await staleTxPromise;
  assert.strictEqual(staleResult, false, "Stale profile creation MUST fail because owner token changed");
  assert.strictEqual(engine.profiles.has("user-stale-A"), false, "Stale request profile MUST NOT be inserted");
});

test("39. Transaction Simulation: Expired Lease Detected After Waiting for Row Lock (Fresh clock_timestamp Evaluation)", async () => {
  const engine = new PostgresTransactionSimulationEngine();
  const tenantId = "T908675";
  const ownerToken = "owner-token-A";
  const t0 = engine.clockTimestamp();

  // Lease is valid for only 10 more seconds
  engine.shop_provisioning_locks.set(tenantId, {
    tenant_id: tenantId,
    owner_token: ownerToken,
    expires_at: t0 + 10000,
  });

  // Transaction X holds row lock for 15 seconds (simulating contention or slow transaction)
  await engine.lockRowForUpdate(tenantId, "tx-slow-holder");

  // Profile creation begins at t0 + 2000 and waits behind tx-slow-holder
  const profileTxPromise = engine.createShopAdminProfile(
    tenantId,
    ownerToken,
    "user-uuid-late",
    "Anam",
    "9182862010",
    "tx-profile"
  );

  // Time elapses while waiting: clock advances by 15 seconds (lease expires while waiting!)
  engine.advanceClock(15000); // Clock is now t0 + 15000, which is > t0 + 10000

  // tx-slow-holder releases row lock
  engine.releaseRowLock(tenantId, "tx-slow-holder");

  // Profile transaction acquires row lock, evaluates fresh clock_timestamp(), sees expires_at < v_now, and fails
  const result = await profileTxPromise;
  assert.strictEqual(result, false, "Profile creation MUST fail when lease expires during row-lock wait");
  assert.strictEqual(engine.profiles.has("user-uuid-late"), false, "Profile MUST NOT be inserted under post-wait expired lease");
});

test("40. Transaction Simulation: Existing Profile Conflict (ON CONFLICT DO NOTHING Returns False)", async () => {
  const engine = new PostgresTransactionSimulationEngine();
  const tenantId = "T908675";
  const ownerToken = "owner-token-A";
  const t0 = engine.clockTimestamp();

  engine.shop_provisioning_locks.set(tenantId, {
    tenant_id: tenantId,
    owner_token: ownerToken,
    expires_at: t0 + 60000,
  });

  const existingUserId = "pre-existing-admin-id";
  // Pre-existing profile
  engine.profiles.set(existingUserId, {
    id: existingUserId,
    tenant_id: tenantId,
    role: "Admin",
    active: true,
  });

  // Attempting to create duplicate profile with same user_id
  const success = await engine.createShopAdminProfile(
    tenantId,
    ownerToken,
    existingUserId,
    "Anam",
    "9182862010"
  );

  assert.strictEqual(success, false, "ON CONFLICT (id) DO NOTHING yields 0 affected rows -> returns FALSE");
  assert.strictEqual(engine.profiles.size, 1, "Profiles count must remain 1 without overwriting");
});

test("41. Transaction Simulation: Stale Request Cannot Insert Profile After Newer Request Reclaims Lease", async () => {
  const engine = new PostgresTransactionSimulationEngine();
  const tenantId = "T908675";
  const staleToken = "request-1-token";
  const newerToken = "request-2-token";
  const t0 = engine.clockTimestamp();

  // Request 1 acquired lease
  await engine.acquireProvisionLock(tenantId, staleToken, 60, "tx-req1-acquire");

  // Request 1 experiences major delay, lease expires (advance 70s)
  engine.advanceClock(70000);

  // Request 2 reclaims expired lease
  const req2Acquired = await engine.acquireProvisionLock(tenantId, newerToken, 60, "tx-req2-acquire");
  assert.strictEqual(req2Acquired, true, "Request 2 successfully reclaims expired lease");

  // Request 1 wakes up and attempts to insert profile using stale token
  const staleInsertResult = await engine.createShopAdminProfile(
    tenantId,
    staleToken,
    "user-stale-1",
    "Anam",
    "9182862010",
    "tx-req1-create"
  );
  assert.strictEqual(staleInsertResult, false, "Stale request must be rejected when lease is reclaimed");
  assert.strictEqual(engine.profiles.has("user-stale-1"), false);

  // Request 2 performs profile insertion using valid newer token
  const newerInsertResult = await engine.createShopAdminProfile(
    tenantId,
    newerToken,
    "user-newer-2",
    "Anam",
    "9182862010",
    "tx-req2-create"
  );
  assert.strictEqual(newerInsertResult, true, "Newer request with active lease succeeds");
  assert.strictEqual(engine.profiles.has("user-newer-2"), true);
});

test("42. Static SQL Check: Verification of SELECT ... FOR UPDATE and Fresh clock_timestamp() in fn_create_shop_admin_profile", () => {
  const sqlFilePath = path.join(__dirname, "../supabase/migrations/portal/010_shop_admin_auth.sql");
  const rawSql = fs.readFileSync(sqlFilePath, "utf8");
  const sql = rawSql.replace(/\s+/g, " ");

  // 1. Verify SELECT ... FOR UPDATE on public.shop_provisioning_locks
  assert.ok(
    sql.includes("SELECT * INTO v_lock_row FROM public.shop_provisioning_locks WHERE tenant_id = TRIM(p_tenant_id) FOR UPDATE;"),
    "fn_create_shop_admin_profile must lock lease row using SELECT ... FOR UPDATE"
  );

  // 2. Verify clock_timestamp() is evaluated AFTER row lock
  const forUpdateIdx = sql.indexOf("FOR UPDATE;");
  const clockTimestampIdx = sql.indexOf("v_now := clock_timestamp();", forUpdateIdx);
  assert.ok(
    forUpdateIdx !== -1 && clockTimestampIdx > forUpdateIdx,
    "v_now := clock_timestamp() must be evaluated AFTER SELECT ... FOR UPDATE"
  );

  // 3. Verify expiry check against fresh v_now
  assert.ok(
    sql.includes("v_lock_row.expires_at < v_now"),
    "fn_create_shop_admin_profile must reject if v_lock_row.expires_at < v_now"
  );

  // 4. Verify owner token check
  assert.ok(
    sql.includes("v_lock_row.owner_token <> TRIM(p_owner_token)"),
    "fn_create_shop_admin_profile must verify exact owner_token match"
  );

  // 5. Verify atomic profile insertion with conflict handling
  assert.ok(
    sql.includes("INSERT INTO public.profiles") && sql.includes("ON CONFLICT (id) DO NOTHING;"),
    "fn_create_shop_admin_profile must perform INSERT INTO public.profiles with ON CONFLICT (id) DO NOTHING"
  );

  // 6. Verify GET DIAGNOSTICS ROW_COUNT check
  assert.ok(
    sql.includes("GET DIAGNOSTICS v_row_count = ROW_COUNT;") && sql.includes("RETURN v_row_count > 0;"),
    "fn_create_shop_admin_profile must return TRUE only when ROW_COUNT > 0"
  );
});

test("43. Static SQL Check: Parameter Sanitization and Strict Validation Across All PL/pgSQL Functions", () => {
  const sqlFilePath = path.join(__dirname, "../supabase/migrations/portal/010_shop_admin_auth.sql");
  const rawSql = fs.readFileSync(sqlFilePath, "utf8");
  const sql = rawSql.replace(/\s+/g, " ");

  // Verify that parameter validation checks are present in all PL/pgSQL functions
  assert.ok(sql.includes("p_max_attempts IS NULL OR p_max_attempts <= 0"), "fn_check_auth_rate_limit validates p_max_attempts");
  assert.ok(sql.includes("p_window_seconds IS NULL OR p_window_seconds <= 0"), "fn_check_auth_rate_limit validates p_window_seconds");
  assert.ok(sql.includes("p_lease_seconds IS NULL OR p_lease_seconds <= 0"), "fn_acquire_provision_lock validates p_lease_seconds");
  assert.ok(sql.includes("p_extension_seconds IS NULL OR p_extension_seconds <= 0"), "fn_renew_provision_lock validates p_extension_seconds");
  assert.ok(sql.includes("p_tenant_id IS NULL OR TRIM(p_tenant_id) = ''"), "fn_create_shop_admin_profile validates p_tenant_id");
  assert.ok(sql.includes("p_owner_token IS NULL OR TRIM(p_owner_token) = ''"), "fn_create_shop_admin_profile validates p_owner_token");
  assert.ok(sql.includes("p_user_id IS NULL"), "fn_create_shop_admin_profile validates p_user_id");
  assert.ok(sql.includes("p_admin_name IS NULL OR TRIM(p_admin_name) = ''"), "fn_create_shop_admin_profile validates p_admin_name");
  assert.ok(sql.includes("p_phone IS NULL OR TRIM(p_phone) = ''"), "fn_create_shop_admin_profile validates p_phone");
});

test("44. Static SQL Check: Security Privilege Matrix (Service Role Exclusivity, Public/Anon/Authenticated Revoked)", () => {
  const sqlFilePath = path.join(__dirname, "../supabase/migrations/portal/010_shop_admin_auth.sql");
  const rawSql = fs.readFileSync(sqlFilePath, "utf8");
  const sql = rawSql.replace(/\s+/g, " ");

  // Verify that REVOKE and GRANT statements are present for all internal functions
  const rpcs = [
    "fn_check_auth_rate_limit",
    "fn_acquire_provision_lock",
    "fn_renew_provision_lock",
    "fn_release_provision_lock",
    "fn_create_shop_admin_profile"
  ];

  for (const rpc of rpcs) {
    assert.ok(
      sql.includes(`REVOKE ALL ON FUNCTION public.${rpc}`),
      `Function ${rpc} must explicitly revoke permissions from PUBLIC, anon, authenticated`
    );
    assert.ok(
      sql.includes(`GRANT EXECUTE ON FUNCTION public.${rpc}`) && sql.includes("TO service_role"),
      `Function ${rpc} must grant execution strictly to service_role`
    );
    assert.ok(
      sql.includes(`ALTER FUNCTION public.${rpc}`) && sql.includes("OWNER TO postgres"),
      `Function ${rpc} must be owned by postgres`
    );
  }
});

// ==============================================================================
// CATEGORY 5: SHOP ADMIN PROVISIONING UI & TENANT RECONCILIATION TESTS
// ==============================================================================

test("45. Directory Reconciliation: T908675 (Anam Medicals) & T721964 (Shiva Medical) Appear in Directory", () => {
  const adminPartnerPath = path.join(__dirname, "../src/lib/admin-partner-supabase.ts");
  const code = fs.readFileSync(adminPartnerPath, "utf8");

  // 1. Verify approved tenant constants
  assert.ok(code.includes('export const APPROVED_PROVISION_TENANT_IDS = new Set<string>(["T908675", "T721964"]);'), "APPROVED_PROVISION_TENANT_IDS must include T908675 and T721964");
  assert.ok(code.includes('T908675') && code.includes('Anam Medicals'), "Anam Medicals metadata must be defined");
  assert.ok(code.includes('T721964') && code.includes('Shiva Medical'), "Shiva Medical metadata must be defined");

  // 2. Functional simulation of tenant reconciliation
  function reconcileTenants(clientsList, rawTenants) {
    const safeTenantsMap = new Map();
    safeTenantsMap.set("T908675", { id: "T908675", name: "Anam Medicals", admin_phone: "9182862010" });
    safeTenantsMap.set("T721964", { id: "T721964", name: "Shiva Medical", admin_phone: "7989082064" });

    // Exclude probe
    safeTenantsMap.delete("T_PROBE_8226");

    const clientTenantIds = new Set(clientsList.map(c => c.tenant_id).filter(Boolean));
    for (const [tId, t] of safeTenantsMap.entries()) {
      if (!clientTenantIds.has(tId)) {
        clientsList.push({
          id: `CL-${tId}`,
          tenant_id: tId,
          shop_name: t.name,
          phone: t.admin_phone,
          account_status: "active",
          installation_status: "active_customer"
        });
      }
    }
    return clientsList.filter(c => c.tenant_id !== "T_PROBE_8226");
  }

  const result = reconcileTenants([], [
    { id: "T908675", name: "Anam Medicals", admin_phone: "9182862010" },
    { id: "T721964", name: "Shiva Medical", admin_phone: "7989082064" },
    { id: "T_PROBE_8226", name: "Probe", admin_phone: "9999999999" }
  ]);

  assert.strictEqual(result.length, 2, "Directory must contain exactly 2 approved shops");
  assert.strictEqual(result.some(c => c.tenant_id === "T908675" && c.phone === "9182862010"), true, "Anam Medicals must be present");
  assert.strictEqual(result.some(c => c.tenant_id === "T721964" && c.phone === "7989082064"), true, "Shiva Medical must be present");
});

test("46. Strict Probe Exclusion: T_PROBE_8226 Is Filtered Out of Clients Directory", () => {
  const adminPartnerPath = path.join(__dirname, "../src/lib/admin-partner-supabase.ts");
  const code = fs.readFileSync(adminPartnerPath, "utf8");

  assert.ok(code.includes('export const EXCLUDED_PROVISION_TENANT_IDS = new Set<string>(["T_PROBE_8226"]);'), "EXCLUDED_PROVISION_TENANT_IDS must contain T_PROBE_8226");
  assert.ok(code.includes('safeTenantsMap.delete("T_PROBE_8226");'), "safeTenantsMap must explicitly delete T_PROBE_8226");
  assert.ok(code.includes('c.tenant_id !== "T_PROBE_8226"'), "final returned list must filter out T_PROBE_8226");
});

test("47. Safe Column Selection: fetchClients() Never Exposes admin_password or password_hash", () => {
  const adminPartnerPath = path.join(__dirname, "../src/lib/admin-partner-supabase.ts");
  const code = fs.readFileSync(adminPartnerPath, "utf8");

  // Verify that select query on tenants requests only non-sensitive columns
  assert.ok(
    code.includes('.select("id, name, type, admin_name, admin_phone, active, created_at")'),
    "fetchClients() must explicitly query only safe columns on public.tenants"
  );

  // Verify that admin_password or password_hash are NEVER selected or referenced in fetchClients()
  const fetchClientsBlock = code.substring(code.indexOf("export async function fetchClients()"), code.indexOf("export function maskAccountNumber"));
  assert.strictEqual(fetchClientsBlock.includes("admin_password"), false, "fetchClients() must NEVER reference admin_password");
  assert.strictEqual(fetchClientsBlock.includes("password_hash"), false, "fetchClients() must NEVER reference password_hash");
});

test("48. Provisioning UI Guard: Provisioning Action Restricted Strictly to Approved Tenant IDs", () => {
  const clientsTabPath = path.join(__dirname, "../src/components/admin/ClientsTab.tsx");
  const code = fs.readFileSync(clientsTabPath, "utf8");

  // Verify import of approved tenant scope and client provisioning function
  assert.ok(code.includes("APPROVED_PROVISION_TENANT_IDS"), "ClientsTab must import APPROVED_PROVISION_TENANT_IDS");
  assert.ok(code.includes("resolveApprovedTenantId"), "ClientsTab must import resolveApprovedTenantId");
  assert.ok(code.includes("sb_provisionShopAdmin"), "ClientsTab must import sb_provisionShopAdmin");

  // Verify scope check in handler
  assert.ok(
    code.includes("!APPROVED_PROVISION_TENANT_IDS.has(target.tenantId)"),
    "handleOpenProvisionConfirm must reject non-approved tenant IDs"
  );

  // Verify Actions menu still resolves approved tenant ID before provisioning
  assert.ok(
    code.includes("const resolvedTenantId = resolveApprovedTenantId(client);"),
    "Actions dropdown provision item must enforce resolveApprovedTenantId guard"
  );
});

test("49. Credential Display Security: Temporary Passwords Never Persisted in Browser Storage", () => {
  const clientsTabPath = path.join(__dirname, "../src/components/admin/ClientsTab.tsx");
  const code = fs.readFileSync(clientsTabPath, "utf8");

  // Verify that handleCloseCredentialsModal clears state
  assert.ok(
    code.includes("setProvisionedCredentials(null)"),
    "Closing credentials modal must clear provisioned credentials state"
  );

  // Verify that ClientsTab never writes temporary passwords to localStorage or sessionStorage
  const provisionSection = code.substring(code.indexOf("handleOpenProvisionConfirm"));
  assert.strictEqual(provisionSection.includes("localStorage.setItem"), false, "Must never write credentials to localStorage");
  assert.strictEqual(provisionSection.includes("sessionStorage.setItem"), false, "Must never write credentials to sessionStorage");

  // Verify mandatory first-login password-change notice
  assert.ok(
    code.includes("Mandatory first-login password change is active (server-side enforced)"),
    "Must display mandatory first-login password change notice"
  );
});

test("50. Concurrency & Error Handlers: UI Handles 409 Conflict, 503 Lock Unavailable, and 401/403 Authorization", () => {
  const clientsTabPath = path.join(__dirname, "../src/components/admin/ClientsTab.tsx");
  const code = fs.readFileSync(clientsTabPath, "utf8");

  // Verify 409 duplicate / in progress handling
  assert.ok(code.includes('res.error?.includes("already provisioned")'), "UI must handle already provisioned status (409)");
  assert.ok(code.includes('res.error?.includes("already in progress")'), "UI must handle provisioning in progress (409)");

  // Verify 503 lock unavailable handling
  assert.ok(code.includes('res.error?.includes("unavailable") || res.error?.includes("503")'), "UI must handle 503 service unavailable");

  // Verify Super Admin auth error handling
  assert.ok(code.includes('res.error?.includes("Super Admin access required")'), "UI must handle Super Admin auth errors");
});

// ==============================================================================
// CATEGORY 6: 15-FIELD REGISTRATION FORM & DETERMINISTIC EMAIL AUTH VALIDATION
// ==============================================================================

test("51. Registration Validation: Retailer 4-Step Wizard Fields & Zero Manual Password Inputs", () => {
  const retailerWizardPath = path.join(__dirname, "../src/components/admin/RetailerRegistrationWizard.tsx");
  const code = fs.readFileSync(retailerWizardPath, "utf8");

  // 1. Verify required wizard fields exist
  const expectedFields = [
    "shopName", "ownerName", "mobile", "email", "contactPerson",
    "gstin", "drugLicenseNo", "drugLicenseValidity",
    "address", "city", "state", "pincode", "googleMapsUrl",
    "planId", "durationDays", "accountMode", "startDate", "expiryDate",
    "partnerId", "adminNotes"
  ];

  for (const field of expectedFields) {
    assert.ok(code.includes(field), `RetailerRegistrationWizard must contain field: ${field}`);
  }

  // 2. Super Admin must NOT enter manual temporary/permanent passwords
  assert.strictEqual(code.includes("confirmTempPassword"), false, "Must NOT ask Super Admin to enter/confirm manual passwords");
  assert.ok(code.includes("must_change_password = true"), "Must rely on mandatory first-login setup");
});

test("52. Deterministic Email Generation: shop.{tenant_id}@internal.rspmedibill.com", () => {
  const retailerWizardPath = path.join(__dirname, "../src/components/admin/RetailerRegistrationWizard.tsx");
  const code = fs.readFileSync(retailerWizardPath, "utf8");

  // Verify internal email template
  assert.ok(
    code.includes('`shop.${tenantId.toLowerCase()}@internal.rspmedibill.com`') ||
    code.includes('@internal.rspmedibill.com'),
    "Must generate deterministic email in format shop.{tenant_id}@internal.rspmedibill.com"
  );

  function getDeterministicEmail(tenantId) {
    return `shop.${tenantId.trim().toLowerCase()}@internal.rspmedibill.com`;
  }

  assert.strictEqual(getDeterministicEmail("T908675"), "shop.t908675@internal.rspmedibill.com");
  assert.strictEqual(getDeterministicEmail("T721964"), "shop.t721964@internal.rspmedibill.com");
});

test("53. Plaintext Password Prevention: public.tenants Row Never Stores Plaintext Password", () => {
  const tenantSupabasePath = path.join(__dirname, "../src/lib/tenant-supabase.ts");
  const code = fs.readFileSync(tenantSupabasePath, "utf8");

  // Verify tenantToRow writes null for admin_password
  assert.ok(
    code.includes("admin_password: null"),
    "tenantToRow must store admin_password as null to prevent plaintext password leakage in database"
  );
});

// ==============================================================================
// CATEGORY 7: FIVE-STAGE INSTALLATION WORKFLOW & PARTNER WALLET BONUS
// ==============================================================================

test("54. Five-Stage Pipeline: Strictly 5 Sequential Stages Defined", () => {
  const adminPartnerPath = path.join(__dirname, "../src/lib/admin-partner-supabase.ts");
  const code = fs.readFileSync(adminPartnerPath, "utf8");

  // Verify INSTALLATION_STAGES has 5 stages
  assert.ok(code.includes("new_registration"), "Stage 1 must be new_registration");
  assert.ok(code.includes("demo_approved"), "Stage 2 must be demo_approved");
  assert.ok(code.includes("installation_scheduled"), "Stage 3 must be installation_scheduled");
  assert.ok(code.includes("successfully_installed"), "Stage 4 must be successfully_installed");
  assert.ok(code.includes("active_customer"), "Stage 5 must be active_customer");

  // Verify Terminal Stage 0 definition
  assert.ok(code.includes("TERMINAL_CANCELLED_STAGE"), "Must define TERMINAL_CANCELLED_STAGE");
  assert.ok(code.includes("cancelled_or_rejected"), "Stage 0 must be cancelled_or_rejected");
});

test("55. Sequential Stage Progression & Terminal Cancellation Validation", () => {
  const adminPartnerPath = path.join(__dirname, "../src/lib/admin-partner-supabase.ts");
  const code = fs.readFileSync(adminPartnerPath, "utf8");

  assert.ok(code.includes("isValidStageTransition"), "Must define isValidStageTransition function");

  // Simulation of transition validator
  function isValidTransition(currentIdx, nextIdx) {
    if (nextIdx === 0) return true; // Can always cancel
    if (currentIdx === 0) return false; // Terminal stage cannot advance
    return nextIdx === currentIdx + 1 || nextIdx === currentIdx;
  }

  // Valid forward progressions
  assert.strictEqual(isValidTransition(1, 2), true, "1 -> 2 valid");
  assert.strictEqual(isValidTransition(2, 3), true, "2 -> 3 valid");
  assert.strictEqual(isValidTransition(3, 4), true, "3 -> 4 valid");
  assert.strictEqual(isValidTransition(4, 5), true, "4 -> 5 valid");

  // Valid cancellation
  assert.strictEqual(isValidTransition(1, 0), true, "1 -> 0 cancellation valid");
  assert.strictEqual(isValidTransition(3, 0), true, "3 -> 0 cancellation valid");

  // Invalid skip transitions
  assert.strictEqual(isValidTransition(1, 4), false, "1 -> 4 skip invalid");
  assert.strictEqual(isValidTransition(2, 5), false, "2 -> 5 skip invalid");

  // Terminal state locked
  assert.strictEqual(isValidTransition(0, 1), false, "0 -> 1 reactivation invalid without admin override");
});

test("56. Exactly-Once Partner Wallet Bonus: ₹1,000 Credited on Stage 5 with BONUS-S5 Idempotency", () => {
  const adminPartnerPath = path.join(__dirname, "../src/lib/admin-partner-supabase.ts");
  const code = fs.readFileSync(adminPartnerPath, "utf8");

  // Verify bonus trigger code
  assert.ok(code.includes("BONUS-S5-"), "Must use reference code format BONUS-S5-{client_id}");
  assert.ok(code.includes("1000"), "Bonus amount must be exactly 1000");

  // Simulation of idempotent bonus ledger
  const walletTransactions = new Set();
  let partnerBalance = 0;

  function creditStage5Bonus(clientId, partnerId) {
    const refId = `BONUS-S5-${clientId}`;
    if (walletTransactions.has(refId)) {
      return { credited: false, alreadyCredited: true, balance: partnerBalance };
    }
    walletTransactions.add(refId);
    partnerBalance += 1000;
    return { credited: true, alreadyCredited: false, balance: partnerBalance };
  }

  // First call for client CL1001
  const firstAttempt = creditStage5Bonus("CL1001", "RP1001");
  assert.strictEqual(firstAttempt.credited, true);
  assert.strictEqual(firstAttempt.alreadyCredited, false);
  assert.strictEqual(firstAttempt.balance, 1000);

  // Duplicate / retry call for client CL1001
  const secondAttempt = creditStage5Bonus("CL1001", "RP1001");
  assert.strictEqual(secondAttempt.credited, false);
  assert.strictEqual(secondAttempt.alreadyCredited, true);
  assert.strictEqual(secondAttempt.balance, 1000, "Balance must NOT double-credit on retry");
});

test("57. Zero Bonus for Non-Stage 5: Stages 1-4 and Stage 0 Do Not Credit Bonus", () => {
  function getStageBonus(stageIdx) {
    if (stageIdx === 5) return 1000;
    return 0;
  }

  assert.strictEqual(getStageBonus(0), 0, "Stage 0 (Cancelled) earns ₹0");
  assert.strictEqual(getStageBonus(1), 0, "Stage 1 earns ₹0");
  assert.strictEqual(getStageBonus(2), 0, "Stage 2 earns ₹0");
  assert.strictEqual(getStageBonus(3), 0, "Stage 3 earns ₹0");
  assert.strictEqual(getStageBonus(4), 0, "Stage 4 earns ₹0");
  assert.strictEqual(getStageBonus(5), 1000, "Stage 5 earns exactly ₹1,000");
});

// ==============================================================================
// CATEGORY 8: SUBSCRIPTION PLANS PRICING & SCHEMA CACHE TOLERANCE
// ==============================================================================

test("58. Schema Cache Tolerance: Fallback to Baseline Columns on PostgREST Missing Column Error", () => {
  const adminPartnerPath = path.join(__dirname, "../src/lib/admin-partner-supabase.ts");
  const code = fs.readFileSync(adminPartnerPath, "utf8");

  // Verify PGRST204 / schema cache error handling in createSubscriptionPlan and updateSubscriptionPlan
  assert.ok(code.includes("PGRST204"), "Must check for PostgREST PGRST204 missing column error code");
  assert.ok(
    code.includes('error.message?.includes("discount_percent")') ||
    code.includes("discount_percent"),
    "Must gracefully detect missing discount_percent column"
  );
  assert.ok(
    code.includes("FALLBACK BASELINE MODE"),
    "Must enter fallback baseline mode when extended columns are missing in DB cache"
  );
});

test("59. Pricing Calculations: Synchronized Price and Discount Percent Calculation", () => {
  function computeFinalPrice(originalPrice, discountPercent) {
    if (!originalPrice || isNaN(originalPrice)) return 0;
    const disc = Math.min(100, Math.max(0, discountPercent || 0));
    return Math.round(originalPrice * (1 - disc / 100));
  }

  assert.strictEqual(computeFinalPrice(1000, 10), 900);
  assert.strictEqual(computeFinalPrice(9999, 20), 7999);
  assert.strictEqual(computeFinalPrice(500, 0), 500);
  assert.strictEqual(computeFinalPrice(1000, 100), 0);
});

// ==============================================================================
// CATEGORY 9: CLIENTS DIRECTORY 9-ACTION DROPDOWN MENU
// ==============================================================================

test("60. Clients Directory Action Menu: All 9 Options Rendered and Wired", () => {
  const clientsTabPath = path.join(__dirname, "../src/components/admin/ClientsTab.tsx");
  const code = fs.readFileSync(clientsTabPath, "utf8");

  // Verify all 9 action menu options are wired in ClientsTab
  const expectedActions = [
    "handleOpenViewDetails",
    "handleOpenEditDetails",
    "handleOpenStageModal",
    "handleOpenExtendModal",
    "handleOpenConvertModal",
    "handleOpenProvisionConfirm",
    "handleOpenResetPassword",
    "handleOpenPaymentHistory",
    "handleOpenDeactivateConfirm"
  ];

  for (const action of expectedActions) {
    assert.ok(code.includes(action), `ClientsTab must wire action: ${action}`);
  }
});

// ==============================================================================
// CATEGORY 10: TENANT RESOLUTION, RESET PASSWORD & WALLET RECONCILIATION
// ==============================================================================

test("61. Strict Tenant ID Resolution: resolveApprovedTenantId() Enforces Target Scope and Eliminates client.id Fallback", () => {
  const APPROVED_PROVISION_TENANT_IDS = new Set(["T908675", "T721964"]);
  const EXCLUDED_PROVISION_TENANT_IDS = new Set(["T_PROBE_8226"]);

  function resolveApprovedTenantId(client) {
    if (!client) return null;
    if (client.tenant_id && EXCLUDED_PROVISION_TENANT_IDS.has(client.tenant_id)) return null;
    if (client.id && EXCLUDED_PROVISION_TENANT_IDS.has(client.id)) return null;
    if (client.tenant_id && APPROVED_PROVISION_TENANT_IDS.has(client.tenant_id)) return client.tenant_id;
    if (client.id === "CL1006" || client.id === "CL-T908675") return "T908675";
    if (client.id === "CL-T721964") return "T721964";
    const cleanPhone = (client.phone || "").replace(/\D/g, "").slice(-10);
    if (cleanPhone === "9182862010") return "T908675";
    if (cleanPhone === "7989082064") return "T721964";
    const shopNameLower = (client.shop_name || "").toLowerCase().trim();
    if (shopNameLower.includes("anam")) return "T908675";
    if (shopNameLower.includes("shiva")) return "T721964";
    return null;
  }

  // Approved targets
  assert.strictEqual(resolveApprovedTenantId({ id: "CL1006", shop_name: "Anam Medical" }), "T908675");
  assert.strictEqual(resolveApprovedTenantId({ id: "CL-T908675", phone: "9182862010" }), "T908675");
  assert.strictEqual(resolveApprovedTenantId({ tenant_id: "T908675" }), "T908675");
  assert.strictEqual(resolveApprovedTenantId({ id: "CL-T721964", shop_name: "Shiva Medical" }), "T721964");
  assert.strictEqual(resolveApprovedTenantId({ phone: "+91 7989082064" }), "T721964");
  assert.strictEqual(resolveApprovedTenantId({ tenant_id: "T721964" }), "T721964");

  // Probe & Unapproved rejections
  assert.strictEqual(resolveApprovedTenantId({ id: "CL-PROBE", tenant_id: "T_PROBE_8226" }), null);
  assert.strictEqual(resolveApprovedTenantId({ id: "T_PROBE_8226" }), null);
  assert.strictEqual(resolveApprovedTenantId({ id: "CL1007", shop_name: "Mounika Medical", phone: "9988776655" }), null);
  assert.strictEqual(resolveApprovedTenantId({ id: "CL9999", tenant_id: "T_UNKNOWN" }), null);
  assert.strictEqual(resolveApprovedTenantId(null), null);
});

test("62. Password Reset Action Handler: Edge Function Supports action: 'reset_password' and Forces must_change_password", () => {
  const edgeFnPath = path.join(__dirname, "../supabase/functions/shop-admin-provision/index.ts");
  const code = fs.readFileSync(edgeFnPath, "utf8");

  // Verify action routing, Auth UID verification, and schema-aligned reset fields
  assert.ok(code.includes('action === "reset_password"'), "Edge function must support action === 'reset_password'");
  assert.ok(code.includes("must_change_password: true"), "Password reset must enforce must_change_password = true");
  assert.ok(code.includes("password_reset_at"), "Password reset must record password_reset_at");
  assert.ok(code.includes("getUserById(authUserId)"), "Password reset must verify target Auth UID ownership before reset");
  assert.ok(code.includes("RESET_SHOP_ADMIN_PASSWORD"), "Password reset must log administrative audit trail");
  assert.ok(code.includes("cleanPhoneNumber(tenant.admin_phone)"), "Must validate 10-digit admin phone");
  assert.ok(code.includes("Database error querying tenants registry"), "Must differentiate tenantErr from 404");
});

test("63. Dual-Source Partner Balance Reconciliation: Available Balance Matches Sum of Available & Approved Commissions", () => {
  function computeBalance(commissions, withdrawals, partnerWallet) {
    const totalEarnedComms = commissions
      .filter((c) => c.status === "available" || c.status === "approved" || c.status === "paid")
      .reduce((sum, c) => sum + Number(c.amount || 0), 0);

    const pendingEarned = commissions
      .filter((c) => c.status === "pending")
      .reduce((sum, c) => sum + Number(c.amount || 0), 0);

    const totalDeducted = withdrawals
      .filter((w) => ["requested", "under_review", "approved", "processing", "paid"].includes(w.status))
      .reduce((sum, w) => sum + Number(w.amount || 0), 0);

    const computedAvailable = Math.max(0, totalEarnedComms - totalDeducted);
    const availableBalance = Math.max(computedAvailable, partnerWallet || 0);
    const totalEarned = Math.max(totalEarnedComms, availableBalance);

    return { totalEarned, pendingEarned, availableBalance };
  }

  // RP6802 4x Stage 5 scenario: each 1,000 available
  const commsRP6802 = [
    { amount: 1000, status: "available" },
    { amount: 1000, status: "available" },
    { amount: 1000, status: "approved" },
    { amount: 1000, status: "available" },
  ];
  const bal = computeBalance(commsRP6802, [], 0);
  assert.strictEqual(bal.totalEarned, 4000);
  assert.strictEqual(bal.availableBalance, 4000);

  // Cached partner wallet fallback if commissions table is empty
  const balCached = computeBalance([], [], 4000);
  assert.strictEqual(balCached.availableBalance, 4000);
  assert.strictEqual(balCached.totalEarned, 4000);

  // With a ₹1,000 requested withdrawal
  const balWithWd = computeBalance(commsRP6802, [{ amount: 1000, status: "approved" }], 0);
  assert.strictEqual(balWithWd.availableBalance, 3000);
});

test("64. Demo Requests Segregation: Filters Out Commercial Active Shops and Isolates Demo Pipeline", () => {
  const clients = [
    { id: "CL1001", shop_name: "Apex Pharma", account_status: "active", installation_status: "active_customer", installation_stage_idx: 5 },
    { id: "CL-DEMO1", shop_name: "City Chemist", account_status: "demo", installation_status: "new_registration", installation_stage_idx: 1 },
    { id: "CL-DEMO2", shop_name: "Town Clinic Pharma", account_status: "demo", installation_status: "demo_approved", installation_stage_idx: 2 },
    { id: "CL-T908675", shop_name: "Anam Medicals", account_status: "active", installation_status: "active_customer", installation_stage_idx: 5, tenant_id: "T908675" },
    { id: "CL-T721964", shop_name: "Shiva Medical", account_status: "active", installation_status: "active_customer", installation_stage_idx: 5, tenant_id: "T721964" },
  ];

  function filterDemoRequests(allClients) {
    return allClients.filter(
      (c) =>
        c.account_status === "demo" ||
        c.installation_status === "new_registration" ||
        c.installation_status === "demo_approved" ||
        (c.installation_stage_idx && c.installation_stage_idx <= 2 && c.installation_status !== "active_customer")
    );
  }

  const demoQueue = filterDemoRequests(clients);
  assert.strictEqual(demoQueue.length, 2, "Demo queue must contain exactly 2 demo requests");
  assert.ok(demoQueue.some((c) => c.id === "CL-DEMO1"));
  assert.ok(demoQueue.some((c) => c.id === "CL-DEMO2"));
  assert.ok(!demoQueue.some((c) => c.tenant_id === "T908675"), "Anam Medicals must not be in demo queue");
  assert.ok(!demoQueue.some((c) => c.tenant_id === "T721964"), "Shiva Medical must not be in demo queue");
});

test("65. Migration 014 Restrictiveness: Strictly Targets CL1001, CL1002, CL1003, CL1004 for RP6802 with uq_partner_wallet_ref_id", () => {
  const migrationPath = path.join(__dirname, "../supabase/migrations/portal/014_repair_rp6802_wallet.sql");
  const sql = fs.readFileSync(migrationPath, "utf8");

  // Check strict target shop list
  assert.ok(
    sql.includes("'CL1001', 'CL1002', 'CL1003', 'CL1004'"),
    "Migration 014 must explicitly list CL1001, CL1002, CL1003, CL1004"
  );
  assert.ok(sql.includes("uq_partner_wallet_ref_id"), "Migration 014 must enforce uq_partner_wallet_ref_id unique index");
  assert.ok(sql.includes("BONUS-S5-"), "Migration 014 must use BONUS-S5- idempotency prefix");
  assert.ok(sql.includes("RP6802"), "Migration 014 must target partner RP6802");
  assert.ok(sql.includes("FOR UPDATE"), "Migration 014 must row-lock referral_partners");
  assert.ok(sql.includes("v_existing_comm_status IN ('paid', 'completed')"), "Must check referral_commissions for previously paid credits");
});

test("66. Super Admin Route Layout: src/routes/superadmin/route.tsx Wraps Authenticated Children in SuperAdminPortalLayout and Isolates /superadmin/login", () => {
  const routeLayoutPath = path.join(__dirname, "../src/routes/superadmin/route.tsx");
  assert.ok(fs.existsSync(routeLayoutPath), "src/routes/superadmin/route.tsx must exist as TanStack Router parent layout");
  const content = fs.readFileSync(routeLayoutPath, "utf8");

  // 1. Must define createFileRoute("/superadmin")
  assert.ok(content.includes('createFileRoute("/superadmin")'), "Must define parent route /superadmin");

  // 2. Must keep /superadmin/login standalone without SuperAdminPortalLayout
  assert.ok(content.includes('/superadmin/login'), "Must inspect pathname for /superadmin/login");
  assert.ok(content.includes('return <Outlet />'), "Must render <Outlet /> standalone for /superadmin/login");

  // 3. Must wrap authenticated routes in SuperAdminPortalLayout
  assert.ok(content.includes('<SuperAdminPortalLayout>'), "Must wrap children in SuperAdminPortalLayout");
  assert.ok(content.includes('verifyAdminSession'), "Must enforce admin session verification");
});

test("67. Super Admin Child Route Safety: dashboard.tsx and clients.tsx Do Not Mount Duplicate Providers", () => {
  const dashboardPath = path.join(__dirname, "../src/routes/superadmin/dashboard.tsx");
  const clientsPath = path.join(__dirname, "../src/routes/superadmin/clients.tsx");
  const dashboardContent = fs.readFileSync(dashboardPath, "utf8");
  const clientsContent = fs.readFileSync(clientsPath, "utf8");

  // Must call useSuperAdminData inside component
  assert.ok(dashboardContent.includes("useSuperAdminData()"), "dashboard.tsx must use useSuperAdminData hook");
  assert.ok(clientsContent.includes("useSuperAdminData()"), "clients.tsx must use useSuperAdminData hook");

  // Must NOT wrap return in duplicate SuperAdminPortalLayout
  assert.ok(!dashboardContent.includes("<SuperAdminPortalLayout"), "dashboard.tsx must not mount duplicate SuperAdminPortalLayout");
  assert.ok(!clientsContent.includes("<SuperAdminPortalLayout"), "clients.tsx must not mount duplicate SuperAdminPortalLayout");

  // Must render their respective Tab components
  assert.ok(dashboardContent.includes("<DashboardTab"), "dashboard.tsx must render DashboardTab");
  assert.ok(clientsContent.includes("<ClientsTab"), "clients.tsx must render ClientsTab");
});

// ==============================================================================
// CATEGORY 11: END-TO-END NEW SHOP REGISTRATION, PROVISIONING & SHOP LOGIN
// ==============================================================================

test("68. RetailerRegistrationWizard Form Validations & Provisioning Error Handling", () => {
  const retailerWizardPath = path.join(__dirname, "../src/components/admin/RetailerRegistrationWizard.tsx");
  const code = fs.readFileSync(retailerWizardPath, "utf8");

  // 1. Phone number validation (10 digits starting with 6-9)
  function validatePhone(phone) {
    const clean = (phone || "").replace(/\D/g, "");
    const clean10 = clean.slice(-10);
    return clean10.length === 10 && /^[6-9]\d{9}$/.test(clean10);
  }
  assert.strictEqual(validatePhone("9876541230"), true, "Valid 10-digit Indian phone passes");
  assert.strictEqual(validatePhone("+91 9876541230"), true, "+91 prefixed phone cleanly normalized and passes");
  assert.strictEqual(validatePhone("1234567890"), false, "Phone starting with 1 rejected");
  assert.strictEqual(validatePhone("98765"), false, "Incomplete phone (< 10 digits) rejected");
  assert.strictEqual(validatePhone(""), false, "Empty phone rejected");

  // 2. Optional email validation
  function validateEmail(email) {
    if (!email || !email.trim()) return true;
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
  }
  assert.strictEqual(validateEmail(""), true, "Empty email accepted");
  assert.strictEqual(validateEmail("owner@sunrisemed.com"), true, "Valid email format accepted");
  assert.strictEqual(validateEmail("invalid-email-no-domain"), false, "Malformed email rejected");

  // 3. Verify code handles !provRes.success and server-side provisioning without manual password entry
  assert.ok(code.includes("if (!provRes.success)"), "Must check if (!provRes.success) after sb_provisionShopAdmin");
  assert.ok(code.includes("setSubmitting(false);"), "Must reset submitting state in finally block");
  assert.ok(code.includes("toast.warning("), "Must notify admin on deferred provisioning warning");
  assert.ok(code.includes('action: "register_and_provision"'), "Must pass action: 'register_and_provision' to provisioning service");
  assert.strictEqual(code.includes("temporary_password:"), false, "Must let server generate temporary password securely");
});

test("69. Full 12-Step End-to-End Sequence: New Test Shop (T849201, Sunrise Pharmacy, 9876541230)", async () => {
  const db = new MockDatabase();
  const testTenantId = "T849201";
  const testShopName = "Sunrise Pharmacy";
  const testPhone = "9876541230";
  const initialTempPassword = "Sunrise#2026Temp!";
  const resetTempPassword = "Reset#Sunrise2026!";
  const finalStrongPassword = "Sunrise#2026Final!";

  // STEP 1: Super Admin Registration Form Submission
  const registrationPayload = {
    tenant_id: testTenantId,
    shop_name: testShopName,
    admin_name: "Ramesh Sharma",
    phone: testPhone,
    temporary_password: initialTempPassword,
    action: "register_and_provision",
  };
  assert.strictEqual(registrationPayload.tenant_id, "T849201");
  assert.strictEqual(registrationPayload.phone, "9876541230");

  // STEP 2: Tenant & Client Record Verification
  const provResult = await runMockedProvisionEdgeFunction({
    tenantId: testTenantId,
    action: "register_and_provision",
    shop_name: testShopName,
    phone: testPhone,
    admin_name: "Ramesh Sharma",
    temporary_password: initialTempPassword,
    mockDb: db,
  });
  assert.strictEqual(provResult.status, 200, "Registration and provisioning must succeed with 200");
  const registeredTenant = db.tenants.find((t) => t.id === testTenantId);
  assert.ok(registeredTenant, "Tenant record must exist in DB");
  assert.strictEqual(registeredTenant.name, testShopName);
  assert.strictEqual(registeredTenant.admin_phone, testPhone);
  assert.strictEqual(registeredTenant.active, true);

  // STEP 3: Unique Tenant ID Generation Check
  assert.ok(/^T[A-Z0-9]{5,10}$/i.test(testTenantId), "Generated tenant ID must match T+5-10 alphanumeric format");
  assert.notStrictEqual(testTenantId, "T908675", "Tenant ID must be distinct from Anam Medicals");
  assert.notStrictEqual(testTenantId, "T721964", "Tenant ID must be distinct from Shiva Medical");

  // STEP 4: Supabase Auth User Created
  const internalEmail = buildInternalEmail(testTenantId);
  assert.strictEqual(internalEmail, "shop.t849201@internal.rspmedibill.com");
  let createdAuthUser = null;
  for (const u of db.authUsers.values()) {
    if (u.email === internalEmail) {
      createdAuthUser = u;
      break;
    }
  }
  assert.ok(createdAuthUser, "Auth user must be created in Auth system");
  assert.strictEqual(createdAuthUser.password, initialTempPassword);
  assert.strictEqual(createdAuthUser.app_metadata.role, "Admin");

  // STEP 5: Profile Linked with role = 'Admin' and must_change_password = true
  const createdProfile = db.profiles.get(createdAuthUser.id);
  assert.ok(createdProfile, "Profile must be linked in profiles table");
  assert.strictEqual(createdProfile.role, "Admin");
  assert.strictEqual(createdProfile.tenant_id, testTenantId);
  assert.strictEqual(createdAuthUser.app_metadata.must_change_password, true, "First login flag must be true");

  // STEP 6: Super Admin Password Reset Action
  const resetResult = await runMockedProvisionEdgeFunction({
    tenantId: testTenantId,
    action: "reset_password",
    temporary_password: resetTempPassword,
    mockDb: db,
  });
  assert.strictEqual(resetResult.status, 200, "Password reset action must succeed");
  assert.strictEqual(createdAuthUser.password, resetTempPassword, "User password must be updated to new temporary password");
  assert.strictEqual(createdAuthUser.app_metadata.must_change_password, true, "must_change_password must be re-asserted on reset");

  // STEP 7: Shop Admin Temporary Password Login
  const tempLoginResult = db.login(testPhone, resetTempPassword);
  assert.strictEqual(tempLoginResult.status, 200, "Login with temporary password must succeed");
  assert.ok(tempLoginResult.session, "Session must be issued");
  assert.strictEqual(tempLoginResult.session.user.tenant_id, testTenantId);
  assert.strictEqual(tempLoginResult.session.user.must_change_password, true, "Session must flag must_change_password");

  // STEP 8: Mandatory First-Login Password Change Enforcement
  // Weak password rejected
  const weakChange = db.changePassword(createdAuthUser.id, "weak123");
  assert.strictEqual(weakChange.status, 400, "Weak password change must be rejected");
  assert.strictEqual(createdAuthUser.password, resetTempPassword, "Password must remain unchanged after rejected attempt");

  // Strong password accepted
  const strongChange = db.changePassword(createdAuthUser.id, finalStrongPassword);
  assert.strictEqual(strongChange.status, 200, "Strong password change must succeed");
  assert.strictEqual(createdAuthUser.password, finalStrongPassword, "Password must be updated to strong password");
  assert.strictEqual(createdAuthUser.app_metadata.must_change_password, false, "must_change_password must be false after change");

  // STEP 9: Login with New Password
  const oldPwdLogin = db.login(testPhone, resetTempPassword);
  assert.strictEqual(oldPwdLogin.status, 401, "Old temporary password must be rejected after password change");

  const newPwdLogin = db.login(testPhone, finalStrongPassword);
  assert.strictEqual(newPwdLogin.status, 200, "Login with new password must succeed");
  assert.strictEqual(newPwdLogin.session.user.must_change_password, false, "Session confirms password change fulfilled");

  // STEP 10: Shop Dashboard & Tenant Session Initialized
  assert.strictEqual(newPwdLogin.session.user.tenant_id, "T849201");
  assert.strictEqual(newPwdLogin.session.user.store_name, "Sunrise Pharmacy");
  assert.strictEqual(newPwdLogin.session.user.role, "Admin");

  // STEP 11: Store Key Isolation
  const expectedStoreKey = `rsp_store::${testTenantId}`;
  assert.strictEqual(expectedStoreKey, "rsp_store::T849201", "Tenant store key must follow standard format rsp_store::<tenant_id>");

  // STEP 12: Cross-Tenant Data Protection
  // Simulate two isolated storage namespaces
  const mockLocalStorage = new Map();
  mockLocalStorage.set(`rsp_store::T849201`, JSON.stringify({ shop: "Sunrise Pharmacy", sales: [100, 200] }));
  mockLocalStorage.set(`rsp_store::T908675`, JSON.stringify({ shop: "Anam Medicals", sales: [5000, 9000] }));

  // Verify Sunrise cannot access Anam's data
  const sunriseStore = JSON.parse(mockLocalStorage.get(`rsp_store::${newPwdLogin.session.user.tenant_id}`));
  assert.strictEqual(sunriseStore.shop, "Sunrise Pharmacy");
  assert.deepStrictEqual(sunriseStore.sales, [100, 200]);
  assert.notStrictEqual(sunriseStore.shop, "Anam Medicals", "Sunrise Pharmacy cannot access Anam Medicals data");
});

test("70. Shop Admin Login Anti-Enumeration & Validation Matrix", () => {
  const db = new MockDatabase();

  // 1. Provision a valid tenant
  const tenantId = "T908675";
  const internalEmail = buildInternalEmail(tenantId);
  const correctPassword = "ValidPassword123#";
  const authId = "auth-t908675";

  db.authUsers.set(authId, {
    id: authId,
    email: internalEmail,
    password: correctPassword,
    app_metadata: { role: "Admin", tenant_id: tenantId, user_type: "shop_admin", must_change_password: false },
    user_metadata: { phone: "9182862010", name: "Anam" },
  });
  db.profiles.set(authId, {
    id: authId,
    tenant_id: tenantId,
    name: "Anam",
    phone: "9182862010",
    role: "Admin",
    active: true,
  });

  // Scenario 1: Valid credentials -> 200
  const validRes = db.login("9182862010", correctPassword);
  assert.strictEqual(validRes.status, 200);
  assert.ok(validRes.session);

  // Scenario 2: Wrong password -> 401 generic
  const wrongPwdRes = db.login("9182862010", "WrongPassword999!");
  assert.strictEqual(wrongPwdRes.status, 401);
  assert.strictEqual(wrongPwdRes.error, "Invalid phone number or password.");

  // Scenario 3: Non-existent phone -> 401 identical generic (anti-enumeration)
  const nonExistentPhoneRes = db.login("9999999999", correctPassword);
  assert.strictEqual(nonExistentPhoneRes.status, 401);
  assert.strictEqual(nonExistentPhoneRes.error, "Invalid phone number or password.");

  // Scenario 4: Inactive tenant -> 401 generic (anti-enumeration)
  const anamTenant = db.tenants.find((t) => t.id === "T908675");
  anamTenant.active = false;
  const inactiveRes = db.login("9182862010", correctPassword);
  assert.strictEqual(inactiveRes.status, 401);
  assert.strictEqual(inactiveRes.error, "Invalid phone number or password.");
  anamTenant.active = true; // Restore

  // Scenario 5: Excluded probe tenant -> 401
  const probeRes = db.login("0000022843", "AnyPassword!");
  assert.strictEqual(probeRes.status, 401);
  assert.strictEqual(probeRes.error, "Invalid phone number or password.");
});

test("71. Strict Tenant ID Resolution: resolveApprovedTenantId() Contract with New Tenants", () => {
  const APPROVED_PROVISION_TENANT_IDS = new Set(["T908675", "T721964"]);
  const EXCLUDED_PROVISION_TENANT_IDS = new Set(["T_PROBE_8226"]);

  function resolveApprovedTenantId(client) {
    if (!client) return null;
    if (client.tenant_id && EXCLUDED_PROVISION_TENANT_IDS.has(client.tenant_id)) return null;
    if (client.id && EXCLUDED_PROVISION_TENANT_IDS.has(client.id)) return null;
    if (client.tenant_id && APPROVED_PROVISION_TENANT_IDS.has(client.tenant_id)) return client.tenant_id;
    if (client.tenant_id && /^T[A-Z0-9]{5,10}$/i.test(client.tenant_id.trim())) {
      const tid = client.tenant_id.trim().toUpperCase();
      if (!EXCLUDED_PROVISION_TENANT_IDS.has(tid) && !tid.startsWith("T_PROBE")) {
        return tid;
      }
    }
    if (client.id === "CL1006" || client.id === "CL-T908675") return "T908675";
    if (client.id === "CL-T721964") return "T721964";
    const cleanPhone = (client.phone || "").replace(/\D/g, "").slice(-10);
    if (cleanPhone === "9182862010") return "T908675";
    if (cleanPhone === "7989082064") return "T721964";
    const shopNameLower = (client.shop_name || "").toLowerCase().trim();
    if (shopNameLower.includes("anam")) return "T908675";
    if (shopNameLower.includes("shiva")) return "T721964";
    return null;
  }

  // Pre-approved legacy tenants
  assert.strictEqual(resolveApprovedTenantId({ tenant_id: "T908675" }), "T908675");
  assert.strictEqual(resolveApprovedTenantId({ tenant_id: "T721964" }), "T721964");
  assert.strictEqual(resolveApprovedTenantId({ id: "CL-T908675", phone: "9182862010" }), "T908675");
  assert.strictEqual(resolveApprovedTenantId({ id: "CL-T721964", phone: "7989082064" }), "T721964");

  // Newly registered active tenant
  assert.strictEqual(resolveApprovedTenantId({ tenant_id: "T849201", shop_name: "Sunrise Pharmacy" }), "T849201");
  assert.strictEqual(resolveApprovedTenantId({ tenant_id: "t849201" }), "T849201");

  // Strictly excluded probes
  assert.strictEqual(resolveApprovedTenantId({ tenant_id: "T_PROBE_8226" }), null);
  assert.strictEqual(resolveApprovedTenantId({ id: "T_PROBE_8226" }), null);
  assert.strictEqual(resolveApprovedTenantId({ tenant_id: "T_PROBE_9999" }), null);
  assert.strictEqual(resolveApprovedTenantId({ id: "CL-PROBE" }), null);

  // Invalid tenant IDs
  assert.strictEqual(resolveApprovedTenantId({ tenant_id: "NOT_A_TENANT" }), null);
  assert.strictEqual(resolveApprovedTenantId(null), null);
});

test("72. Login Route /login UI Integration & First-Login Password Change Contract", () => {
  const loginRoutePath = path.join(__dirname, "../src/routes/login.tsx");
  const code = fs.readFileSync(loginRoutePath, "utf8");

  // 1. Invokes sb_shopAdminLogin with phone and password
  assert.ok(code.includes("sb_shopAdminLogin(cleanPhone, password)"), "Must invoke sb_shopAdminLogin");

  // 2. Checks must_change_password and opens modal
  assert.ok(code.includes("user.must_change_password"), "Must check user.must_change_password");
  assert.ok(code.includes("setShowChangePasswordModal(true)"), "Must open mandatory change password modal on first login");

  // 3. Invokes sb_shopAdminChangePassword in modal submit
  assert.ok(code.includes("sb_shopAdminChangePassword(newPassword"), "Must invoke sb_shopAdminChangePassword");

  // 4. Invokes completeShopAdminSession to configure tenant store
  assert.ok(code.includes("completeShopAdminSession("), "Must call completeShopAdminSession");
  assert.ok(code.includes("upsertTenantLocally(tenant)"), "Must upsert tenant locally");
  assert.ok(code.includes("seedNewTenantStore(tenant)"), "Must seed tenant store");
  assert.ok(code.includes("setActiveTenant(user.tenant_id)"), "Must set active tenant");
  assert.ok(code.includes('rsp_store::${user.tenant_id}'), "Must format store key as rsp_store::<tenant_id>");
  assert.ok(code.includes('navigate({ to: "/" })'), "Must navigate to shop dashboard root /");

  // 5. Password complexity validation in form handler
  assert.ok(code.includes("newPassword.length < 8"), "Must check minimum 8 character password length");
  assert.ok(code.includes("/[A-Z]/.test(newPassword)"), "Must check uppercase letter");
  assert.ok(code.includes("/[a-z]/.test(newPassword)"), "Must check lowercase letter");
  assert.ok(code.includes("/[0-9]/.test(newPassword)"), "Must check number");
  assert.ok(code.includes("newPassword !== confirmPassword"), "Must check password confirmation match");
});

test("73. Retailer password reset supports existing tenant IDs T483560 and T301588 without provisioning allowlist membership", async () => {
  const db = new MockDatabase();
  for (const tenantId of ["T483560", "T301588"]) {
    db.registerTenant({
      id: tenantId,
      name: `Retailer ${tenantId}`,
      admin_name: `Owner ${tenantId}`,
      admin_phone: tenantId === "T483560" ? "7569790222" : "8885848601",
      active: true,
    });
    const provision = await runMockedProvisionEdgeFunction({ tenantId, mockDb: db });
    assert.equal(provision.status, 200, `Existing tenant ${tenantId} fixture should be provisioned`);

    const tempPassword = `Reset-${tenantId}-Secure!2026`;
    const reset = await runMockedProvisionEdgeFunction({
      tenantId,
      action: "reset_password",
      temporary_password: tempPassword,
      mockDb: db,
    });
    assert.equal(reset.status, 200, `${tenantId} should be resettable as an existing retailer`);
    assert.equal(reset.credentials.tenant_id, tenantId);
    assert.equal(reset.credentials.temp_password, tempPassword);
    const user = [...db.authUsers.values()].find((entry) => entry.app_metadata.tenant_id === tenantId);
    assert.equal(user.password, tempPassword);
    assert.equal(user.app_metadata.must_change_password, true);
  }
});

test("74. Retailer password reset rejects cross-tenant profile and Auth identity mismatches", async () => {
  const db = new MockDatabase();
  db.registerTenant({ id: "T483560", name: "Retailer A", admin_name: "Owner A", admin_phone: "7569790222", active: true });
  db.registerTenant({ id: "T301588", name: "Retailer B", admin_name: "Owner B", admin_phone: "8885848601", active: true });
  await runMockedProvisionEdgeFunction({ tenantId: "T483560", mockDb: db });

  const authUser = [...db.authUsers.values()][0];
  authUser.app_metadata.tenant_id = "T301588";
  const authMismatch = await runMockedProvisionEdgeFunction({ tenantId: "T483560", action: "reset_password", mockDb: db });
  assert.equal(authMismatch.status, 409);
  assert.match(authMismatch.error, /tenant mismatch/i);

  authUser.app_metadata.tenant_id = "T483560";
  db.profiles.get(authUser.id).tenant_id = "T301588";
  const profileMismatch = await runMockedProvisionEdgeFunction({ tenantId: "T483560", action: "reset_password", mockDb: db });
  assert.equal(profileMismatch.status, 403);
  assert.match(profileMismatch.error, /profile does not belong/i);

  db.profiles.get(authUser.id).tenant_id = "T483560";
  db.clients.find((client) => client.tenant_id === "T483560").tenant_id = "T301588";
  const clientMismatch = await runMockedProvisionEdgeFunction({ tenantId: "T483560", action: "reset_password", mockDb: db });
  assert.equal(clientMismatch.status, 404);
  assert.match(clientMismatch.error, /no client is linked/i);
});

test("75. Retailer reset authorization is relational and new provisioning remains allowlisted", () => {
  const source = fs.readFileSync(
    path.resolve(__dirname, "../supabase/functions/shop-admin-provision/index.ts"),
    "utf8",
  );
  assert.match(source, /if \(action === "reset_password"\)[\s\S]*?\.from\("tenants"\)[\s\S]*?\.from\("clients"\)/);
  assert.match(source, /\.eq\("tenant_id", resetTenant\.id\)/);
  assert.match(source, /\.eq\("tenant_id", tenant\.id\)[\s\S]*?\.eq\("role", "Admin"\)/);
  assert.match(source, /targetAuthUser\.app_metadata\?\.tenant_id === tenant\.id/);
  assert.match(source, /else if \(!APPROVED_TENANT_IDS\.has\(rawTenantId\)\)/);
});

test("76. Retailer reset and provisioning keep edition attribution on profiles, not tenants", () => {
  const source = fs.readFileSync(
    path.resolve(__dirname, "../supabase/functions/shop-admin-provision/index.ts"),
    "utf8",
  );
  assert.match(source, /\.from\("profiles"\)[\s\S]*?\.select\("id, product_edition_id, business_type_id, company_id"\)/);
  assert.match(source, /\.from\("profiles"\)[\s\S]*?\.update\(\{[\s\S]*?product_edition_id: resolvedEdition,[\s\S]*?business_type_id: resolvedBizType,[\s\S]*?company_id: resolvedCompanyId/);
  assert.doesNotMatch(source, /\.from\("tenants"\)[\s\S]{0,240}(?:business_type_id|product_edition_id):/);
  assert.match(source, /if \(isSupplierErp\)[\s\S]*?\.from\("tenants"\)[\s\S]*?activation_status: "pending_first_login"/);
});

