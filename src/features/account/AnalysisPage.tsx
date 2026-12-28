// ============================================================================
// AnalysisPage.tsx ── 家計分析（読取専用。DBへの書込・評価・助言はしない）
//
// 共有口座は「生活費の支払い口座」なので、主役は「毎月いくら使ったか」
//（使った額 = 前月の目標残高 − 今回の残高。計算は financeAnalytics.ts）。
// 比較は「多い／少ない」の言葉で示し、良し悪しの色分けはしない。
// 平均や最多・最少などの比較は、記録が3ヶ月分たまってから出す（少数月の比較は誤解を招くため）。
// ============================================================================
import { useEffect, useState } from 'react'
import { FunctionsHttpError } from '@supabase/supabase-js'
import { supabase } from '@/lib/supabase'
import { PERSON_LABEL } from '@/lib/people'
import type { AccountRecord } from '@/types'
import {
  toMonthlySeries,
  summarize,
  spendingStats,
  cushionStats,
  annualSummaries,
  buildHighlights,
  buildAiSummaryInput,
  formatMonthJa,
  findByMonth,
  recentMonthList,
  type MonthlyPoint,
} from './financeAnalytics'
import { BarChart } from './analytics/MiniCharts'

const AI_ENABLED = import.meta.env.VITE_ENABLE_AI_SUMMARY === 'true'
const CHART_MONTHS = 12
/** 平均・最多・最少などの比較を出すのに必要な月数（buildHighlights と同じ基準） */
const MIN_MONTHS_FOR_STATS = 3

// ─── フォーマッタ ───────────────────────────────────────────────
const fmt = (n: number) => Number(n).toLocaleString('ja-JP')
const yen = (n: number) => `${fmt(n)}円`
const pct = (r: number) => `${Math.round(r * 100)}%`
/** 手取り比など、小数1桁で揃えて表示（6 → 6.0%） */
const pct1 = (v: number) => `${v.toFixed(1)}%`
/** 'YYYY-MM' → 'M月' */
const monthOnly = (ym: string) => `${Number(ym.slice(5))}月`

const CARD: React.CSSProperties = { background: 'var(--surface)', border: '1px solid var(--border)' }
const MUTED: React.CSSProperties = { color: 'var(--muted)' }
const TEXT: React.CSSProperties = { color: 'var(--text)' }

// ─── 小物 ───────────────────────────────────────────────────────
function Card({ title, sub, action, children }: {
  title: React.ReactNode; sub?: React.ReactNode; action?: React.ReactNode; children: React.ReactNode
}) {
  return (
    <section className="rounded-xl" style={CARD}>
      <div className="px-4 sm:px-5 py-3.5 flex items-start justify-between gap-3" style={{ borderBottom: '1px solid var(--border)' }}>
        <div>
          <h2 className="text-base font-semibold" style={TEXT}>{title}</h2>
          {sub && <p className="text-xs mt-0.5" style={MUTED}>{sub}</p>}
        </div>
        {action}
      </div>
      <div className="p-4 sm:p-5">{children}</div>
    </section>
  )
}

/** 「前月より 2,000円 多い」形式の比較（評価色は付けない） */
function Compare({ label, base, current, emptyText = '記録がありません' }: {
  label: string
  base: { caption: string; value: number | null } | null
  current: number | null
  /** base が無いときの説明 */
  emptyText?: string
}) {
  const ok = base !== null && base.value !== null && current !== null
  const d = ok ? current - base.value! : 0
  return (
    <div className="rounded-lg px-3 py-2 sm:py-2.5 grid grid-cols-[1fr_auto] sm:block items-baseline gap-x-2" style={{ background: 'var(--subtle)' }}>
      <div className="text-xs" style={MUTED}>{label}</div>
      {ok ? (
        <div className="text-sm font-semibold sm:mt-0.5 text-right sm:text-left" style={TEXT}>
          {d === 0 ? '同じ' : <>{yen(Math.abs(d))} {d > 0 ? '多い' : '少ない'}</>}
        </div>
      ) : (
        <div className="text-sm font-semibold sm:mt-0.5 text-right sm:text-left" style={MUTED}>比較できません</div>
      )}
      <div className="col-span-2 text-xs sm:mt-0.5" style={MUTED}>
        {base === null ? emptyText
          : base.value === null ? `${base.caption}: 算出できません`
          : `${base.caption}: ${yen(base.value)}`}
      </div>
    </div>
  )
}

