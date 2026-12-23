/** Demo and active Supplier accounts may be provisioned; inactive accounts may not. */
export function isSupplierTenantProvisioningEligible(accountStatus: unknown): boolean {
  return accountStatus === "active" || accountStatus === "demo";
}

export function isSupplierLoginEligible(
  accountStatus: unknown,
  demoExpiryDate: unknown,
  now = Date.now(),
): boolean {
  if (accountStatus === "active") return true;
  if (accountStatus !== "demo" || typeof demoExpiryDate !== "string") return false;
  const expiry = /^\d{4}-\d{2}-\d{2}$/.test(demoExpiryDate)
    ? Date.parse(`${demoExpiryDate}T23:59:59.999Z`)
    : Date.parse(demoExpiryDate);
  return Number.isFinite(expiry) && expiry > now;
}
