// ============================================================================
// AnalysisPage.tsx ── 家計分析（読取専用）
//
// 2026-12 UIレビューで画面構成を作り直した。主な方針:
//   - 共有口座は「生活費の支払い口座」なので、主役は「毎月いくら使ったか」
//     （使った額 = 前月の目標残高 − 今回の残高、financeAnalytics.ts 参照）
//   - 同じ情報（振込・残高・到達率）を3回見せていたのを1つのグラフに集約
//   - 比較は「前月・前年同月・12ヶ月平均」を「多い／少ない」の言葉で示す（▲▼は使わない）
//   - 数値の提示のみ。良し悪しの評価や助言はしない（要件）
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
  buildHighlights,
  buildAiSummaryInput,
  formatMonthJa,
  type MonthlyPoint,
} from './financeAnalytics'
import { BarChart } from './analytics/MiniCharts'

const AI_ENABLED = import.meta.env.VITE_ENABLE_AI_SUMMARY === 'true'
const CHART_MONTHS = 12

// ─── フォーマッタ ───────────────────────────────────────────────
const fmt = (n: number) => Number(n).toLocaleString('ja-JP')
const yen = (n: number) => `${fmt(n)}円`
const pct = (r: number) => `${Math.round(r * 100)}%`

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
function Compare({ label, base, current }: {
  label: string
  base: { caption: string; value: number | null } | null
  current: number | null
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
        {base === null ? '記録がありません'
          : base.value === null ? `${base.caption}: 算出できません`
          : `${base.caption}: ${yen(base.value)}`}
      </div>
    </div>
  )
}

/** 夫／妻の負担割合バー（表示名は PERSON_LABEL） */
function SplitBar({ p }: { p: MonthlyPoint }) {
  const total = p.transShota + p.transMiyu
  const wShota = total > 0 ? (p.transShota / total) * 100 : 50
  return (
    <div>
      <div className="flex h-2.5 rounded-full overflow-hidden" role="img"
        aria-label={`${PERSON_LABEL.shota} ${pct(p.shareShota)}、${PERSON_LABEL.miyu} ${pct(p.shareMiyu)}`}>
        <div style={{ width: `${wShota}%`, background: 'var(--shota)' }} />
        <div style={{ width: `${100 - wShota}%`, background: 'var(--miyu)' }} />
      </div>
      <div className="mt-2 grid grid-cols-2 gap-2 text-sm">
        <div>
          <span className="inline-block w-2.5 h-2.5 rounded-sm mr-1.5 align-middle" style={{ background: 'var(--shota)' }} />
          <span style={MUTED}>{PERSON_LABEL.shota}</span>
          <span className="font-mono font-semibold ml-2" style={TEXT}>{yen(p.transShota)}</span>
          <span className="text-xs ml-1" style={MUTED}>（{pct(p.shareShota)}）</span>
        </div>
        <div className="text-right">
          <span className="inline-block w-2.5 h-2.5 rounded-sm mr-1.5 align-middle" style={{ background: 'var(--miyu)' }} />
          <span style={MUTED}>{PERSON_LABEL.miyu}</span>
          <span className="font-mono font-semibold ml-2" style={TEXT}>{yen(p.transMiyu)}</span>
          <span className="text-xs ml-1" style={MUTED}>（{pct(p.shareMiyu)}）</span>
        </div>
      </div>
    </div>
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
      const status = error instanceof FunctionsHttpError ? (error.context as Response | undefined)?.status : undefined
      setAi({
        status: 'error',
        message: status === 404
          ? 'AIまとめは準備中です（サーバー側の設定がまだ完了していません）。'
          : 'AIまとめを作成できませんでした。少し時間をおいて、もう一度お試しください。',
        detail: payload?.error ?? error?.message ?? '応答が空でした',
      })
      return
    }
    setAi({ status: 'done', text: payload.summary })
  }

  return (
    <Card
      title="AIによる文章まとめ"
      sub="使った額の推移だけをAIに送り、2〜3文で説明します（給料・残高・名前は送りません）"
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
  const chartSlice = series.slice(-CHART_MONTHS)
  const chartMonths = chartSlice.map(p => p.month)
  const shortMonth = (ym: string) => `${Number(ym.split('-')[1])}月`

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
                ? `前回の補充（${shortMonth(s.prevPoint!.month)}）から今回までに、共有口座から出ていった額`
                : '前月の記録がないため計算できません'}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 mt-4">
              <Compare label="前月と比べて" current={latest.spent}
                base={s.prevPoint && { caption: formatMonthJa(s.prevPoint.month), value: s.prevPoint.spent }} />
              <Compare label="前年同月と比べて" current={latest.spent}
                base={s.yoyPoint && { caption: formatMonthJa(s.yoyPoint.month), value: s.yoyPoint.spent }} />
              <Compare label={stats.counted > 0 ? `${stats.counted}ヶ月平均と比べて` : '平均と比べて'} current={latest.spent}
                base={stats.avg !== null ? { caption: '平均', value: stats.avg } : null} />
            </div>
          </div>

          <div className="lg:pl-5 lg:border-l" style={{ borderColor: 'var(--border)' }}>
            <div className="text-sm" style={MUTED}>この月の振込（2人の合計）</div>
            <div className="text-2xl font-bold font-mono mt-1" style={TEXT}>
              {fmt(latest.transTotal)}<span className="text-base font-sans font-normal ml-1" style={MUTED}>円</span>
            </div>
            <div className="text-xs mt-1 mb-3" style={MUTED}>
              目標残高 {yen(latest.targetBalance)} − 現在残高 {yen(latest.currentBalance)}。手取りの比率で分担
            </div>
            <SplitBar p={latest} />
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
      <Card title="共有口座で使った額の推移" sub={`直近${chartSlice.length}ヶ月。破線は算出できた月の平均です`}>
        <BarChart
          months={chartMonths}
          series={[{ label: '使った額', color: 'var(--household)', values: chartSlice.map(p => p.spent) }]}
          reference={stats.avg !== null ? { value: stats.avg, label: '平均' } : null}
          nullText="算出できません（前月の記録なし）"
          ariaLabel={`共有口座で使った額の推移（直近${chartSlice.length}ヶ月）。平均 ${stats.avg !== null ? yen(stats.avg) : 'なし'}`}
        />
      </Card>

      {/* ③ 給料の推移 */}
      <Card title="給料（額面）の推移" sub={`直近${chartSlice.length}ヶ月。控除を引く前の金額です`}>
        <BarChart
          months={chartMonths}
          series={[
            { label: PERSON_LABEL.shota, color: 'var(--shota)', values: chartSlice.map(p => p.salaryShota) },
            { label: PERSON_LABEL.miyu, color: 'var(--miyu)', values: chartSlice.map(p => p.salaryMiyu) },
          ]}
          ariaLabel={`給料（額面）の推移（直近${chartSlice.length}ヶ月）。${PERSON_LABEL.shota}と${PERSON_LABEL.miyu}`}
        />
      </Card>

      {/* ④ 月ごとの記録 */}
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
          単位: 円。「—」は前月の記録がなく計算できない月です。「目標変更」の月は、振込合計 = 使った額 + 目標残高の増減 になります。
        </p>
      </section>

      {/* 注記 */}
      <p className="text-xs leading-relaxed" style={MUTED}>
        ※「使った額」は「前月の目標残高 − 今回の残高」で求めた推定値です。振込以外の入金（返金など）があった月は、実際より少なく表示されます。
        食費などの内訳は記録していないため、ここでは表示できません。
      </p>
    </div>
  )
}
