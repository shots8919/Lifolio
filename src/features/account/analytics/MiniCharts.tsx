// ============================================================================
// MiniCharts.tsx ── 家計分析用の軽量SVG棒グラフ（依存追加なし）
//
// - コンテナの実幅をそのままSVG座標にする（縮小表示しない）ので、スマホでも文字は12px
// - 月の選択はポインタ（タップ／ホバー）と ←→ キー。選択中の月の値を下に文字で出す
//   （色だけに頼らない。系列が1つなら凡例は出さない）
// - 目盛り・月ラベルの計算は chartScale.ts（純粋関数・テストあり）
// ============================================================================
import { useCallback, useState } from 'react'
import { niceScale, fmtAxisYen, monthTicks } from './chartScale'
import { formatMonthJa } from '../financeAnalytics'

export interface BarSeries {
  label: string
  color: string
  /** months と同じ長さ。null は「値なし」（棒を描かない） */
  values: (number | null)[]
}

interface BarChartProps {
  /** 'YYYY-MM' 昇順 */
  months: string[]
  series: BarSeries[]
  /** 破線の基準線（例: 平均） */
  reference?: { value: number; label: string } | null
  /** スクリーンリーダー向けの説明 */
  ariaLabel: string
  /** 値が null の月に readout で出す文言（月ごとに変えたい場合は関数で） */
  nullText?: string | ((index: number) => string)
  height?: number
}

const FONT = 12
const PAD = { top: 18, right: 8, bottom: 44, left: 44 }
const fmtYen = (n: number) => `${n.toLocaleString('ja-JP')}円`

/** ベースラインに接地し上端だけ丸める棒のパス */
function barPath(x: number, top: number, w: number, h: number, r = 3): string {
  const rr = Math.max(0, Math.min(r, w / 2, h))
  const b = top + h
  return `M${x},${b} L${x},${top + rr} Q${x},${top} ${x + rr},${top} `
    + `L${x + w - rr},${top} Q${x + w},${top} ${x + w},${top + rr} L${x + w},${b} Z`
}

