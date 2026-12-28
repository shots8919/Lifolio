// ============================================================================
// financeAnalytics.ts ── 家計分析の集計ロジック（読取専用・純粋関数）
//
// account_records（確定済みの月次記録）だけを入力に、推移・月次比較を算出する。
// DBへの書込や推測・自動修正は一切行わない（要件: 読取専用の数値提示）。
// ⚠ 保護対象の振込計算(transferCalc)には依存しない。ここは派生的な「分析」レイヤ。
//
// 共有口座の運用（2026-12 ユーザー確認）:
//   共有口座は「生活費の支払い口座」。毎月「目標残高 − 現在残高」を2人で振り込み、
//   目標残高まで補充する。よって
//     使った額（推定） = 前月の目標残高 − 今回の残高
//   となる（前回の補充から今回までに共有口座から出ていった額）。
// 「給料」は手取り（口座に振り込まれた額）を入力している（2026-12-28 ユーザー確認）。
// ============================================================================
import type { AccountRecord } from '@/types'
import { PERSON_LABEL } from '@/lib/people'

/** 1ヶ月分の派生指標（グラフ・比較で使う正規化済みの点） */
export interface MonthlyPoint {
  month: string // 'YYYY-MM'
  salaryShota: number
  salaryMiyu: number
  salaryTotal: number
  deductShota: number
  deductMiyu: number
  deductTotal: number
  netShota: number
  netMiyu: number
  netTotal: number
  transShota: number
  transMiyu: number
  transTotal: number
  targetBalance: number
  currentBalance: number
  /** 負担比率（記録時の手取り比率, 0〜1） */
  shareShota: number
  shareMiyu: number
  /**
   * 共有口座で使った額（推定）= 前月の目標残高 − 今回の残高。
   * 直前の月（暦の前月）の記録が無い場合は算出できないので null。
   */
  spent: number | null
  /** 目標残高の変更額（今回 − 前月）。前月の記録が無ければ 0 */
  targetChange: number
  /** 使った額 ÷ 2人の給料（手取り）合計 ×100（小数1桁）。算出不能なら null */
  spentPctOfIncome: number | null
  /** 補充前の残り（currentBalance）÷ 目標残高 ×100（小数1桁）。目標0なら null */
  remainingPct: number | null
}

const round1 = (x: number) => Math.round(x * 10) / 10

/** 'YYYY-MM' の前月を返す（年跨ぎ対応） */
export function prevMonth(ym: string): string {
  const [y, m] = ym.split('-').map(Number)
  const d = m === 1 ? { y: y - 1, m: 12 } : { y, m: m - 1 }
  return `${d.y}-${String(d.m).padStart(2, '0')}`
}

/** 'YYYY-MM' の前年同月を返す */
export function sameMonthLastYear(ym: string): string {
  const [y, m] = ym.split('-').map(Number)
  return `${y - 1}-${String(m).padStart(2, '0')}`
}

/** 'YYYY-MM' → 'YYYY年M月' */
export function formatMonthJa(ym: string): string {
  const [y, m] = ym.split('-')
  return `${y}年${Number(m)}月`
}

function share(ratio: number, part: number, total: number): number {
  const r = Number(ratio)
  if (Number.isFinite(r) && r > 0) return r
  return total > 0 ? part / total : 0
}

/** account_records を月昇順の MonthlyPoint 列に正規化する */
export function toMonthlySeries(records: AccountRecord[]): MonthlyPoint[] {
  const sorted = records
    .filter(r => !!r.month)
    .slice()
    .sort((a, b) => a.month.localeCompare(b.month))

  return sorted.map((r, i) => {
    const prev = i > 0 ? sorted[i - 1] : null
    const consecutive = !!prev && prev.month === prevMonth(r.month)
    const transTotal = r.trans_shota + r.trans_miyu
    const salaryTotal = r.salary_shota + r.salary_miyu
    const spent = consecutive ? prev!.target_balance - r.current_balance : null
    return {
      month: r.month,
      salaryShota: r.salary_shota,
      salaryMiyu: r.salary_miyu,
      salaryTotal,
      deductShota: r.shota_deduct,
      deductMiyu: r.miyu_deduct,
      deductTotal: r.shota_deduct + r.miyu_deduct,
      netShota: r.net_shota,
      netMiyu: r.net_miyu,
      netTotal: r.net_shota + r.net_miyu,
      transShota: r.trans_shota,
      transMiyu: r.trans_miyu,
      transTotal,
      targetBalance: r.target_balance,
      currentBalance: r.current_balance,
      shareShota: share(r.ratio_shota, r.trans_shota, transTotal),
      shareMiyu: share(r.ratio_miyu, r.trans_miyu, transTotal),
      spent,
      targetChange: consecutive ? r.target_balance - prev!.target_balance : 0,
      spentPctOfIncome: spent !== null && salaryTotal > 0 ? round1((spent / salaryTotal) * 100) : null,
      remainingPct: r.target_balance > 0 ? round1((r.current_balance / r.target_balance) * 100) : null,
    }
  })
}

