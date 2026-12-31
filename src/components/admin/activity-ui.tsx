import Link from "next/link";
import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  ACTIVITY_PERIODS,
  formatDayShort,
  formatNumber,
  niceMax,
  type ActivityPeriod,
  type DailyPoint,
} from "@/lib/admin/activity-stats";

/** 7 / 30 / 90 days, as links so the page stays a server component. */
export function PeriodTabs({ period, hrefFor }: { period: ActivityPeriod; hrefFor: (p: ActivityPeriod) => string }) {
  return (
    <div role="group" aria-label="Khoảng thời gian" className="inline-flex rounded-lg border border-slate-800 bg-slate-900/60 p-0.5">
      {ACTIVITY_PERIODS.map((p) => (
        <Link
          key={p}
          href={hrefFor(p)}
          aria-current={p === period ? "page" : undefined}
          className={cn(
            "rounded-md px-3 py-1 text-xs font-medium transition-colors",
            p === period ? "bg-slate-800 text-emerald-400" : "text-slate-400 hover:text-slate-200"
          )}
        >
          {p} ngày
        </Link>
      ))}
    </div>
  );
}

export function StatTile({
  label,
  value,
  sub,
  icon: Icon,
}: {
  label: string;
  value: string;
  sub?: string;
  icon: LucideIcon;
}) {
  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-1">
      <div className="flex items-center justify-between text-slate-400">
        <span className="text-xs font-medium">{label}</span>
        <Icon className="h-4 w-4 text-slate-500" aria-hidden />
      </div>
      <p className="text-2xl font-bold text-slate-100 tabular-nums">{value}</p>
      {sub ? <p className="text-[11px] text-slate-400">{sub}</p> : null}
    </div>
  );
}

/**
 * One bar per day, drawn with plain divs so it scales with the card. Hovering
 * a day shows its value; the same numbers are in the table under the chart.
 */
export function DailyBarChart({
  title,
  points,
  format,
  total,
  emptyText,
}: {
  title: string;
  points: DailyPoint[];
  /** How a value reads, e.g. "12 phút". */
  format: (value: number) => string;
  /** Shown at the top right, e.g. the period total. */
  total?: string;
  emptyText: string;
}) {
  const max = Math.max(0, ...points.map((p) => p.value));
  const top = niceMax(max);
  const dense = points.length > 45;
  const peak = points.reduce<DailyPoint | null>((best, p) => (p.value > (best?.value ?? 0) ? p : best), null);
  const summary = peak
    ? `${title}: cao nhất ${format(peak.value)} ngày ${formatDayShort(peak.day)}`
    : `${title}: ${emptyText}`;
  const labelAt = new Set([0, Math.floor((points.length - 1) / 2), points.length - 1]);

  return (
    <section className="rounded-xl border border-slate-800 bg-slate-900/40 p-5 space-y-3">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold text-slate-200">{title}</h3>
        {total ? <span className="text-xs text-slate-400 tabular-nums">{total}</span> : null}
      </div>

      <div role="img" aria-label={summary} className="flex gap-2">
        <div className="relative w-8 shrink-0 h-40 text-[10px] text-slate-500 tabular-nums" aria-hidden>
          <span className="absolute right-0 top-0 -translate-y-1/2">{formatNumber(top)}</span>
          <span className="absolute right-0 top-1/2 -translate-y-1/2">{formatNumber(top / 2)}</span>
          <span className="absolute right-0 bottom-0 translate-y-1/2">0</span>
        </div>
        <div className="relative flex-1 min-w-0">
          <div className="absolute inset-x-0 top-0 border-t border-slate-800" aria-hidden />
          <div className="absolute inset-x-0 top-1/2 border-t border-slate-800" aria-hidden />
          <div className={cn("relative flex h-40 items-end border-b border-slate-700", dense ? "gap-px" : "gap-0.5")}>
            {points.map((p, i) => {
              const align = i < points.length * 0.2 ? "left-0" : i > points.length * 0.8 ? "right-0" : "left-1/2 -translate-x-1/2";
              return (
                <div key={p.day} className="group relative flex h-full min-w-0 flex-1 items-end hover:bg-slate-800/40">
                  {/* The bar's own box, so the value shows just above its top. */}
                  <div
                    className="relative w-full"
                    style={{ height: p.value > 0 ? `${Math.max((p.value / top) * 100, 1.5)}%` : 0 }}
                  >
                    {p.value > 0 ? (
                      <div className="absolute inset-0 rounded-t-[4px] bg-emerald-500 group-hover:bg-emerald-400" />
                    ) : null}
                    <div
                      className={cn(
                        "pointer-events-none absolute bottom-full z-10 mb-1 hidden whitespace-nowrap rounded-md border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] text-slate-100 shadow-lg group-hover:block",
                        align
                      )}
                    >
                      <span className="text-slate-400">{formatDayShort(p.day)}</span> {format(p.value)}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
          <div className="relative mt-1 h-4 text-[10px] text-slate-500" aria-hidden>
            {points.map((p, i) =>
              labelAt.has(i) ? (
                <span
                  key={p.day}
                  className={cn(
                    "absolute",
                    i === 0 ? "left-0" : i === points.length - 1 ? "right-0" : "-translate-x-1/2"
                  )}
                  style={i === 0 || i === points.length - 1 ? undefined : { left: `${((i + 0.5) / points.length) * 100}%` }}
                >
                  {formatDayShort(p.day)}
                </span>
              ) : null
            )}
          </div>
        </div>
      </div>

      {max === 0 ? <p className="text-xs text-slate-500">{emptyText}</p> : null}

      <details className="text-xs text-slate-400">
        <summary className="cursor-pointer select-none hover:text-slate-200">Xem bảng số liệu</summary>
        <div className="mt-2 max-h-56 overflow-y-auto rounded-lg border border-slate-800">
          <table className="w-full text-left">
            <thead className="sticky top-0 bg-slate-900 text-slate-400">
              <tr>
                <th className="px-3 py-1.5 font-medium">Ngày</th>
                <th className="px-3 py-1.5 font-medium text-right">Giá trị</th>
              </tr>
            </thead>
            <tbody>
              {[...points].reverse().map((p) => (
                <tr key={p.day} className="border-t border-slate-800/70">
                  <td className="px-3 py-1 text-slate-300">{formatDayShort(p.day)}</td>
                  <td className="px-3 py-1 text-right text-slate-200 tabular-nums">{format(p.value)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  );
}

/** A number cell that fades to a dash at zero, so the active accounts stand out. */
export function Num({ value, children }: { value: number; children?: ReactNode }) {
  if (value === 0) return <span className="text-slate-600">–</span>;
  return <span className="text-slate-200 tabular-nums">{children ?? formatNumber(value)}</span>;
}
