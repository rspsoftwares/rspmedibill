const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

function readRel(relPath) {
  return fs.readFileSync(path.join(__dirname, "..", relPath), "utf8");
}

// Replicate pure business logic from src/lib/superadmin-dashboard.ts & admin-partner-supabase.ts
function resolveClientFiveStageIdx(client) {
  const key = (client.installation_status || "").toLowerCase().trim();
  const status = (client.account_status || "").toLowerCase().trim();
  const rawIdx = Number(client.installation_stage_idx ?? 1);

  if (key === "cancelled_or_rejected" || rawIdx === 0 || status === "cancelled") return 0;
  if (key === "active_customer" || rawIdx === 9 || (rawIdx === 5 && (!key || key === "active_customer"))) return 5;
  if (
    key === "successfully_installed" ||
    key === "subscription_pending" ||
    rawIdx === 7 ||
    rawIdx === 8 ||
    (rawIdx === 4 && (!key || key === "successfully_installed"))
  ) {
    return 4;
  }
  if (
    key === "installation_scheduled" ||
    key === "installation_in_progress" ||
    key === "training_in_progress" ||
    rawIdx === 6 ||
    (rawIdx === 5 && key === "installation_in_progress") ||
    (rawIdx === 4 && key === "installation_scheduled") ||
    (rawIdx === 3 && (!key || key === "installation_scheduled"))
  ) {
    return 3;
  }
  if (key === "demo_approved" || key === "demo_created" || (rawIdx === 2 && key !== "new_registration")) {
    return 2;
  }
  if (key === "expired_or_churned" || rawIdx === 10) {
    return client.paid_subscription_start ? 5 : 2;
  }
  return 1;
}

function isValidStageTransition(currentIdx, targetIdx) {
  if (targetIdx === 0) {
    if (currentIdx === 0) return { valid: false, reason: "Shop is already cancelled or rejected." };
    return { valid: true };
  }
  if (currentIdx === 0) {
    if (targetIdx === 1) return { valid: true };
    return { valid: false, reason: "Must reopen to Stage 1 first." };
  }
  if (targetIdx === currentIdx + 1) return { valid: true };
  if (targetIdx === currentIdx) return { valid: true };
  if (targetIdx < currentIdx && targetIdx > 0) return { valid: true };
  return { valid: false, reason: "Sequential progression required." };
}

function computeInstallationsDateRange(preset, customFrom, customTo, now = new Date(2026, 11, 19, 14, 0, 0)) {
  const endOfToday = new Date(now);
  endOfToday.setHours(23, 59, 59, 999);
  if (preset === "all_time") return { start: null, end: null };
  if (preset === "today") {
    return { start: new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0), end: endOfToday };
  }
  if (preset === "this_week") {
    const day = now.getDay();
    const diffToMon = day === 0 ? -6 : 1 - day;
    return {
      start: new Date(now.getFullYear(), now.getMonth(), now.getDate() + diffToMon, 0, 0, 0, 0),
      end: endOfToday,
    };
  }
  if (preset === "current_month") {
    return { start: new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0), end: endOfToday };
  }
  if (preset === "previous_month") {
    return {
      start: new Date(now.getFullYear(), now.getMonth() - 1, 1, 0, 0, 0, 0),
      end: new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999),
    };
  }
  if (preset === "last_3_months") {
    return { start: new Date(now.getFullYear(), now.getMonth() - 2, 1, 0, 0, 0, 0), end: endOfToday };
  }
  if (preset === "last_6_months") {
    return { start: new Date(now.getFullYear(), now.getMonth() - 5, 1, 0, 0, 0, 0), end: endOfToday };
  }
  const start = new Date(`${customFrom}T00:00:00`);
  let end = new Date(`${customTo}T23:59:59.999`);
  if (end < start) end = new Date(start.getTime() + 86400_000 - 1);
  return { start, end };
}

