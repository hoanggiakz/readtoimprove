import Link from "next/link";
import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { ArrowLeft, BookOpen, Clock, Dumbbell, ExternalLink, Mic, Search, Volume2 } from "lucide-react";
import { requireAdmin } from "@/lib/security";
import { getUserActivity } from "@/lib/admin/activity";
import {
  DEFAULT_PERIOD,
  formatAgo,
  formatDate,
  formatDateTime,
  formatDayShort,
  formatDuration,
  formatNumber,
  loginMethodLabel,
  parsePeriod,
} from "@/lib/admin/activity-stats";
import { DailyBarChart, Num, PeriodTabs, StatTile } from "@/components/admin/activity-ui";

export const metadata: Metadata = { title: "Hoạt động tài khoản" };

const BASE = "/secure-console-x7/activity";

function withDays(path: string, days: number) {
  return days === DEFAULT_PERIOD ? path : `${path}?days=${days}`;
}

function InfoRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex justify-between gap-3 border-b border-slate-800/70 py-1.5 last:border-0">
      <dt className="text-slate-400">{label}</dt>
      <dd className="text-right text-slate-200">{children}</dd>
    </div>
  );
}

export default async function AdminUserActivityPage({
  params,
  searchParams,
}: {
  params: Promise<{ userId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireAdmin();
  const [{ userId }, query] = await Promise.all([params, searchParams]);
  const period = parsePeriod(query.days);
  const now = new Date();

  const data = await getUserActivity(userId, period, now);
  if (!data) notFound();
  const { user, counts, totals: t } = data;
  const completed = data.articles.filter((a) => a.completed).length;
  const signIn = [user.hasPassword ? "Mật khẩu" : null, user.hasGoogle ? "Google" : null].filter(Boolean).join(", ");

  return (
    <div className="space-y-6">
      <Link
        href={withDays(BASE, period)}
        className="inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-slate-200"
      >
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden /> Tất cả tài khoản
      </Link>

      <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-bold text-slate-100">{user.name}</h1>
            {user.role === "ADMIN" ? (
              <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[11px] text-amber-300">Admin</span>
            ) : null}
            {!user.isActive ? (
              <span className="rounded bg-rose-500/15 px-1.5 py-0.5 text-[11px] text-rose-300">Đã khóa</span>
            ) : null}
          </div>
          <p className="text-xs text-slate-400">{user.email}</p>
        </div>
        <PeriodTabs period={period} hrefFor={(p) => withDays(`${BASE}/${user.id}`, p)} />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <section className="rounded-xl border border-slate-800 bg-slate-900/40 p-5 text-xs">
          <h2 className="mb-2 text-sm font-semibold text-slate-200">Tài khoản</h2>
          <dl>
            <InfoRow label="Hoạt động cuối">
              {formatAgo(user.lastActiveAt, now)}
              {user.lastActiveAt ? <div className="text-[11px] text-slate-500">{formatDateTime(user.lastActiveAt)}</div> : null}
            </InfoRow>
            <InfoRow label="Đăng nhập cuối">
              {formatAgo(user.lastLoginAt, now)}
              {user.lastLoginAt ? (
                <div className="text-[11px] text-slate-500">
                  {formatDateTime(user.lastLoginAt)}
                  {user.lastLoginMethod ? ` · ${loginMethodLabel(user.lastLoginMethod)}` : ""}
                </div>
              ) : null}
            </InfoRow>
            <InfoRow label="Ngày tạo">{formatDate(user.createdAt)}</InfoRow>
            <InfoRow label="Cách đăng nhập">{signIn || "–"}</InfoRow>
            <InfoRow label="Email đã xác minh">{user.emailVerified ? "Có" : "Chưa"}</InfoRow>
            <InfoRow label="Trình độ đã chọn">{user.vocabLevel ?? "–"}</InfoRow>
            <InfoRow label="Mục tiêu mỗi tuần">
              {user.weeklyArticleGoal ? `${user.weeklyArticleGoal} bài` : "–"}
            </InfoRow>
          </dl>
        </section>

        <section className="rounded-xl border border-slate-800 bg-slate-900/40 p-5 text-xs lg:col-span-2">
          <h2 className="mb-2 text-sm font-semibold text-slate-200">Từ trước đến nay</h2>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              { label: "Bài đã đọc", value: counts.articlesEver },
              { label: "Từ đã lưu", value: counts.savedTotal, sub: `${formatNumber(counts.mastered)} đã thuộc` },
              { label: "Từ đã biết", value: counts.knownWords },
              { label: "Bài yêu thích", value: counts.favorites },
            ].map((s) => (
              <div key={s.label} className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
                <p className="text-[11px] text-slate-400">{s.label}</p>
                <p className="text-xl font-bold text-slate-100 tabular-nums">{formatNumber(s.value)}</p>
                {s.sub ? <p className="text-[11px] text-slate-500">{s.sub}</p> : null}
              </div>
            ))}
          </div>
        </section>
      </div>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-6">
        <StatTile label="Thời gian đọc" icon={Clock} value={formatDuration(t.readingSeconds)} sub={`${period} ngày qua`} />
        <StatTile
          label="Bài đã mở"
          icon={BookOpen}
          value={formatNumber(data.articles.length)}
          sub={`${formatNumber(completed)} bài đọc xong`}
        />
        <StatTile
          label="Tra từ"
          icon={Search}
          value={formatNumber(t.wordLookups)}
          sub={`${formatNumber(t.wordPageViews)} lần mở trang từ`}
        />
        <StatTile label="Đọc to" icon={Volume2} value={formatNumber(t.readAloudPlays)} sub="Lần bấm nghe" />
        <StatTile
          label="Chính tả & đọc hiểu"
          icon={Dumbbell}
          value={formatNumber(t.dictationChecks + t.quizAnswers)}
          sub={`Chính tả ${formatNumber(t.dictationCorrect)}/${formatNumber(t.dictationChecks)} · Đọc hiểu ${formatNumber(t.quizCorrect)}/${formatNumber(t.quizAnswers)} đúng`}
        />
        <StatTile
          label="Nhại & phát âm"
          icon={Mic}
          value={formatNumber(t.shadowingRecordings + t.pronunciationChecks)}
          sub={`Nhại ${formatNumber(t.shadowingRecordings)} · Chấm ${formatNumber(t.pronunciationChecks)}`}
        />
      </div>

      <DailyBarChart
        title="Phút đọc mỗi ngày"
        points={data.readingMinutesByDay}
        format={(v) => `${formatNumber(v)} phút`}
        total={`Tổng ${formatDuration(t.readingSeconds)}`}
        emptyText="Chưa có thời gian đọc nào trong kỳ này."
      />

      <div className="grid gap-4 lg:grid-cols-3">
        <section className="rounded-xl border border-slate-800 bg-slate-900/40 lg:col-span-2">
          <h2 className="px-5 py-4 text-sm font-semibold text-slate-200">Bài đã đọc trong kỳ</h2>
          {data.articles.length === 0 ? (
            <p className="px-5 pb-5 text-xs text-slate-500">Chưa mở bài nào trong {period} ngày qua.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-y border-slate-800 bg-slate-900/60 text-slate-400">
                  <tr>
                    <th scope="col" className="px-3 py-2 font-medium">Bài</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium whitespace-nowrap">Thời gian</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium whitespace-nowrap">Tiến độ</th>
                    <th scope="col" className="px-3 py-2 text-right font-medium whitespace-nowrap">Lần cuối</th>
                  </tr>
                </thead>
                <tbody>
                  {data.articles.map((a) => (
                    <tr key={a.articleId} className="border-b border-slate-800/70 last:border-0">
                      <td className="px-3 py-2">
                        <a
                          href={`/articles/${a.slug}`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-start gap-1 text-slate-200 hover:text-emerald-400"
                        >
                          <span className="line-clamp-2">{a.titleVi}</span>
                          <ExternalLink className="mt-0.5 h-3 w-3 shrink-0 text-slate-500" aria-hidden />
                        </a>
                      </td>
                      <td className="px-3 py-2 text-right whitespace-nowrap">
                        <Num value={a.seconds}>{formatDuration(a.seconds)}</Num>
                      </td>
                      <td className="px-3 py-2 text-right whitespace-nowrap">
                        {a.completed ? (
                          <span className="text-emerald-400">Xong</span>
                        ) : a.readPercentage !== null ? (
                          <span className="text-slate-300 tabular-nums">{a.readPercentage}%</span>
                        ) : (
                          <span className="text-slate-600">–</span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right whitespace-nowrap text-slate-400">
                        {a.lastReadAt ? formatAgo(a.lastReadAt, now) : "–"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="rounded-xl border border-slate-800 bg-slate-900/40">
          <h2 className="px-5 py-4 text-sm font-semibold text-slate-200">Từ lưu gần đây</h2>
          {data.recentSaved.length === 0 ? (
            <p className="px-5 pb-5 text-xs text-slate-500">Chưa lưu từ nào.</p>
          ) : (
            <ul className="divide-y divide-slate-800/70 border-t border-slate-800 text-xs">
              {data.recentSaved.map((w) => (
                <li key={w.id} className="flex items-start justify-between gap-3 px-5 py-2">
                  <div className="min-w-0">
                    <p className="font-medium text-slate-100">
                      {w.word} <span className="text-[10px] font-normal text-slate-500">{w.cefrLevel}</span>
                    </p>
                    <p className="truncate text-slate-400">{w.meaningVi}</p>
                  </div>
                  <div className="shrink-0 text-right text-[11px] text-slate-500">
                    {formatAgo(w.savedAt, now)}
                    {w.isMastered ? <div className="text-emerald-400">Đã thuộc</div> : null}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <section className="rounded-xl border border-slate-800 bg-slate-900/40">
        <h2 className="px-5 py-4 text-sm font-semibold text-slate-200">Theo ngày</h2>
        {data.dayRows.length === 0 ? (
          <p className="px-5 pb-5 text-xs text-slate-500">Chưa có hoạt động nào được ghi trong {period} ngày qua.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-y border-slate-800 bg-slate-900/60 text-slate-400">
                <tr>
                  {["Ngày", "Thời gian đọc", "Tra từ", "Trang từ", "Đọc to", "Chính tả", "Đọc hiểu", "Nhại", "Phát âm"].map((h, i) => (
                    <th key={h} scope="col" className={`px-3 py-2 font-medium whitespace-nowrap ${i ? "text-right" : ""}`}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.dayRows.map((d) => (
                  <tr key={d.day} className="border-b border-slate-800/70 last:border-0">
                    <td className="px-3 py-2 text-slate-300">{formatDayShort(d.day)}</td>
                    <td className="px-3 py-2 text-right">
                      <Num value={d.readingSeconds}>{formatDuration(d.readingSeconds)}</Num>
                    </td>
                    <td className="px-3 py-2 text-right"><Num value={d.wordLookups} /></td>
                    <td className="px-3 py-2 text-right"><Num value={d.wordPageViews} /></td>
                    <td className="px-3 py-2 text-right"><Num value={d.readAloudPlays} /></td>
                    <td className="px-3 py-2 text-right">
                      <Num value={d.dictationChecks}>
                        {formatNumber(d.dictationCorrect)}/{formatNumber(d.dictationChecks)}
                      </Num>
                    </td>
                    <td className="px-3 py-2 text-right">
                      <Num value={d.quizAnswers}>
                        {formatNumber(d.quizCorrect)}/{formatNumber(d.quizAnswers)}
                      </Num>
                    </td>
                    <td className="px-3 py-2 text-right"><Num value={d.shadowingRecordings} /></td>
                    <td className="px-3 py-2 text-right"><Num value={d.pronunciationChecks} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="border-t border-slate-800 px-5 py-3 text-[11px] text-slate-500">
          Chính tả: câu đúng hoàn toàn / số câu đã kiểm tra. Đọc hiểu: câu đúng ngay lần chọn đầu / số câu đã làm. Ngày tính theo giờ
          Việt Nam.
        </p>
      </section>
    </div>
  );
}
