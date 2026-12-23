import { useMemo, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Download,
  Printer,
  FileSpreadsheet,
  BarChart3,
  Search,
  IndianRupee,
  FileText,
  FlaskConical,
  Users,
} from "lucide-react";
import {
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  Tooltip as RechartsTooltip,
} from "recharts";
import type { ReceptionPatient, ReceptionVisit } from "@/lib/reception-supabase";
import { getIstDateString } from "@/lib/reception-supabase";
import {
  type ReceptionInvoice,
  type ReceptionInvoiceItem,
  computeReceptionRevenueReports,
  getPeriodDateRange,
} from "@/lib/reception-billing";

interface ReceptionReportsTabProps {
  hospitalName: string;
  patients: ReceptionPatient[];
  visits: ReceptionVisit[];
  invoices: ReceptionInvoice[];
  invoiceItems: ReceptionInvoiceItem[];
  compact?: boolean;
}

export type ReceptionReportType =
  | "service_wise"
  | "op_collection"
  | "service_collection"
  | "combined"
  | "patient_wise"
  | "doctor_wise";

type DatePreset = "today" | "yesterday" | "week" | "month" | "year" | "custom";

const CHART_COLORS = [
  "#1D4ED8", // Blue
  "#10B981", // Emerald
  "#F59E0B", // Amber
  "#8B5CF6", // Purple
  "#EC4899", // Pink
  "#06B6D4", // Cyan
  "#EF4444", // Rose
  "#64748B", // Slate
];