/** 前月比・前年同月比などの差分。pct は前値が0のとき null（比率算出不能） */
export interface Delta {
  abs: number
  pct: number | null
}

export function delta(current: number, previous: number): Delta {
  const abs = current - previous
  const pct = previous !== 0 ? (abs / previous) * 100 : null
  return { abs, pct }
}

/** 両方が数値のときだけ差分を返す（片方が null なら比較不能） */
export function deltaOrNull(current: number | null | undefined, previous: number | null | undefined): Delta | null {
  if (current == null || previous == null) return null
  return delta(current, previous)
}

export function findByMonth(series: MonthlyPoint[], month: string): MonthlyPoint | null {
  return series.find(p => p.month === month) ?? null
}

/** 画面上部「今月のまとめ」用の要約 */
export interface FinanceSummary {
  count: number
  first: MonthlyPoint | null
  latest: MonthlyPoint | null
  /** latest の暦上の前月（記録が無ければ null。月が飛んでいる場合は比較しない） */
  prevPoint: MonthlyPoint | null
  /** latest の前年同月（記録が無ければ null） */
  yoyPoint: MonthlyPoint | null
}

export function summarize(series: MonthlyPoint[]): FinanceSummary {
  const count = series.length
  const latest = count > 0 ? series[count - 1] : null
  return {
    count,
    first: count > 0 ? series[0] : null,
    latest,
    prevPoint: latest ? findByMonth(series, prevMonth(latest.month)) : null,
    yoyPoint: latest ? findByMonth(series, sameMonthLastYear(latest.month)) : null,
  }
}

/** 「使った額」の直近N件の統計 */
export interface SpendingStats {
  /** 統計の対象にした月数（spent が算出できた月のみ） */
  counted: number
  avg: number | null
  max: { month: string; value: number } | null
  min: { month: string; value: number } | null
}

export function spendingStats(series: MonthlyPoint[], windowSize = 12): SpendingStats {
  const pts = series.slice(-windowSize).filter((p): p is MonthlyPoint & { spent: number } => p.spent !== null)
  if (pts.length === 0) return { counted: 0, avg: null, max: null, min: null }
  let max = pts[0]
  let min = pts[0]
  for (const p of pts) {
    if (p.spent > max.spent) max = p
    if (p.spent < min.spent) min = p
  }
  return {
    counted: pts.length,
    avg: Math.round(pts.reduce((s, p) => s + p.spent, 0) / pts.length),
    max: { month: max.month, value: max.spent },
    min: { month: min.month, value: min.spent },
  }
}

/** 補充前の残り（口座の余裕）1点 */
export interface BalancePoint {
  month: string
  value: number
  pct: number | null
}

export interface CushionStats {
  counted: number
  latest: BalancePoint | null
  /** 目標に対する割合が最も小さかった月（目標残高を変えた月をまたいでも公平に比べるため） */
  min: BalancePoint | null
  avgPct: number | null
}

/** 「口座の余裕」= 毎月、補充する直前に残っていた額の統計（直近N件） */
export function cushionStats(series: MonthlyPoint[], windowSize = 12): CushionStats {
  const pts = series.slice(-windowSize)
  if (pts.length === 0) return { counted: 0, latest: null, min: null, avgPct: null }
  const bp = (p: MonthlyPoint): BalancePoint => ({ month: p.month, value: p.currentBalance, pct: p.remainingPct })
  const key = (p: MonthlyPoint) => p.remainingPct ?? Number.POSITIVE_INFINITY
  let min = pts[0]
  for (const p of pts) if (key(p) < key(min) || (key(p) === key(min) && p.currentBalance < min.currentBalance)) min = p
  const pcts = pts.map(p => p.remainingPct).filter((v): v is number => v !== null)
  return {
    counted: pts.length,
    latest: bp(pts[pts.length - 1]),
    min: bp(min),
    avgPct: pcts.length ? round1(pcts.reduce((s, v) => s + v, 0) / pcts.length) : null,
  }
}

/** 暦年ごとのまとめ */
export interface AnnualSummary {
  year: string
  firstMonth: string
  lastMonth: string
  /** その年の記録数 */
  months: number
  /** 使った額を算出できた月数 */
  spentMonths: number
  spentTotal: number
  spentAvg: number | null
  max: { month: string; value: number } | null
  min: { month: string; value: number } | null
  transShota: number
  transMiyu: number
  /** 使った額の合計 ÷ 同じ月の給料（手取り）合計 ×100 */
  spentPctOfIncome: number | null
}

