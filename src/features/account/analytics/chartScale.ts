// ============================================================================
// chartScale.ts ── チャートの目盛り・軸ラベル計算（純粋関数・テスト対象）
//
// 2026-12 UIレビューでの指摘対応:
//   - 目盛りが「3.8万」「1.3万」のような半端な値になる → 1/2/5×10^k 刻みに統一
//   - 12万のデータに20万の軸 → 刻みから上限を決め、余白を最小限にする
//   - 月ラベル「25/12」が読みにくい → 「12月」＋年の切り替わりに「2025年」
// ============================================================================

export interface NiceScale {
  /** 軸の上限（刻みの倍数） */
  max: number
  step: number
  /** 0 から max までの目盛り値 */
  ticks: number[]
}

/** 0〜maxValue を、1/2/5×10^k 刻みで約 targetTicks 分割する目盛りを返す */
export function niceScale(maxValue: number, targetTicks = 4): NiceScale {
  if (!Number.isFinite(maxValue) || maxValue <= 0) {
    return { max: 10000, step: 5000, ticks: [0, 5000, 10000] }
  }
  const raw = maxValue / targetTicks
  const pow = Math.pow(10, Math.floor(Math.log10(raw)))
  const n = raw / pow
  const step = (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * pow
  const count = Math.ceil(maxValue / step - 1e-9)
  const ticks = Array.from({ length: count + 1 }, (_, i) => Math.round(i * step * 1e6) / 1e6)
  return { max: ticks[ticks.length - 1], step, ticks }
}

/** 軸用の円表記: 0 / 5,000 / 1.5万 / 10万 */
export function fmtAxisYen(n: number): string {
  if (Math.abs(n) >= 10000) {
    const man = Math.round((n / 10000) * 10) / 10
    return `${man}万`
  }
  return n.toLocaleString('ja-JP')
}

export interface MonthTick {
  /** このラベルを表示するか（間引き） */
  show: boolean
  /** 1段目: 「12月」 */
  month: string
  /** 2段目: 表示する最初のラベルと、年が変わったラベルにだけ「2025年」 */
  year: string | null
}

/**
 * 'YYYY-MM' 配列から x軸ラベルを作る。
 * every=2 なら1つおきに表示（最新月を必ず表示する側に揃える）。
 */
export function monthTicks(months: string[], every = 1): MonthTick[] {
  const n = months.length
  let lastShownYear: string | null = null
  return months.map((ym, i) => {
    const [y, m] = ym.split('-')
    const show = (n - 1 - i) % every === 0
    let year: string | null = null
    if (show) {
      if (y !== lastShownYear) year = `${y}年`
      lastShownYear = y
    }
    return { show, month: `${Number(m)}月`, year }
  })
}