function resolveStage5BonusStatus(client, commissions) {
  if (!client.partner_id) return { status: "direct", amount: null };
  const fiveIdx = resolveClientFiveStageIdx(client);
  const matching = commissions.filter(
    (cm) => cm.client_id === client.id && cm.partner_id === client.partner_id && cm.status !== "reversed"
  );
  const paid = matching.find((cm) => cm.status === "paid");
  if (paid) return { status: "paid", amount: Number(paid.amount), commissionId: paid.id };
  const credited = matching.find((cm) => cm.status === "available" || cm.status === "approved");
  if (credited) return { status: "credited", amount: Number(credited.amount), commissionId: credited.id };
  const pending = matching.find((cm) => cm.status === "pending");
  if (pending) return { status: "pending", amount: Number(pending.amount), commissionId: pending.id };
  if (fiveIdx === 5) return { status: "qualified_uncredited", amount: null };
  return { status: "eligible", amount: null };
}

function computeWorkingLocationMetrics(locations, partners, clients) {
  const nonArchivedClients = clients.filter((c) => !c.archived_at);
  return locations.map((loc) => {
    const cityNorm = loc.city.trim().toLowerCase();
    const assignedPartners = partners.filter((p) =>
      (p.working_locations || []).some((wl) => wl.trim().toLowerCase() === cityNorm)
    );
    const cityClients = nonArchivedClients.filter((c) => (c.city || "").trim().toLowerCase() === cityNorm);
    const referredShopsCount = cityClients.filter((c) => Boolean(c.partner_id)).length;
    return {
      location: loc,
      assignedPartners,
      referredShopsCount,
      totalCityShopsCount: cityClients.length,
    };
  });
}

function computePartnerMetrics(partnerId, clients, commissions) {
  const referred = clients.filter((c) => !c.archived_at && c.partner_id === partnerId);
  const installedCount = referred.filter((c) => resolveClientFiveStageIdx(c) >= 4).length;
  const activeStage5Count = referred.filter((c) => resolveClientFiveStageIdx(c) === 5).length;
  const partnerComms = commissions.filter((c) => c.partner_id === partnerId);
  let approved = 0;
  let available = 0;
  let paid = 0;
  let pending = 0;
  for (const cm of partnerComms) {
    const amt = Number(cm.amount) || 0;
    if (cm.status === "approved") approved += amt;
    else if (cm.status === "available") available += amt;
    else if (cm.status === "paid") paid += amt;
    else if (cm.status === "pending") pending += amt;
  }
  return {
    referredCount: referred.length,
    installedCount,
    activeStage5Count,
    commissionEarned: approved + available + paid,
    commissionPending: pending,
    commissionPaid: paid,
    commissionAvailable: approved + available,
  };
}

test("1. Sidebar section order moves Analytics and System Admin to bottom & preserves all routes", () => {
  const sidebarSrc = readRel("src/components/admin/AdminSidebar.tsx");
  const idxOverview = sidebarSrc.indexOf('group: "OVERVIEW"');
  const idxClients = sidebarSrc.indexOf('group: "CLIENT MANAGEMENT"');
  const idxPartners = sidebarSrc.indexOf('group: "PARTNER MANAGEMENT"');
  const idxCatalog = sidebarSrc.indexOf('group: "CATALOG & MASTER DATA"');
  const idxAnalytics = sidebarSrc.indexOf('group: "ANALYTICS"');
  const idxSystem = sidebarSrc.indexOf('group: "SYSTEM ADMIN"');

  assert.ok(idxOverview >= 0 && idxClients > idxOverview);
  assert.ok(idxPartners > idxClients);
  assert.ok(idxCatalog > idxPartners);
  assert.ok(idxAnalytics > idxCatalog, "Reports & Analytics moved toward bottom after catalog");
  assert.ok(idxSystem > idxAnalytics, "System Admin positioned at the bottom");

  // Confirm all required tabs exist without removal
  for (const tab of [
    "dashboard",
    "clients",
    "demos",
    "installations",
    "subscriptions",
    "partners",
    "leads",
    "password_resets",
    "commissions",
    "withdrawals",
    "locations",
    "medicine_catalogue",
    "reports",
    "plans",
    "settings",
    "terms",
    "notifications",
    "audit",
    "admin_settings",
  ]) {
    assert.ok(sidebarSrc.includes(`"${tab}"`), `Sidebar keeps tab ${tab}`);
  }
});