export function ReceptionReportsTab({
  hospitalName,
  patients,
  visits,
  invoices,
  invoiceItems,
  compact = false,
}: ReceptionReportsTabProps) {
  const today = getIstDateString();
  const [reportType, setReportType] = useState<ReceptionReportType>("service_wise");
  const [preset, setPreset] = useState<DatePreset>("month");
  const [fromDate, setFromDate] = useState(() => getPeriodDateRange("month", today).fromDate);
  const [toDate, setToDate] = useState(today);
  const [appliedFrom, setAppliedFrom] = useState(() => getPeriodDateRange("month", today).fromDate);
  const [appliedTo, setAppliedTo] = useState(today);

  const patientMap = useMemo(() => {
    const m = new Map<string, ReceptionPatient>();
    patients.forEach((p) => m.set(p.id, p));
    return m;
  }, [patients]);

  const handlePresetChange = (p: DatePreset) => {
    setPreset(p);
    if (p !== "custom") {
      const range = getPeriodDateRange(p, today);
      setFromDate(range.fromDate);
      setToDate(range.toDate);
      setAppliedFrom(range.fromDate);
      setAppliedTo(range.toDate);
    }
  };

  const handleGenerate = () => {
    setAppliedFrom(fromDate);
    setAppliedTo(toDate);
  };

  const {
    opReport,
    servicesReport,
    combinedReport,
    serviceBreakdown,
    patientBreakdown,
    doctorBreakdown,
    totalServiceTransactions,
  } = useMemo(
    () =>
      computeReceptionRevenueReports({
        visits,
        invoices,
        invoiceItems,
        fromDate: appliedFrom,
        toDate: appliedTo,
      }),
    [visits, invoices, invoiceItems, appliedFrom, appliedTo]
  );

  const totalServiceCount = useMemo(
    () => serviceBreakdown.reduce((s, r) => s + r.count, 0),
    [serviceBreakdown]
  );

  const handleExportCsv = () => {
    const rows: Array<Array<string | number>> = [
      [`${hospitalName} — Reception Revenue Report`, `${appliedFrom} to ${appliedTo}`],
      [],
      ["S.No", "Service / Test", "Count", "Amount (INR)", "% of Revenue"],
      ...serviceBreakdown.map((r, idx) => [
        idx + 1,
        r.serviceName,
        r.count,
        r.amount.toFixed(2),
        `${r.percentage.toFixed(1)}%`,
      ]),
      ["Total", "", totalServiceCount, combinedReport.totalRevenue.toFixed(2), "100.0%"],
      [],
      ["Collection Summary", "Amount (INR)"],
      ["Total Billed Revenue", combinedReport.totalRevenue.toFixed(2)],
      ["OP Consultation Fees", combinedReport.opConsultationFees.toFixed(2)],
      ["Service Revenue", servicesReport.totalServiceRevenue.toFixed(2)],
      ["Actual Collected (Cash + Online)", combinedReport.totalCollected.toFixed(2)],
      ["OP Cash Collection", opReport.cashCollection.toFixed(2)],
      ["OP Online Collection", opReport.onlineCollection.toFixed(2)],
      ["Service Cash Collection", servicesReport.cashCollection.toFixed(2)],
      ["Service Online Collection", servicesReport.onlineCollection.toFixed(2)],
      ["Outstanding Balance", combinedReport.totalOutstanding.toFixed(2)],
    ];

    const csv = rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `reception-revenue-${appliedFrom}-to-${appliedTo}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportExcel = () => {
    const html = `
      <html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel">
      <head><meta charset="utf-8" /></head>
      <body>
        <h2>${hospitalName} — Reception Report (${appliedFrom} to ${appliedTo})</h2>
        <table border="1" cellpadding="6">
          <tr><th>S.No</th><th>Service / Test</th><th>Count</th><th>Amount</th><th>% of Revenue</th></tr>
          ${serviceBreakdown
            .map(
              (r, idx) =>
                `<tr><td>${idx + 1}</td><td>${r.serviceName}</td><td>${r.count}</td><td>${r.amount.toFixed(
                  2
                )}</td><td>${r.percentage.toFixed(1)}%</td></tr>`
            )
            .join("")}
          <tr><td colspan="2"><strong>Total</strong></td><td><strong>${totalServiceCount}</strong></td><td><strong>${combinedReport.totalRevenue.toFixed(
      2
    )}</strong></td><td><strong>100.0%</strong></td></tr>
        </table>
        <br/>
        <table border="1" cellpadding="6">
          <tr><th colspan="2">Collection Summary</th></tr>
          <tr><td>Total OP Visits</td><td>${opReport.totalOpVisits}</td></tr>
          <tr><td>OP Cash / Online</td><td>${opReport.cashCollection.toFixed(2)} / ${opReport.onlineCollection.toFixed(2)}</td></tr>
          <tr><td>Service Cash / Online</td><td>${servicesReport.cashCollection.toFixed(2)} / ${servicesReport.onlineCollection.toFixed(2)}</td></tr>
          <tr><td>Actual Collected</td><td>${combinedReport.totalCollected.toFixed(2)}</td></tr>
          <tr><td>Outstanding Balance</td><td>${combinedReport.totalOutstanding.toFixed(2)}</td></tr>
        </table>
      </body></html>`;
    const blob = new Blob([html], { type: "application/vnd.ms-excel" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `reception-revenue-${appliedFrom}-to-${appliedTo}.xls`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <Card className="border-slate-200 shadow-xs bg-white">
      <CardHeader className="py-3 px-4 border-b border-slate-100 flex flex-row items-center justify-between gap-2">
        <CardTitle className="text-sm font-bold text-[#0B2545] flex items-center gap-2">
          <BarChart3 className="h-4 w-4 text-blue-600" />
          Reports – Revenue &amp; Services
        </CardTitle>
        <span className="text-[11px] text-slate-500">
          {appliedFrom} to {appliedTo}
        </span>
      </CardHeader>

      <CardContent className="p-4 space-y-3 text-xs">
        {/* Filters Row */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 items-end print:hidden">
          <div>
            <Label className="text-[11px] font-semibold text-slate-600">Report Type</Label>
            <select
              value={reportType}
              onChange={(e) => setReportType(e.target.value as ReceptionReportType)}
              className="w-full h-8 px-2 border border-slate-200 rounded-md text-xs mt-1 bg-white"
            >
              <option value="service_wise">Service-wise Revenue</option>
              <option value="op_collection">OP Collection</option>
              <option value="service_collection">Service Collection</option>
              <option value="combined">Combined Revenue</option>
              <option value="patient_wise">Patient-wise Report</option>
              <option value="doctor_wise">Doctor-wise Report</option>
            </select>
          </div>
          <div>
            <Label className="text-[11px] font-semibold text-slate-600">Period</Label>
            <select
              value={preset}
              onChange={(e) => handlePresetChange(e.target.value as DatePreset)}
              className="w-full h-8 px-2 border border-slate-200 rounded-md text-xs mt-1 bg-white"
            >
              <option value="today">Today</option>
              <option value="yesterday">Yesterday</option>
              <option value="week">This Week</option>
              <option value="month">This Month</option>
              <option value="year">This Year</option>
              <option value="custom">Custom Date Range</option>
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
            onClick={handleGenerate}
            className="h-8 bg-[#0066FF] hover:bg-blue-700 text-white text-xs gap-1.5"
          >
            <Search className="h-3.5 w-3.5" />
            Generate
          </Button>
        </div>

        {/* 4 KPI Summary Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
          <div className="p-2.5 rounded-lg border border-emerald-200 bg-emerald-50/50 flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
              <IndianRupee className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="text-[10px] text-slate-500 truncate">Total Revenue</div>
              <div className="text-sm font-extrabold text-[#0B2545]">
                ₹{combinedReport.totalRevenue.toLocaleString("en-IN")}
              </div>
            </div>
          </div>

          <div className="p-2.5 rounded-lg border border-blue-200 bg-blue-50/50 flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-full bg-blue-100 text-blue-700 flex items-center justify-center shrink-0">
              <FileText className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="text-[10px] text-slate-500 truncate">OP Fees</div>
              <div className="text-sm font-extrabold text-[#0B2545]">
                ₹{combinedReport.opConsultationFees.toLocaleString("en-IN")}
              </div>
            </div>
          </div>

          <div className="p-2.5 rounded-lg border border-purple-200 bg-purple-50/50 flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-full bg-purple-100 text-purple-700 flex items-center justify-center shrink-0">
              <FlaskConical className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="text-[10px] text-slate-500 truncate">Service Revenue</div>
              <div className="text-sm font-extrabold text-[#0B2545]">
                ₹{servicesReport.totalServiceRevenue.toLocaleString("en-IN")}
              </div>
            </div>
          </div>

          <div className="p-2.5 rounded-lg border border-amber-200 bg-amber-50/50 flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-full bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
              <Users className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="text-[10px] text-slate-500 truncate">Total Visits</div>
              <div className="text-sm font-extrabold text-[#0B2545]">{opReport.totalOpVisits}</div>
            </div>
          </div>
        </div>

        {/* Report Body by Report Type */}
        {(reportType === "service_wise" || reportType === "combined" || reportType === "service_collection") && (
          <div className={`grid grid-cols-1 ${compact ? "xl:grid-cols-12" : "lg:grid-cols-12"} gap-3 items-center`}>
            <div className={`${compact ? "xl:col-span-7" : "lg:col-span-7"} overflow-x-auto border border-slate-200 rounded-lg`}>
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="p-2">S.No</th>
                    <th className="p-2">Service / Test</th>
                    <th className="p-2 text-right">Count</th>
                    <th className="p-2 text-right">Amount (₹)</th>
                    <th className="p-2 text-right">% of Revenue</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {serviceBreakdown.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="p-4 text-center text-slate-400">
                        No billed transactions in this period.
                      </td>
                    </tr>
                  ) : (
                    <>
                      {serviceBreakdown.map((row, idx) => (
                        <tr key={row.serviceName} className="hover:bg-slate-50/70">
                          <td className="p-2">{idx + 1}</td>
                          <td className="p-2 font-semibold text-slate-800">{row.serviceName}</td>
                          <td className="p-2 text-right">{row.count}</td>
                          <td className="p-2 text-right font-semibold">₹{row.amount.toFixed(2)}</td>
                          <td className="p-2 text-right">{row.percentage.toFixed(1)}%</td>
                        </tr>
                      ))}
                      <tr className="bg-slate-50 font-extrabold text-[#0B2545]">
                        <td className="p-2" colSpan={2}>Total</td>
                        <td className="p-2 text-right">{totalServiceCount}</td>
                        <td className="p-2 text-right">₹{combinedReport.totalRevenue.toFixed(2)}</td>
                        <td className="p-2 text-right">100.0%</td>
                      </tr>
                    </>
                  )}
                </tbody>
              </table>
            </div>

            {/* Donut Chart + Legend */}
            <div className={`${compact ? "xl:col-span-5" : "lg:col-span-5"} flex flex-col sm:flex-row items-center justify-center gap-2 p-2`}>
              {serviceBreakdown.filter((s) => s.amount > 0).length === 0 ? (
                <div className="text-slate-400 text-center py-8">No revenue chart data for this period.</div>
              ) : (
                <>
                  <div className="w-36 h-36 relative shrink-0">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={serviceBreakdown.filter((s) => s.amount > 0)}
                          dataKey="amount"
                          nameKey="serviceName"
                          innerRadius={38}
                          outerRadius={64}
                          paddingAngle={2}
                        >
                          {serviceBreakdown
                            .filter((s) => s.amount > 0)
                            .map((entry, idx) => (
                              <Cell key={entry.serviceName} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                            ))}
                        </Pie>
                        <RechartsTooltip formatter={(v: any) => `₹${Number(v).toFixed(2)}`} />
                      </PieChart>
                    </ResponsiveContainer>
                    <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none text-center">
                      <span className="text-[11px] font-extrabold text-[#0B2545]">
                        ₹{combinedReport.totalRevenue.toLocaleString("en-IN")}
                      </span>
                      <span className="text-[9px] text-slate-500">Total Revenue</span>
                    </div>
                  </div>
                  <div className="space-y-1 text-[11px]">
                    {serviceBreakdown
                      .filter((s) => s.amount > 0)
                      .slice(0, 6)
                      .map((entry, idx) => (
                        <div key={entry.serviceName} className="flex items-center gap-1.5">
                          <span
                            className="w-2.5 h-2.5 rounded-xs shrink-0"
                            style={{ backgroundColor: CHART_COLORS[idx % CHART_COLORS.length] }}
                          />
                          <span className="truncate max-w-[130px]">
                            {entry.serviceName} ({entry.percentage.toFixed(1)}%)
                          </span>
                        </div>
                      ))}
                  </div>
                </>
              )}
            </div>
          </div>
        )}

        {/* Collection Breakdown Strip (Always distinguishes Billed vs Collected vs Outstanding) */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-[11px]">
          <div>
            <span className="text-slate-500 block">OP Cash / Online</span>
            <strong className="text-slate-900">
              ₹{opReport.cashCollection.toFixed(0)} / ₹{opReport.onlineCollection.toFixed(0)}
            </strong>
          </div>
          <div>
            <span className="text-slate-500 block">Service Cash / Online</span>
            <strong className="text-slate-900">
              ₹{servicesReport.cashCollection.toFixed(0)} / ₹{servicesReport.onlineCollection.toFixed(0)}
            </strong>
          </div>
          <div>
            <span className="text-slate-500 block">Service Transactions</span>
            <strong className="text-slate-900">{totalServiceTransactions}</strong>
          </div>
          <div>
            <span className="text-slate-500 block">Actual Collected</span>
            <strong className="text-emerald-700">₹{combinedReport.totalCollected.toFixed(2)}</strong>
          </div>
          <div>
            <span className="text-slate-500 block">Outstanding Balance</span>
            <strong className="text-rose-600">₹{combinedReport.totalOutstanding.toFixed(2)}</strong>
          </div>
        </div>

        {/* OP Collection Specific Table */}
        {reportType === "op_collection" && (
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 p-3 rounded-lg border border-blue-200 bg-blue-50/30">
            <div><span className="text-slate-500 block">Total OP Visits</span><strong>{opReport.totalOpVisits}</strong></div>
            <div><span className="text-slate-500 block">Registered / Walk-in</span><strong>{opReport.registeredOpVisits} / {opReport.walkInOpVisits}</strong></div>
            <div><span className="text-slate-500 block">Total OP Fees</span><strong>₹{opReport.totalOpFees.toFixed(2)}</strong></div>
            <div><span className="text-slate-500 block">Cash Collection</span><strong className="text-emerald-700">₹{opReport.cashCollection.toFixed(2)}</strong></div>
            <div><span className="text-slate-500 block">Online Collection</span><strong className="text-blue-700">₹{opReport.onlineCollection.toFixed(2)}</strong></div>
            <div><span className="text-slate-500 block">Outstanding OP Amount</span><strong className="text-rose-600">₹{opReport.outstandingOpAmount.toFixed(2)}</strong></div>
          </div>
        )}

        {/* Patient-wise Report */}
        {reportType === "patient_wise" && (
          <div className="overflow-x-auto border border-slate-200 rounded-lg">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="p-2">UHID</th>
                  <th className="p-2">Patient</th>
                  <th className="p-2 text-right">Visits</th>
                  <th className="p-2 text-right">Invoices</th>
                  <th className="p-2 text-right">Billed</th>
                  <th className="p-2 text-right">Collected</th>
                  <th className="p-2 text-right">Outstanding</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {patientBreakdown.map((row) => {
                  const p = patientMap.get(row.patientId);
                  return (
                    <tr key={row.patientId}>
                      <td className="p-2 font-mono">{p?.uhid || "—"}</td>
                      <td className="p-2 font-semibold">{p?.patient_name || "—"}</td>
                      <td className="p-2 text-right">{row.visitsCount}</td>
                      <td className="p-2 text-right">{row.invoicesCount}</td>
                      <td className="p-2 text-right font-semibold">₹{row.totalBilled.toFixed(2)}</td>
                      <td className="p-2 text-right text-emerald-700 font-semibold">₹{row.totalCollected.toFixed(2)}</td>
                      <td className="p-2 text-right text-rose-600 font-semibold">₹{row.outstanding.toFixed(2)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Doctor-wise Report */}
        {reportType === "doctor_wise" && (
          <div className="overflow-x-auto border border-slate-200 rounded-lg">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="p-2">Doctor</th>
                  <th className="p-2 text-right">OP Visits</th>
                  <th className="p-2 text-right">OP Fees</th>
                  <th className="p-2 text-right">Total Billed</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {doctorBreakdown.map((row) => (
                  <tr key={row.doctorName}>
                    <td className="p-2 font-semibold">{row.doctorName}</td>
                    <td className="p-2 text-right">{row.visitsCount}</td>
                    <td className="p-2 text-right">₹{row.opFees.toFixed(2)}</td>
                    <td className="p-2 text-right font-bold">₹{row.totalBilled.toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Export Actions */}
        <div className="flex flex-wrap items-center justify-end gap-2 pt-1 print:hidden">
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-8 text-xs gap-1.5 bg-emerald-50 border-emerald-200 text-emerald-800 hover:bg-emerald-100"
            onClick={handleExportExcel}
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            Export Excel
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-8 text-xs gap-1.5 bg-blue-50 border-blue-200 text-blue-800 hover:bg-blue-100"
            onClick={handleExportCsv}
          >
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-8 text-xs gap-1.5 bg-purple-50 border-purple-200 text-purple-800 hover:bg-purple-100"
            onClick={() => window.print()}
          >
            <Printer className="h-3.5 w-3.5" />
            Print Report
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