/** 要素の実幅（px）を追跡する（callback ref なので、要素が後から現れても追跡できる） */
function useWidth() {
  const [width, setWidth] = useState(0)
  const ref = useCallback((el: HTMLElement | null) => {
    if (!el) return
    const ro = new ResizeObserver(entries => setWidth(Math.floor(entries[0].contentRect.width)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, width] as const
}

export function BarChart({ months, series, reference, ariaLabel, nullText = '記録なし', height = 230 }: BarChartProps) {
  const [ref, width] = useWidth()
  const [selected, setSelected] = useState<number | null>(null)
  // 読み上げはキーボード操作のときだけ（マウスを動かすたびに読み上げない）
  const [announce, setAnnounce] = useState(false)
  const n = months.length

  if (n === 0) {
    return <div className="py-10 text-center text-sm" style={{ color: 'var(--muted)' }}>データがありません</div>
  }

  const active = selected !== null && selected < n ? selected : n - 1
  const plotW = Math.max(0, width - PAD.left - PAD.right)
  const plotH = height - PAD.top - PAD.bottom
  const baseY = PAD.top + plotH

  const allValues = series.flatMap(s => s.values).filter((v): v is number => v !== null)
  const scale = niceScale(Math.max(0, ...allValues, reference?.value ?? 0))
  const yAt = (v: number) => baseY - (v / scale.max) * plotH

  const groupW = n > 0 ? plotW / n : 0
  const innerPad = Math.min(groupW * 0.18, 10)
  const gap = 2
  const k = series.length
  const barW = Math.max(2, Math.min(series.length === 1 ? 36 : 22, (groupW - innerPad * 2 - gap * (k - 1)) / k))
  const barsTotal = barW * k + gap * (k - 1)
  const ticks = monthTicks(months, groupW < 34 ? 2 : 1)

  const indexAt = (clientX: number, el: Element) => {
    const x = clientX - el.getBoundingClientRect().left - PAD.left
    return Math.max(0, Math.min(n - 1, Math.floor(x / groupW)))
  }

  return (
    <div>
      {k > 1 && (
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs mb-1.5" style={{ color: 'var(--muted)' }}>
          {series.map(s => (
            <span key={s.label} className="inline-flex items-center gap-1.5">
              <span className="inline-block w-2.5 h-2.5 rounded-sm" style={{ background: s.color }} />
              {s.label}
            </span>
          ))}
        </div>
      )}

      <div ref={ref} style={{ height }}>
        {width > 0 && (
          <svg
            width={width} height={height}
            role="group" aria-roledescription="グラフ"
            aria-label={`${ariaLabel}。左右の矢印キーで月を選べます`}
            tabIndex={0}
            className="block outline-none focus-visible:ring-2 rounded"
            style={{ touchAction: 'pan-y' }}
            onPointerDown={e => { setAnnounce(false); setSelected(indexAt(e.clientX, e.currentTarget)) }}
            onPointerMove={e => { if (e.pointerType === 'mouse') { setAnnounce(false); setSelected(indexAt(e.clientX, e.currentTarget)) } }}
            onPointerLeave={e => { if (e.pointerType === 'mouse') setSelected(null) }}
            onKeyDown={e => {
              if (e.key === 'ArrowLeft') { e.preventDefault(); setAnnounce(true); setSelected(Math.max(0, active - 1)) }
              if (e.key === 'ArrowRight') { e.preventDefault(); setAnnounce(true); setSelected(Math.min(n - 1, active + 1)) }
            }}
          >
            {/* 選択中の月の背景帯 */}
            <rect x={PAD.left + active * groupW} y={PAD.top - 6} width={groupW} height={plotH + 6}
              fill="var(--subtle)" rx={4} />

            {/* 横グリッド＋y軸目盛り */}
            {scale.ticks.map((t, i) => (
              <g key={t}>
                <line x1={PAD.left} x2={PAD.left + plotW} y1={yAt(t)} y2={yAt(t)}
                  stroke="var(--border)" strokeWidth={1} opacity={i === 0 ? 1 : 0.6} />
                <text x={PAD.left - 6} y={yAt(t) + FONT * 0.35} textAnchor="end" fontSize={FONT} fill="var(--muted)">
                  {fmtAxisYen(t)}
                </text>
              </g>
            ))}

            {/* 棒 */}
            {months.map((ym, gi) => {
              const gx = PAD.left + gi * groupW + (groupW - barsTotal) / 2
              return (
                <g key={ym}>
                  {series.map((s, si) => {
                    const v = s.values[gi]
                    const x = gx + si * (barW + gap)
                    if (v === null || v === undefined || v < 0) {
                      // 値なし／マイナス（軸は0始まりなので描けない）: ベースラインに短い横線。値は下の数値表示で確認する
                      return <line key={si} x1={x} x2={x + barW} y1={baseY - 1.5} y2={baseY - 1.5}
                        stroke={v != null && v < 0 ? s.color : 'var(--muted)'} strokeWidth={v != null && v < 0 ? 3 : 1.5}
                        opacity={v != null && v < 0 ? 1 : 0.5} />
                    }
                    const h = Math.max(0, baseY - yAt(v))
                    return <path key={si} d={barPath(x, baseY - h, barW, h)} fill={s.color} />
                  })}
                </g>
              )
            })}

            {/* 基準線（平均など） */}
            {reference && (
              <g>
                <line x1={PAD.left} x2={PAD.left + plotW} y1={yAt(reference.value)} y2={yAt(reference.value)}
                  stroke="var(--text)" strokeWidth={1} strokeDasharray="4 3" opacity={0.7} />
                <text x={PAD.left + plotW - 2} y={yAt(reference.value) - 5} textAnchor="end"
                  fontSize={FONT} fill="var(--text)"
                  stroke="var(--surface)" strokeWidth={4} paintOrder="stroke" strokeLinejoin="round">
                  {reference.label} {fmtAxisYen(reference.value)}
                </text>
              </g>
            )}

            {/* x軸ラベル（月＋年の切り替わり） */}
            {ticks.map((t, i) => {
              const cx = PAD.left + i * groupW + groupW / 2
              const isActive = i === active
              const crowded = !ticks[active].show && Math.abs(i - active) === 1
              if ((!t.show && !isActive) || crowded) return null
              return (
                <g key={months[i]} pointerEvents="none">
                  <text x={cx} y={baseY + 18} textAnchor="middle" fontSize={FONT}
                    fill={isActive ? 'var(--text)' : 'var(--muted)'} fontWeight={isActive ? 700 : 400}>
                    {t.month}
                  </text>
                  {t.year && (
                    <text x={cx} y={baseY + 34} textAnchor="middle" fontSize={FONT} fill="var(--muted)">{t.year}</text>
                  )}
                </g>
              )
            })}
          </svg>
        )}
      </div>

      {/* 選択中の月の数値 */}
      <div className="mt-2 flex flex-wrap items-baseline gap-x-4 gap-y-1 text-sm" aria-live={announce ? 'polite' : 'off'}>
        <span className="font-semibold" style={{ color: 'var(--text)' }}>
          {formatMonthJa(months[active])}
          {selected === null && <span className="font-normal text-xs ml-1" style={{ color: 'var(--muted)' }}>（最新）</span>}
        </span>
        {series.map(s => {
          const v = s.values[active]
          return (
            <span key={s.label} className="inline-flex items-center gap-1.5" style={{ color: 'var(--muted)' }}>
              <span className="inline-block w-2.5 h-2.5 rounded-sm" style={{ background: s.color }} />
              {s.label}
              <span className="font-mono font-semibold" style={{ color: v == null ? 'var(--muted)' : 'var(--text)' }}>
                {v == null ? (typeof nullText === 'function' ? nullText(active) : nullText) : fmtYen(v)}
              </span>
            </span>
          )
        })}
      </div>
      <p className="mt-1 text-xs" style={{ color: 'var(--muted)' }}>グラフをタップ（クリック）すると、その月の金額が表示されます。</p>
    </div>
  )
}
