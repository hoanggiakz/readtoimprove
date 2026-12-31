import Link from "next/link";
import type { ReactNode } from "react";
import type { Metadata } from "next";
import { Activity, BookOpen, Clock, Dumbbell, Info, Search, Bookmark, ArrowDown } from "lucide-react";
import { requireAdmin } from "@/lib/security";
import { getActivityOverview } from "@/lib/admin/activity";
import {
  DEFAULT_PERIOD,
  DEFAULT_SORT,
  formatAgo,
  formatDate,
  formatDateTime,
  formatDuration,
  formatNumber,
  loginMethodLabel,
  parsePeriod,
  parseSort,
  practiceCount,
  sortRows,
  type ActivityPeriod,
  type SortKey,
} from "@/lib/admin/activity-stats";
import { DailyBarChart, Num, PeriodTabs, StatTile } from "@/components/admin/activity-ui";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Hoạt động tài khoản" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const BASE = "/secure-console-x7/activity";

function buildHref(params: { days: ActivityPeriod; sort: SortKey; admins: boolean }) {
  const q = new URLSearchParams();
  if (params.days !== DEFAULT_PERIOD) q.set("days", String(params.days));
  if (params.sort !== DEFAULT_SORT) q.set("sort", params.sort);
  if (params.admins) q.set("admins", "1");
  const s = q.toString();
  return s ? `${BASE}?${s}` : BASE;
}

function SortHeader({
  by,
  sort,
  hrefFor,
  children,
  className,
}: {
  by: SortKey;
  sort: SortKey;
  hrefFor: (by: SortKey) => string;
  children: ReactNode;
  className?: string;
}) {
  const active = sort === by;
  return (
    <th scope="col" aria-sort={active ? "descending" : undefined} className={cn("px-3 py-2 font-medium whitespace-nowrap", className)}>
      <Link href={hrefFor(by)} className={cn("inline-flex items-center gap-1 hover:text-slate-100", active && "text-emerald-400")}>
        {children}
        {active ? <ArrowDown className="h-3 w-3" aria-hidden /> : null}
      </Link>
    </th>
  );
}

