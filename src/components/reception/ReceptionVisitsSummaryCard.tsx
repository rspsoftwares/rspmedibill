import { useMemo, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  CalendarClock,
  Eye,
  Users,
  UserCheck,
  Footprints,
  IndianRupee,
  MapPin,
} from "lucide-react";
import type { ReceptionPatient, ReceptionVisit } from "@/lib/reception-supabase";
import { getIstDateString } from "@/lib/reception-supabase";
import {
  type ReceptionInvoice,
  type ReceptionInvoiceItem,
  getPeriodDateRange,
  roundMoney,
} from "@/lib/reception-billing";

interface ReceptionVisitsSummaryCardProps {
  patients: ReceptionPatient[];
  visits: ReceptionVisit[];
  invoices: ReceptionInvoice[];
  invoiceItems: ReceptionInvoiceItem[];
  globalSearch?: string;
  compact?: boolean;
  onViewVisitDetails: (patient: ReceptionPatient, visit: ReceptionVisit, invoice?: ReceptionInvoice) => void;
}

type VisitPeriodPreset = "today" | "yesterday" | "week" | "month" | "year" | "custom";

export function ReceptionVisitsSummaryCard({
  patients,
  visits,
  invoices,
  invoiceItems,
  globalSearch = "",
  compact = false,
  onViewVisitDetails,
}: ReceptionVisitsSummaryCardProps) {
  const today = getIstDateString();
  const [preset, setPreset] = useState<VisitPeriodPreset>(compact ? "month" : "today");
  const [fromDate, setFromDate] = useState(() =>
    compact ? getPeriodDateRange("month", today).fromDate : today
  );
  const [toDate, setToDate] = useState(today);
  const [appliedFrom, setAppliedFrom] = useState(() =>
    compact ? getPeriodDateRange("month", today).fromDate : today
  );
  const [appliedTo, setAppliedTo] = useState(today);

  const patientMap = useMemo(() => {
    const m = new Map<string, ReceptionPatient>();
    patients.forEach((p) => m.set(p.id, p));
    return m;
  }, [patients]);

  const invoiceByVisitId = useMemo(() => {
    const m = new Map<string, ReceptionInvoice>();
    invoices.forEach((inv) => {
      if (inv.visit_id) m.set(inv.visit_id, inv);
    });
    return m;
  }, [invoices]);

  const itemsByInvoiceId = useMemo(() => {
    const m = new Map<string, ReceptionInvoiceItem[]>();
    invoiceItems.forEach((it) => {
      const list = m.get(it.invoice_id) || [];
      list.push(it);
      m.set(it.invoice_id, list);
    });
    return m;
  }, [invoiceItems]);

  const handlePresetChange = (p: VisitPeriodPreset) => {
    setPreset(p);
    if (p !== "custom") {
      const range = getPeriodDateRange(p, today);
      setFromDate(range.fromDate);
      setToDate(range.toDate);
      setAppliedFrom(range.fromDate);
      setAppliedTo(range.toDate);
    }
  };

  const handleApply = () => {
    setAppliedFrom(fromDate);
    setAppliedTo(toDate);
  };

  const filteredVisits = useMemo(() => {
    const q = globalSearch.trim().toLowerCase();
    return visits.filter((v) => {
      if (appliedFrom && v.visit_date < appliedFrom) return false;
      if (appliedTo && v.visit_date > appliedTo) return false;
      if (!q) return true;
      const p = patientMap.get(v.patient_id);
      return (
        (p?.patient_name || "").toLowerCase().includes(q) ||
        (p?.uhid || "").toLowerCase().includes(q) ||
        (p?.mobile_number || "").toLowerCase().includes(q) ||
        (v.doctor_name || "").toLowerCase().includes(q) ||
        String(v.token_number).includes(q)
      );
    });
  }, [visits, appliedFrom, appliedTo, globalSearch, patientMap]);

  const summary = useMemo(() => {
    let regCount = 0;
    let walkInCount = 0;
    let totalOpFees = 0;
    for (const v of filteredVisits) {
      if (v.op_type === "Walk-in") walkInCount += 1;
      else regCount += 1;
      const inv = invoiceByVisitId.get(v.id);
      const opAmt = inv ? Number(inv.op_fee || 0) : Number(v.op_fee || 0);
      totalOpFees = roundMoney(totalOpFees + opAmt);
    }
    return {
      total: filteredVisits.length,
      registered: regCount,
      walkIn: walkInCount,
      totalOpFees,
    };
  }, [filteredVisits, invoiceByVisitId]);

  const visibleRows = compact ? filteredVisits.slice(0, 6) : filteredVisits;

  return (
    <Card className="border-slate-200 shadow-xs bg-white">
      <CardHeader className="py-3 px-4 border-b border-slate-100 flex flex-row items-center justify-between gap-2">
        <CardTitle className="text-sm font-bold text-[#0B2545] flex items-center gap-2">
          <CalendarClock className="h-4 w-4 text-blue-600" />
          Visits / OP – Summary
        </CardTitle>
        <span className="text-[11px] text-slate-500">
          {appliedFrom} to {appliedTo}
        </span>
      </CardHeader>

      <CardContent className="p-4 space-y-3 text-xs">
        {/* Date Period Filter Row */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 items-end print:hidden">
          <div>
            <Label className="text-[11px] font-semibold text-slate-600">Period</Label>
            <select
              value={preset}
              onChange={(e) => handlePresetChange(e.target.value as VisitPeriodPreset)}
              className="w-full h-8 px-2 border border-slate-200 rounded-md text-xs mt-1 bg-white"
            >
              <option value="today">Today</option>
              <option value="yesterday">Yesterday</option>
              <option value="week">This Week</option>
              <option value="month">This Month</option>
              <option value="year">This Year</option>
              <option value="custom">Custom Date</option>
            </select>
          </div>
          <div>
            <Label className="text-[11px] font-semibold text-slate-600">From Date</Label>
            <Input
              type="date"
              value={fromDate}
              onChange={(e) => {
                setPreset("custom");
                setFromDate(e.target.value);
              }}
              className="h-8 text-xs mt-1"
            />
          </div>
          <div>
            <Label className="text-[11px] font-semibold text-slate-600">To Date</Label>
            <Input
              type="date"
              value={toDate}
              onChange={(e) => {
                setPreset("custom");
                setToDate(e.target.value);
              }}
              className="h-8 text-xs mt-1"
            />
          </div>
          <Button
            type="button"
            size="sm"
            onClick={handleApply}
            className="h-8 bg-[#0066FF] hover:bg-blue-700 text-white text-xs gap-1.5"
          >
            <MapPin className="h-3.5 w-3.5" />
            Apply
          </Button>
        </div>

        {/* 4 OP Summary KPI Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
          <div className="p-2.5 rounded-lg border border-blue-200 bg-blue-50/50 flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-full bg-blue-100 text-blue-700 flex items-center justify-center shrink-0">
              <Users className="h-4 w-4" />
            </div>
            <div>
              <div className="text-[10px] text-slate-500">Total OP Visits</div>
              <div className="text-base font-extrabold text-[#0B2545]">{summary.total}</div>
            </div>
          </div>

          <div className="p-2.5 rounded-lg border border-emerald-200 bg-emerald-50/50 flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
              <UserCheck className="h-4 w-4" />
            </div>
            <div>
              <div className="text-[10px] text-slate-500">Registered OP</div>
              <div className="text-base font-extrabold text-emerald-700">{summary.registered}</div>
            </div>
          </div>

          <div className="p-2.5 rounded-lg border border-amber-200 bg-amber-50/50 flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-full bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
              <Footprints className="h-4 w-4" />
            </div>
            <div>
              <div className="text-[10px] text-slate-500">Walk-in OP</div>
              <div className="text-base font-extrabold text-amber-700">{summary.walkIn}</div>
            </div>
          </div>

          <div className="p-2.5 rounded-lg border border-purple-200 bg-purple-50/50 flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-full bg-purple-100 text-purple-700 flex items-center justify-center shrink-0">
              <IndianRupee className="h-4 w-4" />
            </div>
            <div>
              <div className="text-[10px] text-slate-500">Total OP Fees</div>
              <div className="text-base font-extrabold text-[#0B2545]">
                ₹{summary.totalOpFees.toLocaleString("en-IN")}
              </div>
            </div>
          </div>
        </div>

        {/* OP Visit Table */}
        <div className="overflow-x-auto border border-slate-200 rounded-lg">
          {visibleRows.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-400">
              No OP visits recorded for this period.
            </div>
          ) : (
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="p-2">Date</th>
                  <th className="p-2">Token</th>
                  <th className="p-2">Patient Name</th>
                  <th className="p-2">Mobile</th>
                  <th className="p-2">Doctor</th>
                  <th className="p-2">Services</th>
                  <th className="p-2 text-right">Amount</th>
                  {!compact && <th className="p-2">Payment</th>}
                  <th className="p-2 text-right">View</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visibleRows.map((v) => {
                  const p = patientMap.get(v.patient_id);
                  const inv = invoiceByVisitId.get(v.id);
                  const invItems = inv ? itemsByInvoiceId.get(inv.id) || [] : [];
                  const svcList = invItems.map((it) =>
                    it.item_type === "op_consultation" ? "OP" : it.item_name
                  );
                  const totalAmt = inv ? Number(inv.total_amount) : Number(v.op_fee || 0);

                  return (
                    <tr key={v.id} className="hover:bg-slate-50/70">
                      <td className="p-2 whitespace-nowrap">{v.visit_date}</td>
                      <td className="p-2 font-extrabold text-blue-700">#{v.token_number}</td>
                      <td className="p-2 font-semibold text-slate-900">{p?.patient_name || "—"}</td>
                      <td className="p-2 font-mono text-[11px]">{p?.mobile_number || "—"}</td>
                      <td className="p-2">{v.doctor_name || "—"}</td>
                      <td className="p-2 text-slate-600 max-w-[160px] truncate">
                        {svcList.length > 0 ? svcList.join(", ") : "OP"}
                      </td>
                      <td className="p-2 text-right font-bold">₹{totalAmt.toFixed(2)}</td>
                      {!compact && (
                        <td className="p-2">
                          {inv ? (
                            <Badge
                              variant="outline"
                              className={
                                inv.payment_status === "Paid"
                                  ? "bg-emerald-50 text-emerald-700 border-emerald-200 text-[10px]"
                                  : inv.payment_status === "Partially Paid"
                                  ? "bg-amber-50 text-amber-700 border-amber-200 text-[10px]"
                                  : "bg-rose-50 text-rose-700 border-rose-200 text-[10px]"
                              }
                            >
                              {inv.payment_status}
                            </Badge>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                      )}
                      <td className="p-2 text-right">
                        {p && (
                          <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            className="h-7 w-7 text-blue-600"
                            onClick={() => onViewVisitDetails(p, v, inv)}
                            title="View Details"
                          >
                            <Eye className="h-3.5 w-3.5" />
                          </Button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
