import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState, useCallback } from "react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription,
} from "@/components/ui/dialog";
import { Plus, Search, Trash2, FileSpreadsheet, Users, Phone, RefreshCw, AlertCircle, Loader2 } from "lucide-react";
import { actions, useStore } from "@/lib/store";
import { useTenant } from "@/lib/tenant";
import { getUser } from "@/lib/auth";
import { BulkImportDialog } from "@/components/app/BulkImportDialog";
import { ExpandableMobileCard } from "@/components/app/ResponsiveUI";
import { toast } from "sonner";

export const Route = createFileRoute("/_app/customers")({
  head: () => ({ meta: [{ title: "Customers · RSP Medical Billing" }] }),
  component: CustomersPage,
});

function CustomersPage() {
  const tenant = useTenant();
  const me = getUser();
  const customers = useStore((s) => s.customers);
  const sales = useStore((s) => s.sales);

  const activeTenantId = (tenant?.id && tenant.id !== "T001" ? tenant.id : null) || (me?.tenantId && me.tenantId !== "T001" ? me.tenantId : null) || "";

  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [form, setForm] = useState({ name: "", phone: "", doctor: "", address: "" });
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);

  const loadData = useCallback(async (isManualRefresh = false) => {
    if (!activeTenantId) {
      setLoading(false);
      setFetchError("Shop authentication session required. Please log in to view customers.");
      return;
    }
    if (isManualRefresh) setRefreshing(true);
    else setLoading(true);
    setFetchError(null);

    try {
      const [custRes] = await Promise.all([
        actions.syncCustomers(activeTenantId),
        actions.syncSales(activeTenantId),
      ]);
      if (custRes?.error) {
        setFetchError(custRes.error);
      }
    } catch (err: any) {
      setFetchError(err?.message || "Failed to load customers from database.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [activeTenantId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const enriched = useMemo(() => {
    return customers.map((c) => {
      const bills = sales.filter((s) => s.customerId === c.id && s.status !== "cancelled");
      const spent = bills.reduce((sum, s) => sum + s.grand, 0);
      return { ...c, visits: bills.length, spent };
    });
  }, [customers, sales]);

  const filtered = useMemo(() => {
    const q = query.toLowerCase().trim();
    if (!q) return enriched;
    return enriched.filter((c) =>
      [c.name, c.phone, c.doctor ?? ""].some((v) => v.toLowerCase().includes(q)),
    );
  }, [enriched, query]);

  const save = async () => {
    if (!form.name || !form.phone) return toast.error("Name & phone required");
    const res = await actions.addCustomer(form);
    if (res?.error) {
      toast.error(`Database save error: ${res.error}`);
    } else {
      toast.success("Customer added successfully");
      setForm({ name: "", phone: "", doctor: "", address: "" });
      setOpen(false);
    }
  };

  return (
    <div className="p-3 sm:p-4 lg:p-6 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-semibold tracking-tight flex items-center gap-2">
            <Users className="h-5 w-5 sm:h-6 sm:w-6 text-primary" /> Customers
          </h1>
          <p className="text-xs sm:text-sm text-muted-foreground">
            {customers.length} customers · new numbers on the bill screen are auto-saved here
          </p>
        </div>
        <div className="grid grid-cols-2 sm:flex gap-2 items-center">
          <Button
            variant="outline"
            size="sm"
            onClick={() => loadData(true)}
            disabled={loading || refreshing}
            className="h-9 gap-1.5 text-xs"
            title="Refresh customers from database"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? "animate-spin text-primary" : ""}`} />
            Refresh
          </Button>
          <Button variant="outline" size="sm" onClick={() => setBulkOpen(true)} className="h-9 text-xs">
            <FileSpreadsheet className="h-3.5 w-3.5 mr-1.5" /> Bulk Import
          </Button>
          <Button size="sm" onClick={() => setOpen(true)} className="h-9 text-xs col-span-2 sm:col-span-1">
            <Plus className="h-3.5 w-3.5 mr-1.5" /> Add Customer
          </Button>
        </div>
      </div>

      {fetchError && (
        <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-rose-800 text-xs flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 text-rose-600 shrink-0" />
            <span><strong>Database Error:</strong> {fetchError}</span>
          </div>
          <Button size="sm" variant="outline" onClick={() => loadData(true)} className="h-7 text-xs border-rose-300">
            Retry
          </Button>
        </div>
      )}

      <Card className="p-3 sm:p-4 space-y-3">
        <div className="relative max-w-md">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            className="pl-9 h-9"
            placeholder="Search by name or phone…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>

        {/* Mobile Expandable Card View (< md) */}
        <div className="md:hidden space-y-2.5">
          {loading && (
            <div className="py-8 text-center text-xs text-muted-foreground flex items-center justify-center gap-2">
              <Loader2 className="h-4 w-4 animate-spin text-primary" /> Loading customers...
            </div>
          )}
          {!loading && filtered.map((c) => (
            <ExpandableMobileCard
              key={c.id}
              title={c.name}
              subtitle={c.phone || "No phone"}
              primaryMetric={`₹${c.spent.toLocaleString("en-IN")}`}
              secondaryMetric={c.balance ? `Due: ₹${c.balance}` : "No due"}
              meta={[
                { label: "Visits", value: String(c.visits) },
                { label: "Doctor", value: c.doctor ?? "—" },
              ]}
              actions={
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 px-2.5 text-[11px] gap-1 text-destructive border-rose-200"
                  onClick={async () => {
                    if (!confirm(`Delete customer ${c.name}?`)) return;
                    const res = await actions.deleteCustomer(c.id);
                    if (res?.error) toast.error(`Database delete error: ${res.error}`);
                    else toast.success("Customer deleted");
                  }}
                >
                  <Trash2 className="h-3 w-3" /> Delete
                </Button>
              }
            />
          ))}
          {!loading && filtered.length === 0 && (
            <div className="rounded-lg border border-dashed py-8 text-center text-xs text-muted-foreground">
              No customers found.
            </div>
          )}
        </div>

        <div className="hidden md:block overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Phone</TableHead>
                <TableHead>Doctor</TableHead>
                <TableHead className="text-center">Visits</TableHead>
                <TableHead className="text-right">Total Spent</TableHead>
                <TableHead className="text-right">Balance</TableHead>
                <TableHead className="w-12" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading && (
                <TableRow>
                  <TableCell colSpan={7} className="text-center py-10 text-muted-foreground">
                    <div className="flex items-center justify-center gap-2">
                      <Loader2 className="h-5 w-5 animate-spin text-primary" />
                      <span>Loading customers from database...</span>
                    </div>
                  </TableCell>
                </TableRow>
              )}
              {!loading && filtered.map((c) => (
                <TableRow key={c.id}>
                  <TableCell className="font-medium">{c.name}</TableCell>
                  <TableCell className="text-sm flex items-center gap-1.5">
                    <Phone className="h-3.5 w-3.5 text-muted-foreground" /> {c.phone || "—"}
                  </TableCell>
                  <TableCell className="text-sm">{c.doctor ?? "—"}</TableCell>
                  <TableCell className="text-center">{c.visits}</TableCell>
                  <TableCell className="text-right tabular-nums">₹{c.spent.toLocaleString("en-IN")}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {c.balance ? <span className="text-[color:var(--warning)]">₹{c.balance}</span> : "—"}
                  </TableCell>
                  <TableCell>
                    <Button
                      size="icon" variant="ghost"
                      className="h-8 w-8 text-destructive hover:text-destructive"
                      onClick={async () => {
                        if (!confirm(`Delete customer ${c.name}?`)) return;
                        const res = await actions.deleteCustomer(c.id);
                        if (res?.error) {
                          toast.error(`Database delete error: ${res.error}`);
                        } else {
                          toast.success("Customer deleted");
                        }
                      }}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
              {!loading && filtered.length === 0 && (
                <TableRow><TableCell colSpan={7} className="text-center py-10 text-muted-foreground">
                  No customers found.
                </TableCell></TableRow>
              )}
            </TableBody>
          </Table>
        </div>
      </Card>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add customer</DialogTitle>
            <DialogDescription>New customers are also auto-created when billing by phone.</DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-3">
            <F label="Name *" value={form.name} onChange={(v) => setForm({ ...form, name: v })} full />
            <F label="Phone *" value={form.phone} onChange={(v) => setForm({ ...form, phone: v })} />
            <F label="Doctor" value={form.doctor} onChange={(v) => setForm({ ...form, doctor: v })} />
            <F label="Address" value={form.address} onChange={(v) => setForm({ ...form, address: v })} full />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button onClick={save}>Add</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <BulkImportDialog
        open={bulkOpen}
        onOpenChange={setBulkOpen}
        title="Bulk import customers"
        columns={[
          { key: "name", label: "Name", required: true },
          { key: "phone", label: "Phone", required: true },
          { key: "doctor", label: "Doctor" },
          { key: "address", label: "Address" },
          { key: "balance", label: "Balance", type: "number" },
        ]}
        example={`Name\tPhone\tDoctor\tAddress\tBalance
Ravi Kumar\t9876500001\tDr. Rao\tHindupur\t0
Sujatha S.\t9876500002\tDr. Latha\tPenukonda\t250`}
        onImport={async (rows: any[]) => {
          const res = await actions.bulkAddCustomers(rows);
          if (res?.error) {
            toast.error(`Database bulk import error: ${res.error}`);
          } else {
            toast.success(`Imported ${rows.length} customers`);
          }
        }}
      />
    </div>
  );
}

function F({ label, value, onChange, full }: { label: string; value: string; onChange: (v: string) => void; full?: boolean }) {
  return (
    <div className={"space-y-1.5 " + (full ? "col-span-2" : "")}>
      <Label className="text-xs">{label}</Label>
      <Input value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}