/** 夫／妻の負担割合バー（表示名は PERSON_LABEL）。share を省略すると金額の比で表示 */
function SplitBar({ shota, miyu, shareShota, shareMiyu }: {
  shota: number; miyu: number; shareShota?: number; shareMiyu?: number
}) {
  const total = shota + miyu
  const rShota = shareShota ?? (total > 0 ? shota / total : 0.5)
  const rMiyu = shareMiyu ?? (total > 0 ? miyu / total : 0.5)
  const wShota = total > 0 ? (shota / total) * 100 : 50
  return (
    <div>
      <div className="flex h-2.5 rounded-full overflow-hidden" role="img"
        aria-label={`${PERSON_LABEL.shota} ${pct(rShota)}、${PERSON_LABEL.miyu} ${pct(rMiyu)}`}>
        <div style={{ width: `${wShota}%`, background: 'var(--shota)' }} />
        <div style={{ width: `${100 - wShota}%`, background: 'var(--miyu)' }} />
      </div>
      <div className="mt-2 grid grid-cols-2 gap-2 text-sm">
        <div>
          <span className="inline-block w-2.5 h-2.5 rounded-sm mr-1.5 align-middle" style={{ background: 'var(--shota)' }} />
          <span style={MUTED}>{PERSON_LABEL.shota}</span>
          <span className="font-mono font-semibold ml-2" style={TEXT}>{yen(shota)}</span>
          <span className="text-xs ml-1" style={MUTED}>（{pct(rShota)}）</span>
        </div>
        <div className="text-right">
          <span className="inline-block w-2.5 h-2.5 rounded-sm mr-1.5 align-middle" style={{ background: 'var(--miyu)' }} />
          <span style={MUTED}>{PERSON_LABEL.miyu}</span>
          <span className="font-mono font-semibold ml-2" style={TEXT}>{yen(miyu)}</span>
          <span className="text-xs ml-1" style={MUTED}>（{pct(rMiyu)}）</span>
        </div>
      </div>
    </div>
  )
}

/** 小さな数値タイル */
function Stat({ label, value, foot }: { label: string; value: React.ReactNode; foot?: React.ReactNode }) {
  return (
    <div className="rounded-lg px-3 py-2.5" style={{ background: 'var(--subtle)' }}>
      <div className="text-xs" style={MUTED}>{label}</div>
      <div className="text-lg font-bold font-mono mt-0.5" style={TEXT}>{value}</div>
      {foot && <div className="text-xs mt-0.5" style={MUTED}>{foot}</div>}
    </div>
  )
}

/** 目標残高を100%とした残りの割合バー */
function Meter({ pct: p }: { pct: number | null }) {
  const w = p === null ? 0 : Math.max(0, Math.min(100, p))
  return (
    <div className="h-2 rounded-full overflow-hidden mt-1.5" style={{ background: 'var(--subtle)' }} aria-hidden>
      <div className="h-full rounded-full" style={{ width: `${w}%`, background: 'var(--household)' }} />
    </div>
  )
}