export default async function AdminActivityPage({ searchParams }: { searchParams: SearchParams }) {
  await requireAdmin();
  const params = await searchParams;
  const period = parsePeriod(params.days);
  const sort = parseSort(params.sort);
  const admins = params.admins === "1";
  const now = new Date();

  const overview = await getActivityOverview(period, { includeAdmins: admins, now });
  const rows = sortRows(overview.rows, sort);
  const t = overview.totals;
  const readers = rows.filter((r) => r.totals.readingSeconds > 0).length;
  const current = { days: period, sort, admins };

  const sortHref = (by: SortKey) => buildHref({ ...current, sort: by });

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
        <div className="space-y-1">
          <h1 className="text-xl font-bold text-slate-100">Hoạt động tài khoản</h1>
          <p className="text-xs text-slate-400">
            Thời gian đọc, bài đã mở, từ đã lưu, tra từ và luyện tập của từng tài khoản trong {period} ngày qua (giờ Việt Nam).
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <PeriodTabs period={period} hrefFor={(p) => buildHref({ ...current, days: p })} />
          <Link
            href={buildHref({ ...current, admins: !admins })}
            className="rounded-lg border border-slate-800 bg-slate-900/60 px-3 py-1.5 text-xs text-slate-400 hover:text-slate-200"
          >
            {admins ? "Ẩn quản trị viên" : "Hiện cả quản trị viên"}
          </Link>
        </div>
      </div>

      <div className="flex gap-2 rounded-lg border border-slate-800 bg-slate-900/40 px-4 py-3 text-[11px] leading-relaxed text-slate-400">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-400" aria-hidden />
        <p>
          {overview.trackingSince
            ? `Thời gian đọc, tra từ, đọc to, chính tả, đọc hiểu và nhại giọng được ghi từ ngày ${formatDate(new Date(`${overview.trackingSince}T12:00:00Z`))}. `
            : "Thời gian đọc, tra từ, đọc to, chính tả, đọc hiểu và nhại giọng chưa có số liệu: chúng được ghi từ khi tính năng này lên trang. "}
          Bài đã mở, từ đã lưu và chấm phát âm có từ trước. Chỉ tính thời gian người đọc đang ở trên trang bài và có thao tác trong 2 phút gần nhất (hoặc đang nghe đọc to).
        </p>
      </div>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-6">
        <StatTile
          label="Tài khoản hoạt động"
          icon={Activity}
          value={`${formatNumber(overview.activeAccounts)} / ${formatNumber(overview.accounts)}`}
          sub={`${formatNumber(overview.newAccounts)} tài khoản mới`}
        />
        <StatTile
          label="Thời gian đọc"
          icon={Clock}
          value={formatDuration(t.readingSeconds)}
          sub={readers ? `TB ${formatDuration(Math.round(t.readingSeconds / readers))} / người đọc` : "Chưa có ai đọc"}
        />
        <StatTile
          label="Bài đã mở"
          icon={BookOpen}
          value={formatNumber(overview.articlesOpened)}
          sub={`${formatNumber(overview.articlesCompleted)} bài đọc xong`}
        />
        <StatTile label="Từ đã lưu" icon={Bookmark} value={formatNumber(overview.savedInPeriod)} sub="Lưu mới trong kỳ" />
        <StatTile
          label="Tra từ"
          icon={Search}
          value={formatNumber(t.wordLookups)}
          sub={`${formatNumber(t.wordPageViews)} lần mở trang từ`}
        />
        <StatTile
          label="Luyện tập"
          icon={Dumbbell}
          value={formatNumber(practiceCount(t))}
          sub={`Chính tả ${formatNumber(t.dictationChecks)} · Đọc hiểu ${formatNumber(t.quizAnswers)} · Nhại ${formatNumber(t.shadowingRecordings)} · Phát âm ${formatNumber(t.pronunciationChecks)}`}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <DailyBarChart
          title="Phút đọc mỗi ngày"
          points={overview.readingMinutesByDay}
          format={(v) => `${formatNumber(v)} phút`}
          total={`Tổng ${formatDuration(t.readingSeconds)}`}
          emptyText="Chưa có thời gian đọc nào trong kỳ này."
        />
        <DailyBarChart
          title="Tài khoản có hoạt động học mỗi ngày"
          points={overview.learnersByDay}
          format={(v) => `${formatNumber(v)} tài khoản`}
          emptyText="Chưa tài khoản nào đọc, tra từ hay luyện tập trong kỳ này."
        />
      </div>

      <section aria-labelledby="accounts-heading" className="rounded-xl border border-slate-800 bg-slate-900/40">
        <div className="flex items-baseline justify-between gap-2 px-5 py-4">
          <h2 id="accounts-heading" className="text-sm font-semibold text-slate-200">
            Từng tài khoản
          </h2>
          <span className="text-[11px] text-slate-500">Bấm tên cột để sắp xếp, bấm tên tài khoản để xem chi tiết.</span>
        </div>
        {rows.length === 0 ? (
          <p className="px-5 pb-5 text-xs text-slate-500">Chưa có tài khoản nào.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-y border-slate-800 bg-slate-900/60 text-slate-400">
                <tr>
                  <SortHeader by="name" sort={sort} hrefFor={sortHref}>Tài khoản</SortHeader>
                  <SortHeader by="lastActive" sort={sort} hrefFor={sortHref}>Hoạt động cuối</SortHeader>
                  <SortHeader by="lastLogin" sort={sort} hrefFor={sortHref}>Đăng nhập cuối</SortHeader>
                  <SortHeader by="reading" sort={sort} hrefFor={sortHref} className="text-right">Thời gian đọc</SortHeader>
                  <SortHeader by="articles" sort={sort} hrefFor={sortHref} className="text-right">Bài đã mở</SortHeader>
                  <SortHeader by="saved" sort={sort} hrefFor={sortHref} className="text-right">Từ đã lưu</SortHeader>
                  <SortHeader by="lookups" sort={sort} hrefFor={sortHref} className="text-right">Tra từ</SortHeader>
                  <th scope="col" className="px-3 py-2 text-right font-medium whitespace-nowrap">Đọc to</th>
                  <SortHeader by="practice" sort={sort} hrefFor={sortHref} className="text-right">Luyện tập</SortHeader>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="border-b border-slate-800/70 last:border-0 hover:bg-slate-900/60">
                    <td className="px-3 py-2.5">
                      <Link
                        href={`${BASE}/${r.id}${period !== DEFAULT_PERIOD ? `?days=${period}` : ""}`}
                        className="font-medium text-slate-100 hover:text-emerald-400"
                      >
                        {r.name}
                      </Link>
                      <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
                        <span className="truncate max-w-[14rem]">{r.email}</span>
                        {r.role === "ADMIN" ? <span className="rounded bg-amber-500/15 px-1 text-amber-300">Admin</span> : null}
                        {!r.isActive ? <span className="rounded bg-rose-500/15 px-1 text-rose-300">Đã khóa</span> : null}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap" title={r.lastActiveAt ? formatDateTime(r.lastActiveAt) : undefined}>
                      <span className={r.lastActiveAt ? "text-slate-300" : "text-slate-600"}>{formatAgo(r.lastActiveAt, now)}</span>
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap" title={r.lastLoginAt ? formatDateTime(r.lastLoginAt) : undefined}>
                      <span className={r.lastLoginAt ? "text-slate-300" : "text-slate-600"}>{formatAgo(r.lastLoginAt, now)}</span>
                      {r.lastLoginMethod ? (
                        <div className="text-[11px] text-slate-500">{loginMethodLabel(r.lastLoginMethod)}</div>
                      ) : null}
                    </td>
                    <td className="px-3 py-2.5 text-right whitespace-nowrap">
                      <Num value={r.totals.readingSeconds}>{formatDuration(r.totals.readingSeconds)}</Num>
                    </td>
                    <td className="px-3 py-2.5 text-right whitespace-nowrap">
                      <Num value={r.articlesOpened} />
                      {r.articlesCompleted > 0 ? (
                        <div className="text-[11px] text-slate-500">{formatNumber(r.articlesCompleted)} xong</div>
                      ) : null}
                    </td>
                    <td className="px-3 py-2.5 text-right whitespace-nowrap">
                      <Num value={r.savedInPeriod} />
                      <div className="text-[11px] text-slate-500">tổng {formatNumber(r.savedTotal)}</div>
                    </td>
                    <td className="px-3 py-2.5 text-right whitespace-nowrap">
                      <Num value={r.totals.wordLookups} />
                      {r.totals.wordPageViews > 0 ? (
                        <div className="text-[11px] text-slate-500">{formatNumber(r.totals.wordPageViews)} trang từ</div>
                      ) : null}
                    </td>
                    <td className="px-3 py-2.5 text-right whitespace-nowrap">
                      <Num value={r.totals.readAloudPlays} />
                    </td>
                    <td className="px-3 py-2.5 text-right whitespace-nowrap">
                      <Num value={practiceCount(r.totals)} />
                      {practiceCount(r.totals) > 0 ? (
                        <div className="text-[11px] text-slate-500">
                          {[
                            r.totals.dictationChecks
                              ? `CT ${formatNumber(r.totals.dictationCorrect)}/${formatNumber(r.totals.dictationChecks)}`
                              : null,
                            r.totals.quizAnswers
                              ? `ĐH ${formatNumber(r.totals.quizCorrect)}/${formatNumber(r.totals.quizAnswers)}`
                              : null,
                            r.totals.shadowingRecordings ? `Nhại ${formatNumber(r.totals.shadowingRecordings)}` : null,
                            r.totals.pronunciationChecks ? `PÂ ${formatNumber(r.totals.pronunciationChecks)}` : null,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </div>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="border-t border-slate-800 px-5 py-3 text-[11px] text-slate-500">
          CT: câu chính tả đúng hoàn toàn / số câu đã kiểm tra. ĐH: câu đọc hiểu đúng ngay lần chọn đầu / số câu đã làm. Nhại: số bản ghi nhại giọng. PÂ: số lần chấm phát âm.
          Hoạt động cuối được ghi lại tối đa 5 phút một lần.
        </p>
      </section>
    </div>
  );
}