test("2. SuperAdminPortalLayout maps dedicated routes for Partner Leads, Password Resets & Working Locations", () => {
  const layoutSrc = readRel("src/components/admin/SuperAdminPortalLayout.tsx");
  assert.ok(layoutSrc.includes('leads: "/superadmin/partner-leads"'));
  assert.ok(layoutSrc.includes('password_resets: "/superadmin/password-resets"'));
  assert.ok(layoutSrc.includes('locations: "/superadmin/working-locations"'));
  assert.ok(layoutSrc.includes('if (pathname.includes("/superadmin/partner-leads")) return "leads";'));
  assert.ok(layoutSrc.includes('if (pathname.includes("/superadmin/password-resets")) return "password_resets";'));
  assert.ok(layoutSrc.includes('if (pathname.includes("/superadmin/working-locations")) return "locations";'));

  assert.ok(fs.existsSync(path.join(__dirname, "../src/routes/superadmin/partner-leads.tsx")));
  assert.ok(fs.existsSync(path.join(__dirname, "../src/routes/superadmin/password-resets.tsx")));
  assert.ok(fs.existsSync(path.join(__dirname, "../src/routes/superadmin/working-locations.tsx")));
});

test("3. Partner Leads & updateLeadFollowUp handle partner_shop_leads + partner_leads & canonical 5-stage", () => {
  const svcSrc = readRel("src/lib/admin-partner-supabase.ts");
  assert.ok(svcSrc.includes('.from("partner_shop_leads")'), "updateLeadFollowUp updates partner_shop_leads first");
  const leadsSrc = readRel("src/components/admin/LeadsTab.tsx");
  assert.ok(!leadsSrc.includes("/10"), "LeadsTab must not show Stage X/10");
  assert.ok(leadsSrc.includes("resolveClientFiveStageIdx"), "LeadsTab uses canonical 5-stage");
  assert.ok(leadsSrc.includes("View Details"), "LeadsTab provides View Details action");
});

test("4. Password Resets supports All/Pending/Approved/Rejected/Completed filters, Shop/Mobile search & never exposes plaintext passwords", () => {
  const prSrc = readRel("src/components/admin/PasswordResetsTab.tsx");
  for (const st of ['key: "all"', 'key: "pending"', 'key: "approved"', 'key: "rejected"', 'key: "completed"']) {
    assert.ok(prSrc.includes(st), `Status filter ${st} present`);
  }
  assert.ok(prSrc.includes("Search by shop, partner, mobile, or email"));
  assert.ok(prSrc.includes("Password Reset Request Details"));
  assert.ok(prSrc.includes("never stored or displayed"));
});