// ─── 年間まとめ ─────────────────────────────────────────────────
function AnnualCard({ series }: { series: MonthlyPoint[] }) {
  const years = annualSummaries(series)
  const [selected, setSelected] = useState<string | null>(null)
  if (years.length === 0) return null
  const a = years.find(y => y.year === selected) ?? years[years.length - 1]
  const prev = years.find(y => y.year === String(Number(a.year) - 1)) ?? null
  const range = a.firstMonth === a.lastMonth ? monthOnly(a.firstMonth) : `${monthOnly(a.firstMonth)}〜${monthOnly(a.lastMonth)}`

  return (
    <Card
      title="年間まとめ"
      sub={`${a.year}年${range}の記録（${a.months}ヶ月分）`}
      action={years.length > 3 ? (
        <select aria-label="表示する年" value={a.year} onChange={e => setSelected(e.target.value)}
          className="shrink-0 min-h-[40px] px-2 text-sm rounded-lg" style={{ background: 'var(--subtle)', ...TEXT }}>
          {years.map(y => <option key={y.year} value={y.year}>{y.year}年</option>)}
        </select>
      ) : years.length > 1 && (
        <div role="group" aria-label="表示する年" className="flex shrink-0 rounded-lg p-0.5" style={{ background: 'var(--subtle)' }}>
          {years.map(y => {
            const on = y.year === a.year
            return (
              <button key={y.year} onClick={() => setSelected(y.year)} aria-pressed={on}
                className="min-h-[40px] px-3 text-sm rounded-md transition-colors"
                style={on ? { background: 'var(--surface)', color: 'var(--text)', fontWeight: 600, boxShadow: '0 1px 2px rgba(0,0,0,.08)' } : MUTED}>
                {y.year}年
              </button>
            )
          })}
        </div>
      )}
    >
      {a.spentMonths === 0 || a.spentAvg === null || !a.max || !a.min ? (
        <p className="text-sm" style={MUTED}>この年は、使った額を算出できる月がありません（前月の記録が必要です）。</p>
      ) : (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
          <Stat label="使った額の合計" value={yen(a.spentTotal)}
            foot={`算出できた${a.spentMonths}ヶ月分${a.spentPctOfIncome !== null ? `・手取りの${pct1(a.spentPctOfIncome)}` : ''}`} />
          <Stat label="月平均" value={yen(a.spentAvg)} />
          <Stat label="最も多かった月" value={yen(a.max.value)} foot={formatMonthJa(a.max.month)} />
          <Stat label="最も少なかった月" value={yen(a.min.value)} foot={formatMonthJa(a.min.month)} />
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 mt-4">
        <div>
          <div className="text-sm" style={MUTED}>2人が振り込んだ合計（{a.months}ヶ月分）</div>
          <div className="text-xl font-bold font-mono mt-0.5 mb-2" style={TEXT}>{yen(a.transShota + a.transMiyu)}</div>
          <SplitBar shota={a.transShota} miyu={a.transMiyu} />
        </div>
        {prev && prev.spentAvg !== null && a.spentAvg !== null && (
          <div className="self-start">
            <Compare label="前年と比べて（使った額の月平均）" current={a.spentAvg}
              base={{ caption: `${prev.year}年の月平均（${prev.spentMonths}ヶ月分）`, value: prev.spentAvg }} />
          </div>
        )}
      </div>
    </Card>
  )
}

// ─── 口座の余裕（補充前の残り） ─────────────────────────────────
function CushionCard({ series, windowSize }: { series: MonthlyPoint[]; windowSize: number }) {
  const c = cushionStats(series, windowSize)
  if (!c.latest) return null
  const rows: { label: string; p: NonNullable<typeof c.latest> }[] = [
    { label: `${formatMonthJa(c.latest.month)}（最新）`, p: c.latest },
  ]
  const enough = c.counted >= MIN_MONTHS_FOR_STATS
  const latestIsMin = enough && c.min?.month === c.latest.month
  if (enough && c.min && !latestIsMin) {
    rows.push({ label: `直近${c.counted}ヶ月分で残りの割合が最も小さかった月（${formatMonthJa(c.min.month)}）`, p: c.min })
  }

  return (
    <Card title="口座の余裕" sub="補充する直前に共有口座に残っていた額です。バーは前回補充した直後の残高（その時の目標残高）を100%とした割合です">
      <div className="space-y-4">
        {rows.map(({ label, p }) => (
          <div key={label}>
            <div className="flex flex-wrap items-baseline justify-between gap-x-3">
              <span className="text-sm" style={MUTED}>{label}</span>
              <span className="text-sm">
                <span className="font-mono font-semibold" style={TEXT}>{yen(p.value)}</span>
                {p.pct !== null && <span className="ml-1.5" style={MUTED}>目標の{Math.round(p.pct)}%</span>}
              </span>
            </div>
            <Meter pct={p.pct} />
          </div>
        ))}
      </div>
      {enough && (
        <p className="text-sm mt-4" style={TEXT}>
          {latestIsMin && `最新の${monthOnly(c.latest.month)}が、直近${c.counted}ヶ月分で最も残りの割合が小さい月でした。`}
          {c.avgPct !== null && `直近${c.counted}ヶ月分の平均では、目標の${Math.round(c.avgPct)}%が残っていました。`}
        </p>
      )}
    </Card>
  )
}

// ─── AI要約（任意機能: VITE_ENABLE_AI_SUMMARY=true のときだけ表示） ───
type AiState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'done'; text: string }
  | { status: 'error'; message: string; detail: string }

function AiSummaryCard({ records }: { records: AccountRecord[] }) {
  const [ai, setAi] = useState<AiState>({ status: 'idle' })

  const run = async () => {
    const input = buildAiSummaryInput(records)
    if (!input) return
    setAi({ status: 'loading' })
    const { data, error } = await supabase.functions.invoke('finance-summary', { body: { input } })
    const payload = data as { summary?: string; error?: string } | null
    if (error || payload?.error || !payload?.summary) {
      const res = error instanceof FunctionsHttpError ? (error.context as Response | undefined) : undefined
      const status = res?.status
      // 2xx 以外では data が null になるので、サーバーのエラー文は Response 本体から読む
      const serverError = res ? await res.json().then((b: { error?: string }) => b?.error, () => undefined) : undefined
      setAi({
        status: 'error',
        message: status === 404
          ? 'AIまとめは準備中です（サーバー側の設定がまだ完了していません）。'
          : status === 401
            ? 'ログインの有効期限が切れた可能性があります。ログインし直してから、もう一度お試しください。'
            : 'AIまとめを作成できませんでした。少し時間をおいて、もう一度お試しください。',
        detail: serverError ?? payload?.error ?? error?.message ?? '応答が空でした',
      })
      return
    }
    setAi({ status: 'done', text: payload.summary })
  }

  return (
    <Card
      title="AIによる文章まとめ"
      sub="直近12ヶ月の金額（使った額・残り・給料・振込）をAIに送り、2〜4文で説明します（名前や控除のメモは送りません）"
      action={
        <button
          onClick={() => void run()}
          disabled={ai.status === 'loading'}
          className="shrink-0 text-sm font-semibold px-3 py-1.5 rounded-lg text-white transition-opacity hover:opacity-90 disabled:opacity-50"
          style={{ background: 'var(--household)' }}
        >
          {ai.status === 'loading' ? '作成中...' : ai.status === 'idle' ? 'まとめを作る' : 'もう一度作る'}
        </button>
      }
    >
      {ai.status === 'idle' && <p className="text-sm" style={MUTED}>ボタンを押すと、数値の事実だけを文章にまとめます（助言や評価はしません）。</p>}
      {ai.status === 'loading' && (
        <div className="flex items-center gap-2 text-sm" style={MUTED}>
          <span className="w-4 h-4 rounded-full border-2 animate-spin" style={{ borderColor: 'var(--household)', borderTopColor: 'transparent' }} />
          作成しています...
        </div>
      )}
      {ai.status === 'done' && <p className="text-sm leading-relaxed whitespace-pre-line" style={TEXT}>{ai.text}</p>}
      {ai.status === 'error' && (
        <div className="text-sm rounded-lg p-3" style={{ background: 'var(--subtle)', ...TEXT }}>
          {ai.message}
          <details className="mt-1 text-xs" style={MUTED}>
            <summary className="cursor-pointer">詳細</summary>
            {ai.detail}
          </details>
        </div>
      )}
    </Card>
  )
}

// ─── ページ ─────────────────────────────────────────────────────
type LoadState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; records: AccountRecord[] }

