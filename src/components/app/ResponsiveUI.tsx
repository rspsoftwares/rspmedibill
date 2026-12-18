import { useState, type ReactNode } from "react";
import { ChevronDown, SlidersHorizontal } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";

export interface MobileCardMetaItem {
  label: string;
  value: ReactNode;
  className?: string;
}

export interface ExpandableMobileCardProps {
  title: ReactNode;
  subtitle?: ReactNode;
  badge?: ReactNode;
  primaryMetric?: ReactNode;
  secondaryMetric?: ReactNode;
  meta?: MobileCardMetaItem[];
  actions?: ReactNode;
  details?: ReactNode;
  defaultExpanded?: boolean;
  viewMoreLabel?: string;
  viewLessLabel?: string;
  className?: string;
}

/**
 * Compact 3-4 line mobile card with optional smooth "View More" details panel.
 */
export function ExpandableMobileCard({
  title,
  subtitle,
  badge,
  primaryMetric,
  secondaryMetric,
  meta,
  actions,
  details,
  defaultExpanded = false,
  viewMoreLabel = "View More",
  viewLessLabel = "View Less",
  className,
}: ExpandableMobileCardProps) {
  const [expanded, setExpanded] = useState(defaultExpanded);

  return (
    <div
      className={cn(
        "rounded-xl border border-slate-200 bg-white p-3 shadow-2xs space-y-2 transition-shadow",
        className,
      )}
    >
      {/* Line 1 & 2: Title / Subtitle + Primary Metric / Badge */}
      <div className="flex items-start justify-between gap-2.5">
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="flex items-center gap-1.5 flex-wrap">
            <div className="text-sm font-semibold text-slate-900 leading-snug break-words min-w-0">
              {title}
            </div>
            {badge}
          </div>
          {subtitle ? (
            <div className="text-xs text-slate-500 leading-snug break-words">
              {subtitle}
            </div>
          ) : null}
        </div>
        {(primaryMetric || secondaryMetric) && (
          <div className="text-right shrink-0 space-y-0.5">
            {primaryMetric && (
              <div className="text-sm font-bold font-mono text-slate-900 leading-snug">
                {primaryMetric}
              </div>
            )}
            {secondaryMetric && (
              <div className="text-[11px] text-slate-500 leading-tight">
                {secondaryMetric}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Line 3: Compact Metadata Row */}
      {meta && meta.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-3 gap-y-1.5 pt-1.5 border-t border-slate-100 text-xs">
          {meta.map((item, idx) => (
            <div key={idx} className={cn("min-w-0", item.className)}>
              <div className="text-[10px] font-medium uppercase tracking-wide text-slate-400">
                {item.label}
              </div>
              <div className="font-medium text-slate-700 truncate">{item.value}</div>
            </div>
          ))}
        </div>
      )}

      {/* Line 4: Always-visible Actions + View More toggle */}
      {(actions || details) && (
        <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-slate-100">
          <div className="flex items-center gap-1.5 flex-wrap min-w-0">{actions}</div>
          {details && (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              aria-expanded={expanded}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold text-emerald-700 hover:bg-emerald-50 transition-colors shrink-0 cursor-pointer"
            >
              <span>{expanded ? viewLessLabel : viewMoreLabel}</span>
              <ChevronDown
                className={cn(
                  "h-3.5 w-3.5 transition-transform duration-200",
                  expanded && "rotate-180",
                )}
              />
            </button>
          )}
        </div>
      )}

      {/* Expandable Details Accordion */}
      {details && (
        <div
          className={cn(
            "grid transition-all duration-200 ease-out",
            expanded ? "grid-rows-[1fr] opacity-100 pt-1" : "grid-rows-[0fr] opacity-0",
          )}
        >
          <div className="overflow-hidden">
            <div className="rounded-lg bg-slate-50/90 border border-slate-200/80 p-2.5 text-xs space-y-1.5">
              {details}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export interface ResponsiveFilterBarProps {
  search: ReactNode;
  filters?: ReactNode;
  activeFilterCount?: number;
  actions?: ReactNode;
  className?: string;
}

/**
 * Full-width search bar on mobile with a collapsible Filters drawer, inline on md+.
 */
export function ResponsiveFilterBar({
  search,
  filters,
  activeFilterCount = 0,
  actions,
  className,
}: ResponsiveFilterBarProps) {
  const [open, setOpen] = useState(false);

  return (
    <div className={cn("space-y-2.5", className)}>
      <div className="flex flex-col sm:flex-row sm:items-center gap-2">
        <div className="flex-1 min-w-0">{search}</div>
        <div className="flex items-center gap-2 flex-wrap sm:shrink-0">
          {filters && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setOpen((v) => !v)}
              aria-expanded={open}
              className="md:hidden h-9 gap-1.5 text-xs font-medium flex-1 sm:flex-initial"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span>Filters</span>
              {activeFilterCount > 0 && (
                <span className="ml-0.5 h-4 min-w-4 px-1 rounded-full bg-emerald-600 text-white text-[10px] font-bold flex items-center justify-center">
                  {activeFilterCount}
                </span>
              )}
              <ChevronDown
                className={cn(
                  "h-3.5 w-3.5 ml-auto sm:ml-0 transition-transform duration-200",
                  open && "rotate-180",
                )}
              />
            </Button>
          )}
          {actions}
        </div>
      </div>

      {/* Filters: collapsible on < md, always inline on md+ */}
      {filters && (
        <div className={cn("md:block", open ? "block" : "hidden")}>
          <div className="flex flex-wrap items-center gap-2 p-2.5 md:p-0 rounded-xl md:rounded-none border border-slate-200 md:border-0 bg-slate-50/70 md:bg-transparent">
            {filters}
          </div>
        </div>
      )}
    </div>
  );
}
