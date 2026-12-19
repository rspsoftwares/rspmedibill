import React, { useState, useEffect } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Building2, Store, Truck } from "lucide-react";
import {
  type ReferralPartner,
  type SubscriptionPlan,
  type WorkingLocation,
  type PartnerShopLead,
  type Client,
} from "@/lib/admin-partner-supabase";
import { BUSINESS_TYPES, type BusinessTypeId } from "@/lib/editions-plans";
import { SupplierRegistrationWizard } from "./SupplierRegistrationWizard";
import { RetailerRegistrationWizard } from "./RetailerRegistrationWizard";

interface AddClientModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  clients?: Client[];
  partners: ReferralPartner[];
  plans: SubscriptionPlan[];
  locations: WorkingLocation[];
  onSuccess: (newClient?: Client) => void;
  initialLead?: PartnerShopLead | null;
}

export function AddClientModal({
  open,
  onOpenChange,
  clients,
  partners,
  plans,
  locations,
  onSuccess,
  initialLead,
}: AddClientModalProps) {
  const [businessTypeId, setBusinessTypeId] = useState<BusinessTypeId>("retailer");

  useEffect(() => {
    if (open && initialLead) {
      setBusinessTypeId("retailer");
    }
  }, [open, initialLead]);

  const isSupplierMode = businessTypeId === "supplier_distributor";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-[calc(100vw-1.5rem)] sm:max-w-3xl max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="text-base font-bold text-slate-900 flex items-center gap-2">
            <Building2 className="h-5 w-5 text-[#00A86B]" />
            {isSupplierMode
              ? "Supplier / Distributor ERP Onboarding Wizard"
              : "Retailer Pharmacy Onboarding Wizard"}
          </DialogTitle>
          <DialogDescription className="text-xs text-slate-500">
            Select Business Edition below. Both Retailer &amp; Supplier onboarding wizards maintain
            independent drafts and use secure first-login setup without manual admin passwords.
          </DialogDescription>
        </DialogHeader>

        {/* Registration Mode Selection Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pb-1">
          {BUSINESS_TYPES.map((bt) => {
            const active = businessTypeId === bt.id;
            const isSup = bt.id === "supplier_distributor";
            const Icon = isSup ? Truck : Store;
            return (
              <button
                key={bt.id}
                type="button"
                onClick={() => setBusinessTypeId(bt.id)}
                className={`text-left p-2.5 rounded-xl border-2 transition-all cursor-pointer ${
                  active
                    ? isSup
                      ? "border-[#003B6F] bg-blue-50/70 shadow-xs"
                      : "border-[#00A86B] bg-emerald-50/70 shadow-xs"
                    : "border-slate-200 bg-white hover:border-slate-300"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-slate-900 flex items-center gap-1.5 text-xs">
                    <Icon
                      className={`h-4 w-4 ${
                        active ? (isSup ? "text-[#003B6F]" : "text-[#00A86B]") : "text-slate-500"
                      }`}
                    />
                    {isSup ? "Supplier / Distributor – RSP MediBill ERP" : "Retailer – RSP MediBill"}
                  </span>
                  {active && (
                    <Badge
                      className={`text-[9px] text-white ${
                        isSup ? "bg-[#003B6F]" : "bg-[#00A86B]"
                      }`}
                    >
                      Active
                    </Badge>
                  )}
                </div>
                <p className="text-[10px] text-slate-500 mt-1 truncate">{bt.description}</p>
              </button>
            );
          })}
        </div>

        {isSupplierMode ? (
          <SupplierRegistrationWizard
            existingClients={clients}
            partners={partners}
            plans={plans}
            locations={locations}
            onSwitchBusinessType={(bt) => setBusinessTypeId(bt)}
            onSuccess={(created) => onSuccess(created)}
            onCancel={() => onOpenChange(false)}
          />
        ) : (
          <RetailerRegistrationWizard
            existingClients={clients}
            partners={partners}
            plans={plans}
            locations={locations}
            initialLead={initialLead}
            onSwitchBusinessType={(bt) => setBusinessTypeId(bt)}
            onSuccess={(created) => onSuccess(created)}
            onCancel={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