export function annualSummaries(series: MonthlyPoint[]): AnnualSummary[] {
  const byYear = new Map<string, MonthlyPoint[]>()
  for (const p of series) {
    const y = p.month.slice(0, 4)
    const list = byYear.get(y) ?? []
    list.push(p)
    byYear.set(y, list)
  }
  return [...byYear.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([year, pts]) => {
      const st = spendingStats(pts, pts.length)
      const withSpent = pts.filter(p => p.spent !== null)
      const spentTotal = withSpent.reduce((s, p) => s + (p.spent ?? 0), 0)
      const income = withSpent.reduce((s, p) => s + p.salaryTotal, 0)
      return {
        year,
        firstMonth: pts[0].month,
        lastMonth: pts[pts.length - 1].month,
        months: pts.length,
        spentMonths: withSpent.length,
        spentTotal,
        spentAvg: st.avg,
        max: st.max,
        min: st.min,
        transShota: pts.reduce((s, p) => s + p.transShota, 0),
        transMiyu: pts.reduce((s, p) => s + p.transMiyu, 0),
        spentPctOfIncome: withSpent.length > 0 && income > 0 ? round1((spentTotal / income) * 100) : null,
      }
    })
}

const yen = (n: number) => `${n.toLocaleString('ja-JP')}円`
const moreLess = (d: number, more: string, less: string) => (d > 0 ? more : less)

/**
 * 「ポイント」欄の箇条書き（数値の事実のみ。助言・評価・推測はしない）。
 * 上のまとめ欄に出ている数値の繰り返しは避け、推移から読み取れる事実を並べる。
 */
export function buildHighlights(series: MonthlyPoint[], windowSize = 12): string[] {
  const { latest } = summarize(series)
  if (!latest) return []
  const out: string[] = []
  const m = formatMonthJa(latest.month)

  if (latest.spent === null) {
    out.push(`${m}は前月の記録がないため、使った額を算出できません。`)
  }

  if (latest.targetChange !== 0) {
    const before = latest.targetBalance - latest.targetChange
    out.push(
      `${m}は目標残高を${yen(before)}から${yen(latest.targetBalance)}に変更したため、` +
      `振込額は使った額より${yen(Math.abs(latest.targetChange))}${moreLess(latest.targetChange, '多く', '少なく')}なっています。`,
    )
  }

  const st = spendingStats(series, windowSize)
  if (st.counted >= 3 && st.avg !== null && st.max && st.min) {
    if (latest.spent !== null) {
      const d = latest.spent - st.avg
      out.push(
        d === 0
          ? `直近${st.counted}ヶ月の平均（${yen(st.avg)}）と同じでした。`
          : `直近${st.counted}ヶ月の平均（${yen(st.avg)}）より${yen(Math.abs(d))}${moreLess(d, '多い', '少ない')}額でした。`,
      )
    }
    out.push(
      `直近${st.counted}ヶ月で最も多かったのは${formatMonthJa(st.max.month)}（${yen(st.max.value)}）、` +
      `最も少なかったのは${formatMonthJa(st.min.month)}（${yen(st.min.value)}）です。`,
    )
  }
  return out
}

// ─── AI要約への入力（Edge Function に渡すJSON） ─────────────────
// 2026-12-28 ユーザー判断: Gemini 無料枠に「金額」は送ってよい（名前と結びつかないため）。
// 送る: 直近12ヶ月の 使った額・補充前の残り・目標残高、夫／妻それぞれの給料（手取り）・振込額・負担割合。
// 送らない: 名前（「夫／妻」のみ）、控除の内訳（「その他」の自由記述に勤務先名などが入りうる）、
//           ユーザーID・確定日時などの識別情報。
// キーは日本語にし、AIが英語の項目名を本文に書き写さないようにする（2026-12 に transTotal 等が混入した対策）。
export interface AiPersonInput {
  人: string
  '給料（手取り）': number
  振込額: number
  '負担割合（%）': number
}

export interface AiMonthInput {
  月: string
  使った額: number | null
  補充前の残り: number
  目標残高: number
  二人の内訳: AiPersonInput[]
}

export interface AiSummaryInput {
  対象月: string
  月ごとの記録: AiMonthInput[]
  使った額の平均: { 何ヶ月分か: number; 平均額: number | null }
}

/** account_records から AI要約用の入力を作る（データが無ければ null） */
export function buildAiSummaryInput(records: AccountRecord[], windowSize = 12): AiSummaryInput | null {
  const series = toMonthlySeries(records)
  const { latest } = summarize(series)
  if (!latest) return null
  const st = spendingStats(series, windowSize)
  return {
    対象月: formatMonthJa(latest.month),
    月ごとの記録: series.slice(-windowSize).map(p => ({
      月: formatMonthJa(p.month),
      使った額: p.spent,
      補充前の残り: p.currentBalance,
      目標残高: p.targetBalance,
      二人の内訳: [
        { 人: PERSON_LABEL.shota, '給料（手取り）': p.salaryShota, 振込額: p.transShota, '負担割合（%）': round1(p.shareShota * 100) },
        { 人: PERSON_LABEL.miyu, '給料（手取り）': p.salaryMiyu, 振込額: p.transMiyu, '負担割合（%）': round1(p.shareMiyu * 100) },
      ],
    })),
    使った額の平均: { 何ヶ月分か: st.counted, 平均額: st.avg },
  }
}