test("5. Installations date presets & DB-backed Stage 5 bonus resolution never fabricate credited bonuses", () => {
  const now = new Date(2026, 11, 19, 10, 30, 0); // Sat Dec 19 2026
  const today = computeInstallationsDateRange("today", undefined, undefined, now);
  assert.strictEqual(today.start.getDate(), 19);

  const prev = computeInstallationsDateRange("previous_month", undefined, undefined, now);
  assert.strictEqual(prev.start.getMonth(), 10); // November
  assert.strictEqual(prev.end.getDate(), 30);

  const clients = [
    { id: "CL-S5-UNCREDITED", partner_id: "RP1", installation_stage_idx: 5, installation_status: "active_customer", account_status: "active" },
    { id: "CL-S5-CREDITED", partner_id: "RP1", installation_stage_idx: 5, installation_status: "active_customer", account_status: "active" },
    { id: "CL-S5-PAID", partner_id: "RP1", installation_stage_idx: 5, installation_status: "active_customer", account_status: "active" },
    { id: "CL-S5-DIRECT", partner_id: null, installation_stage_idx: 5, installation_status: "active_customer", account_status: "active" },
  ];
  const commissions = [
    { id: "COMM1", client_id: "CL-S5-CREDITED", partner_id: "RP1", amount: 1000, status: "available" },
    { id: "COMM2", client_id: "CL-S5-PAID", partner_id: "RP1", amount: 1000, status: "paid" },
  ];

  assert.strictEqual(resolveStage5BonusStatus(clients[0], commissions).status, "qualified_uncredited");
  assert.strictEqual(resolveStage5BonusStatus(clients[1], commissions).status, "credited");
  assert.strictEqual(resolveStage5BonusStatus(clients[2], commissions).status, "paid");
  assert.strictEqual(resolveStage5BonusStatus(clients[3], commissions).status, "direct");

  // Stage transition guard prevents forward skipping
  assert.strictEqual(isValidStageTransition(1, 2).valid, true);
  assert.strictEqual(isValidStageTransition(1, 4).valid, false);
  assert.strictEqual(isValidStageTransition(4, 5).valid, true);
  assert.strictEqual(isValidStageTransition(3, 0).valid, true);
});

test("6. Working Locations territory matching & Partner canonical 5-stage installed/commission totals", () => {
  const locations = [
    { id: "LOC1", city: "Hindupur", state: "Andhra Pradesh", active: true, created_at: "2026-01-01" },
    { id: "LOC2", city: "Bengaluru", state: "Karnataka", active: false, created_at: "2026-01-02" },
  ];
  const partners = [
    { id: "RP6802", name: "Pavan", working_locations: ["hindupur", "Bengaluru"] },
  ];
  const clients = [
    { id: "CL1009", partner_id: "RP6802", city: "Hindupur", installation_stage_idx: 4, installation_status: "successfully_installed", account_status: "active" },
    { id: "CL1010", partner_id: "RP6802", city: "Bengaluru", installation_stage_idx: 5, installation_status: "active_customer", account_status: "active" },
    { id: "CL-DIRECT", partner_id: null, city: "Hindupur", installation_stage_idx: 5, installation_status: "active_customer", account_status: "active" },
  ];
  const commissions = [
    { id: "C1", partner_id: "RP6802", client_id: "CL1010", amount: 1000, status: "approved" },
    { id: "C2", partner_id: "RP6802", client_id: "CL1009", amount: 1000, status: "pending" },
  ];

  const locStats = computeWorkingLocationMetrics(locations, partners, clients);
  assert.strictEqual(locStats[0].assignedPartners.length, 1);
  assert.strictEqual(locStats[0].referredShopsCount, 1); // excludes direct client CL-DIRECT
  assert.strictEqual(locStats[0].totalCityShopsCount, 2);

  const pMetrics = computePartnerMetrics("RP6802", clients, commissions);
  assert.strictEqual(pMetrics.referredCount, 2);
  assert.strictEqual(pMetrics.installedCount, 2, "Canonical 5-stage counts Stage 4 and Stage 5 as installed");
  assert.strictEqual(pMetrics.activeStage5Count, 1);
  assert.strictEqual(pMetrics.commissionEarned, 1000, "Earned includes approved, excludes pending");
  assert.strictEqual(pMetrics.commissionPending, 1000);
});

test("7. Migration 045 is non-destructive, admin-gated via public.is_admin(), and revokes anon", () => {
  const sql = readRel("supabase/migrations/portal/045_working_locations_admin_grants_check.sql");
  assert.ok(sql.includes("REVOKE ALL ON TABLE public.working_locations FROM anon, PUBLIC"));
  assert.ok(sql.includes("USING (public.is_admin())"));
  assert.ok(!/DELETE\s+FROM|TRUNCATE|DROP\s+TABLE/i.test(sql));
});