export default function AnalysisPage() {
  const [load, setLoad] = useState<LoadState>({ status: 'loading' })
  const [reloadKey, setReloadKey] = useState(0)

  useEffect(() => {
    let cancelled = false
    void (async () => {
      const { data, error } = await supabase.from('account_records').select('*').order('month')
      if (cancelled) return
      setLoad(error
        ? { status: 'error', message: error.message }
        : { status: 'ready', records: (data as AccountRecord[] | null) ?? [] })
    })()
    return () => { cancelled = true }
  }, [reloadKey])

  const retry = () => {
    setLoad({ status: 'loading' })
    setReloadKey(k => k + 1)
  }

  const records = load.status === 'ready' ? load.records : []
  const series = toMonthlySeries(records)
  const s = summarize(series)

  const header = (
    <div className="mb-1">
      <h1 className="text-xl font-bold" style={TEXT}>家計分析</h1>
      <p className="text-sm mt-0.5" style={MUTED}>
        生活費の共有口座で、毎月いくら使ったかを振り返ります
        {s.first && s.latest && (
          <span className="block sm:inline sm:ml-2 text-xs">
            記録: {formatMonthJa(s.first.month)}〜{formatMonthJa(s.latest.month)}（{s.count}ヶ月分）
          </span>
        )}
      </p>
    </div>
  )

  if (load.status === 'loading') {
    return (
      <div className="space-y-4">
        {header}
        <div className="rounded-xl py-16 text-center text-sm" style={{ ...CARD, ...MUTED }}>読み込み中...</div>
      </div>
    )
  }

  if (load.status === 'error') {
    return (
      <div className="space-y-4">
        {header}
        <div className="rounded-xl py-12 px-4 text-center" style={CARD}>
          <div className="text-sm font-semibold" style={TEXT}>記録を読み込めませんでした</div>
          <div className="text-sm mt-1" style={MUTED}>通信状況を確認して、もう一度お試しください。</div>
          <button onClick={retry} className="mt-4 text-sm font-semibold px-4 py-2 rounded-lg text-white"
            style={{ background: 'var(--household)' }}>再読み込み</button>
          <div className="text-xs mt-3" style={MUTED}>詳細: {load.message}</div>
        </div>
      </div>
    )
  }

  if (!s.latest) {
    return (
      <div className="space-y-4">
        {header}
        <div className="rounded-xl py-16 px-4 text-center" style={CARD}>
          <div className="text-sm" style={TEXT}>分析できる記録がまだありません</div>
          <div className="text-sm mt-1" style={MUTED}>「振込額計算」で月の振込額を確定すると、ここに推移が表示されます。</div>
        </div>
      </div>
    )
  }

  const latest = s.latest
  const stats = spendingStats(series, CHART_MONTHS)
  const highlights = buildHighlights(series, CHART_MONTHS)
  // グラフは暦の直近12ヶ月。記録の無い月も欠けたまま表示する（詰めると期間を誤解するため）
  const chartMonths = recentMonthList(series, CHART_MONTHS)
  const chartPoints = chartMonths.map(m => findByMonth(series, m))
  const spentNullText = (i: number) => chartPoints[i] ? '算出できません（前月の記録なし）' : '記録なし'

  return (
    <div className="space-y-4">
      {header}

      {/* ① 今月のまとめ */}
      <Card title={`${formatMonthJa(latest.month)}のまとめ`}>
        <div className="grid gap-5 lg:grid-cols-[1.1fr_1fr]">
          <div>
            <div className="text-sm" style={MUTED}>共有口座で使った額（推定）</div>
            {latest.spent !== null ? (
              <div className="text-3xl font-bold font-mono mt-1" style={TEXT}>
                {fmt(latest.spent)}<span className="text-base font-sans font-normal ml-1" style={MUTED}>円</span>
              </div>
            ) : (
              <div className="text-xl font-bold mt-1" style={MUTED}>算出できません</div>
            )}
            <div className="text-xs mt-1" style={MUTED}>
              {latest.spent !== null
                ? `前回の補充（${monthOnly(s.prevPoint!.month)}）から今回までに、共有口座から出ていった額`
                : '前月の記録がないため計算できません'}
            </div>
            {latest.spentPctOfIncome !== null && (
              <div className="text-sm mt-2" style={TEXT}>
                2人の手取り（{yen(latest.salaryTotal)}）の <span className="font-semibold">{pct1(latest.spentPctOfIncome)}</span>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 mt-4">
              <Compare label="前月と比べて" current={latest.spent}
                base={s.prevPoint && { caption: formatMonthJa(s.prevPoint.month), value: s.prevPoint.spent }} />
              <Compare label="前年同月と比べて" current={latest.spent}
                base={s.yoyPoint && { caption: formatMonthJa(s.yoyPoint.month), value: s.yoyPoint.spent }} />
              <Compare label={stats.counted >= MIN_MONTHS_FOR_STATS ? `${stats.counted}ヶ月分の平均と比べて` : '平均と比べて'} current={latest.spent}
                base={stats.counted >= MIN_MONTHS_FOR_STATS && stats.avg !== null ? { caption: '平均', value: stats.avg } : null}
                emptyText={`記録が${MIN_MONTHS_FOR_STATS}ヶ月分たまると表示されます`} />
            </div>
          </div>

          <div className="lg:pl-5 lg:border-l" style={{ borderColor: 'var(--border)' }}>
            <div className="text-sm" style={MUTED}>この月の振込（2人の合計）</div>
            <div className="text-2xl font-bold font-mono mt-1" style={TEXT}>
              {fmt(latest.transTotal)}<span className="text-base font-sans font-normal ml-1" style={MUTED}>円</span>
            </div>
            <div className="text-xs mt-1 mb-3" style={MUTED}>
              目標残高 {yen(latest.targetBalance)} − 補充前の残り {yen(latest.currentBalance)}。手取りから手当を除いた額の比率で分担
            </div>
            <SplitBar shota={latest.transShota} miyu={latest.transMiyu} shareShota={latest.shareShota} shareMiyu={latest.shareMiyu} />
          </div>
        </div>

        {highlights.length > 0 && (
          <div className="mt-5 pt-4" style={{ borderTop: '1px solid var(--border)' }}>
            <div className="text-sm font-semibold mb-1.5" style={TEXT}>ポイント</div>
            <ul className="space-y-1">
              {highlights.map(h => (
                <li key={h} className="text-sm leading-relaxed pl-4 relative" style={TEXT}>
                  <span className="absolute left-0 top-[0.6em] w-1.5 h-1.5 rounded-full" style={{ background: 'var(--household)' }} />
                  {h}
                </li>
              ))}
            </ul>
          </div>
        )}
      </Card>

      {AI_ENABLED && <AiSummaryCard records={records} />}

      {/* ② 使った額の推移 */}
      <Card title="共有口座で使った額の推移" sub={`直近${chartMonths.length}ヶ月。破線は算出できた月の平均です`}>
        <BarChart
          months={chartMonths}
          series={[{ label: '使った額', color: 'var(--household)', values: chartPoints.map(p => p?.spent ?? null) }]}
          reference={stats.counted >= MIN_MONTHS_FOR_STATS && stats.avg !== null ? { value: stats.avg, label: '平均' } : null}
          nullText={spentNullText}
          ariaLabel={`共有口座で使った額の推移（直近${chartMonths.length}ヶ月）。平均 ${stats.avg !== null ? yen(stats.avg) : 'なし'}`}
        />
      </Card>

      {/* ③ 年間まとめ */}
      <AnnualCard series={series} />

      {/* ④ 口座の余裕 */}
      <CushionCard series={series} windowSize={CHART_MONTHS} />

      {/* ⑤ 給料の推移 */}
      <Card title="給料（手取り）の推移" sub={`直近${chartMonths.length}ヶ月。口座に振り込まれた給料です`}>
        <BarChart
          months={chartMonths}
          series={[
            { label: PERSON_LABEL.shota, color: 'var(--shota)', values: chartPoints.map(p => p?.salaryShota ?? null) },
            { label: PERSON_LABEL.miyu, color: 'var(--miyu)', values: chartPoints.map(p => p?.salaryMiyu ?? null) },
          ]}
          ariaLabel={`給料（手取り）の推移（直近${chartMonths.length}ヶ月）。${PERSON_LABEL.shota}と${PERSON_LABEL.miyu}`}
        />
      </Card>

      {/* ⑥ 月ごとの記録 */}
      <section className="rounded-xl overflow-hidden" style={CARD}>
        <div className="px-4 sm:px-5 py-3.5" style={{ borderBottom: '1px solid var(--border)' }}>
          <h2 className="text-base font-semibold" style={TEXT}>月ごとの記録</h2>
          <p className="text-xs mt-0.5" style={MUTED}>新しい順。画面が広いと振込の内訳と給料も表示されます</p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr style={{ background: 'var(--subtle)', borderBottom: '1px solid var(--border)' }}>
                <th scope="col" className="px-4 py-2.5 text-xs font-semibold text-left whitespace-nowrap" style={MUTED}>年月</th>
                <th scope="col" className="px-4 py-2.5 text-xs font-semibold text-right whitespace-nowrap" style={MUTED}>使った額</th>
                <th scope="col" className="hidden sm:table-cell px-4 py-2.5 text-xs font-semibold text-right whitespace-nowrap" style={MUTED}>手取り比</th>
                <th scope="col" className="px-4 py-2.5 text-xs font-semibold text-right whitespace-nowrap" style={MUTED}>振込合計</th>
                <th scope="col" className="hidden sm:table-cell px-4 py-2.5 text-xs font-semibold text-right whitespace-nowrap" style={MUTED}>{PERSON_LABEL.shota}の振込</th>
                <th scope="col" className="hidden sm:table-cell px-4 py-2.5 text-xs font-semibold text-right whitespace-nowrap" style={MUTED}>{PERSON_LABEL.miyu}の振込</th>
                <th scope="col" className="hidden md:table-cell px-4 py-2.5 text-xs font-semibold text-right whitespace-nowrap" style={MUTED}>給料合計</th>
                <th scope="col" className="hidden md:table-cell px-4 py-2.5 text-xs font-semibold text-right whitespace-nowrap" style={MUTED}>控除合計</th>
              </tr>
            </thead>
            <tbody>
              {[...series].reverse().map((p, i, arr) => {
                const num = 'px-4 py-2.5 font-mono text-right whitespace-nowrap'
                return (
                  <tr key={p.month} style={{ borderBottom: i < arr.length - 1 ? '1px solid var(--border)' : undefined }}>
                    <th scope="row" className="px-4 py-2.5 text-left font-normal whitespace-nowrap" style={TEXT}>
                      {formatMonthJa(p.month)}
                      {p.targetChange !== 0 && (
                        <span className="ml-1.5 text-xs px-1.5 py-0.5 rounded" style={{ background: 'var(--subtle)', ...MUTED }}
                          title={`目標残高を ${yen(p.targetBalance - p.targetChange)} → ${yen(p.targetBalance)} に変更`}>
                          目標変更
                        </span>
                      )}
                    </th>
                    <td className={num} style={p.spent === null ? MUTED : { ...TEXT, fontWeight: 600 }}>
                      {p.spent === null ? '—' : fmt(p.spent)}
                    </td>
                    <td className={`hidden sm:table-cell ${num}`} style={MUTED}>{p.spentPctOfIncome === null ? '—' : pct1(p.spentPctOfIncome)}</td>
                    <td className={num} style={TEXT}>{fmt(p.transTotal)}</td>
                    <td className={`hidden sm:table-cell ${num}`} style={MUTED}>{fmt(p.transShota)}</td>
                    <td className={`hidden sm:table-cell ${num}`} style={MUTED}>{fmt(p.transMiyu)}</td>
                    <td className={`hidden md:table-cell ${num}`} style={MUTED}>{fmt(p.salaryTotal)}</td>
                    <td className={`hidden md:table-cell ${num}`} style={MUTED}>{fmt(p.deductTotal)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        <p className="px-4 sm:px-5 py-3 text-xs" style={{ ...MUTED, borderTop: '1px solid var(--border)' }}>
          単位: 円。「—」は前月の記録がなく計算できない月です。「手取り比」は使った額 ÷ 2人の給料（手取り）の合計です。「目標変更」の月は、振込合計 = 使った額 + 目標残高の増減 になります。
        </p>
      </section>

      {/* 注記 */}
      <p className="text-xs leading-relaxed" style={MUTED}>
        ※「使った額」は「前月の目標残高 − 今回の残高」で求めた推定値です。振込以外の入金（返金など）があった月は、実際より少なく表示されます。
        「手取りの◯%」は、使った額をその月に記録した2人の給料（手取り）の合計で割ったものです。ボーナスの月は給料が増えるため小さく出ます。
        食費などの内訳は記録していないため、ここでは表示できません。
      </p>
    </div>
  )
}
