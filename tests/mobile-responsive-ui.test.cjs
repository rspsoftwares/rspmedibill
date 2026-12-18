const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const read = (rel) => fs.readFileSync(path.join(process.cwd(), rel), "utf8");

test("Mobile navigation provides bottom bar (Dashboard, Billing/POS, Sales, Inventory, More) and keeps main padded above bottom nav", () => {
  const bottomNav = read("src/components/app/MobileBottomNav.tsx");
  const layout = read("src/routes/_app.tsx");

  assert.match(bottomNav, /lg:hidden fixed bottom-0 inset-x-0/);
  assert.match(bottomNav, /Dashboard/);
  assert.match(bottomNav, /Billing \/ POS/);
  assert.match(bottomNav, /Sales/);
  assert.match(bottomNav, /Inventory/);
  assert.match(bottomNav, /More navigation options/);
  assert.match(bottomNav, /bg-\[#00A86B\]/);
  assert.match(bottomNav, /NAV_GROUPS\.map/);
  assert.match(bottomNav, /setMoreOpen\(false\)/);

  assert.match(layout, /<MobileBottomNav \/>/);
  assert.match(layout, /pb-20 lg:pb-0/);
});

test("Mobile header matches navy bar, context sub-strip, and controlled hamburger drawer with close & navigation close", () => {
  const header = read("src/components/app/AppHeader.tsx");
  const titleBar = read("src/components/app/AppTitleBar.tsx");

  assert.match(header, /bg-\[#0B2C52\] lg:bg-white/);
  assert.match(header, /open=\{mobileNavOpen\} onOpenChange=\{setMobileNavOpen\}/);
  assert.match(header, /<SidebarNav onNavigate=\{\(\) => setMobileNavOpen\(false\)\} \/>/);
  assert.match(header, /aria-label="Close navigation menu"/);
  assert.match(header, /getRouteMeta\(pathname/);
  assert.match(header, /w-\[calc\(100vw-1rem\)\] sm:w-80/);

  // Desktop Electron & Live Order title bar preserved
  assert.match(titleBar, /handleOpenLiveOrder/);
  assert.match(titleBar, /isElectron \? "flex" : "hidden lg:flex"/);
});

test("Global CSS prevents horizontal overflow and dialogs stay constrained inside small viewports", () => {
  const css = read("src/styles.css");
  const dialog = read("src/components/ui/dialog.tsx");
  const fab = read("src/components/app/ChatHelpFab.tsx");

  assert.match(css, /overflow-x:\s*clip/);
  assert.match(css, /max-width:\s*100%/);
  assert.match(css, /touch-action:\s*manipulation/);

  assert.match(dialog, /w-\[calc\(100vw-1rem\)\]/);
  assert.match(dialog, /max-h-\[92dvh\] overflow-y-auto/);
  assert.match(dialog, /flex-col-reverse gap-2/);

  assert.match(fab, /bottom-20 right-3 lg:bottom-6/);
});

test("Reusable ExpandableMobileCard and ResponsiveFilterBar provide View More expandability and filter toggle", () => {
  const comp = read("src/components/app/ResponsiveUI.tsx");

  assert.match(comp, /export function ExpandableMobileCard/);
  assert.match(comp, /viewMoreLabel = "View More"/);
  assert.match(comp, /aria-expanded=\{expanded\}/);
  assert.match(comp, /grid-rows-\[1fr\].*grid-rows-\[0fr\]/);
  assert.match(comp, /export function ResponsiveFilterBar/);
  assert.match(comp, /md:hidden/);
});

test("Core operational routes provide responsive mobile cards while preserving desktop tables", () => {
  const routes = [
    "src/routes/_app/index.tsx",
    "src/routes/_app/dashboard.tsx",
    "src/routes/_app/sales.tsx",
    "src/routes/_app/inventory.tsx",
    "src/routes/_app/medicines.tsx",
    "src/routes/_app/purchase.tsx",
    "src/routes/_app/customers.tsx",
    "src/routes/_app/suppliers.tsx",
    "src/routes/_app/payments.tsx",
    "src/routes/_app/audit.tsx",
    "src/routes/_app/sales-returns.tsx",
    "src/routes/_app/purchase-returns.tsx",
  ];

  for (const rel of routes) {
    const src = read(rel);
    assert.match(src, /md:hidden/, `${rel} should render a dedicated mobile view (< md)`);
    assert.match(src, /hidden md:block/, `${rel} should keep its desktop table view (md+)`);
  }

  // Verify Billing POS search dropdown stacks vertically on small screens
  const pos = read("src/routes/_app/index.tsx");
  assert.match(pos, /flex-col md:flex-row md:items-center/);
  assert.match(pos, /min-\[380px\]:grid-cols-2/);
});
