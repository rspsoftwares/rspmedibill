import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowLeft, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { InvoicePrintingSettings } from "@/components/settings/InvoicePrintingSettings";

export const Route = createFileRoute("/_app/printing-settings")({
  component: PrintingSettingsPage,
});

function PrintingSettingsPage() {
  return (
    <div className="p-3 sm:p-4 lg:p-6 max-w-7xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-xs text-muted-foreground mb-1">
            <Link to="/settings" className="hover:underline">Settings</Link>
            <span>/</span>
            <span className="text-foreground font-medium">Printing Settings</span>
          </div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <Printer className="h-6 w-6 text-primary" /> Printing Settings
          </h1>
          <p className="text-sm text-muted-foreground">
            Choose and customize your shop&apos;s default invoice template, Medical Dual Panel (A4 Landscape), QR codes, and printer layout.
          </p>
        </div>
        <Link to="/settings">
          <Button variant="outline" size="sm" className="gap-1.5">
            <ArrowLeft className="h-4 w-4" /> Back to Settings
          </Button>
        </Link>
      </div>

      <InvoicePrintingSettings />
    </div>
  );
}
