import { describe, it, expect } from 'vitest'
import type { AccountRecord } from '@/types'
import {
  toMonthlySeries,
  delta,
  deltaOrNull,
  prevMonth,
  sameMonthLastYear,
  formatMonthJa,
  findByMonth,
  summarize,
  spendingStats,
  buildHighlights,
  buildAiSummaryInput,
} from './financeAnalytics'

// account_records の最小ファクトリ（分析に使う数値のみ指定、他は既定）
function rec(p: Partial<AccountRecord> & { month: string }): AccountRecord {
  return {
    month: p.month,
    target_balance: p.target_balance ?? 100000,
    current_balance: p.current_balance ?? 0,
    salary_shota: p.salary_shota ?? 0,
    salary_miyu: p.salary_miyu ?? 0,
    shota_deduct: p.shota_deduct ?? 0,
    miyu_deduct: p.miyu_deduct ?? 0,
    shota_deduct_items: p.shota_deduct_items ?? [],
    miyu_deduct_items: p.miyu_deduct_items ?? [],
    net_shota: p.net_shota ?? 0,
    net_miyu: p.net_miyu ?? 0,
    ratio_shota: p.ratio_shota ?? 0,
    ratio_miyu: p.ratio_miyu ?? 0,
    trans_shota: p.trans_shota ?? 0,
    trans_miyu: p.trans_miyu ?? 0,
    confirmed_at: p.confirmed_at ?? '2026-01-01T00:00:00Z',
  }
}

describe('toMonthlySeries', () => {
  it('月昇順に並べ替え、合計を算出し、元配列を破壊しない', () => {
    const input = [
      rec({ month: '2026-02', salary_shota: 300000, salary_miyu: 210000, trans_shota: 60000, trans_miyu: 40000 }),
      rec({ month: '2026-01', salary_shota: 300000, salary_miyu: 200000, trans_shota: 50000, trans_miyu: 50000 }),
    ]
    const series = toMonthlySeries(input)
    expect(series.map(p => p.month)).toEqual(['2026-01', '2026-02'])
    expect(series[0].salaryTotal).toBe(500000)
    expect(series[1].transTotal).toBe(100000)
    expect(input.map(r => r.month)).toEqual(['2026-02', '2026-01'])
  })

  it('使った額 = 前月の目標残高 − 今回の残高（暦の前月が連続している場合のみ）', () => {
    const series = toMonthlySeries([
      rec({ month: '2026-01', target_balance: 100000, current_balance: 40000 }),
      rec({ month: '2026-02', target_balance: 100000, current_balance: 62000 }),
    ])
    expect(series[0].spent).toBeNull() // 前月の記録なし
    expect(series[1].spent).toBe(38000) // 100000 - 62000
    expect(series[1].targetChange).toBe(0)
  })

  it('目標残高を変えた月は、使った額を「前月の」目標で計算し、変更額を記録する', () => {
    const series = toMonthlySeries([
      rec({ month: '2026-03', target_balance: 100000, current_balance: 39000 }),
      rec({ month: '2026-04', target_balance: 120000, current_balance: 66000 }),
    ])
    expect(series[1].spent).toBe(34000) // 100000 - 66000（120000 ではない）
    expect(series[1].targetChange).toBe(20000)
  })

  it('月が飛んでいる場合は使った額を算出しない（複数月分が混ざるため）', () => {
    const series = toMonthlySeries([
      rec({ month: '2026-01', current_balance: 40000 }),
      rec({ month: '2026-03', current_balance: 60000 }),
    ])
    expect(series[1].spent).toBeNull()
    expect(series[1].targetChange).toBe(0)
  })

  it('年跨ぎ（12月→1月）も連続として扱う', () => {
    const series = toMonthlySeries([
      rec({ month: '2025-12', target_balance: 100000, current_balance: 50000 }),
      rec({ month: '2026-01', target_balance: 100000, current_balance: 70000 }),
    ])
    expect(series[1].spent).toBe(30000)
  })

  it('負担比率は保存済みの ratio を使い、無ければ振込額の比から求める', () => {
    const [a] = toMonthlySeries([rec({ month: '2026-01', ratio_shota: 0.6, ratio_miyu: 0.4, trans_shota: 1, trans_miyu: 1 })])
    expect(a.shareShota).toBe(0.6)
    expect(a.shareMiyu).toBe(0.4)
    const [b] = toMonthlySeries([rec({ month: '2026-01', trans_shota: 30000, trans_miyu: 10000 })])
    expect(b.shareShota).toBe(0.75)
    expect(b.shareMiyu).toBe(0.25)
  })
})

describe('delta / deltaOrNull', () => {
  it('増減額と増減率を返す', () => {
    expect(delta(120, 100)).toEqual({ abs: 20, pct: 20 })
    expect(delta(80, 100)).toEqual({ abs: -20, pct: -20 })
  })
  it('前値0のとき pct は null', () => {
    expect(delta(100, 0)).toEqual({ abs: 100, pct: null })
  })
  it('どちらかが null なら比較不能として null', () => {
    expect(deltaOrNull(null, 100)).toBeNull()
    expect(deltaOrNull(100, undefined)).toBeNull()
    expect(deltaOrNull(150, 100)).toEqual({ abs: 50, pct: 50 })
  })
})

describe('月の計算と表示', () => {
  it('前月（年跨ぎ対応）', () => {
    expect(prevMonth('2026-03')).toBe('2026-02')
    expect(prevMonth('2026-01')).toBe('2025-12')
  })
  it('前年同月', () => {
    expect(sameMonthLastYear('2026-03')).toBe('2025-03')
  })
  it('日本語表記', () => {
    expect(formatMonthJa('2026-01')).toBe('2026年1月')
    expect(formatMonthJa('2025-12')).toBe('2025年12月')
  })
  it('findByMonth は該当月を返し、無ければ null', () => {
    const series = toMonthlySeries([rec({ month: '2026-01' }), rec({ month: '2026-02' })])
    expect(findByMonth(series, '2026-02')?.month).toBe('2026-02')
    expect(findByMonth(series, '2025-12')).toBeNull()
  })
})

describe('summarize', () => {
  it('最新月・暦の前月・前年同月を返す', () => {
    const s = summarize(toMonthlySeries([
      rec({ month: '2025-03' }),
      rec({ month: '2026-02' }),
      rec({ month: '2026-03' }),
    ]))
    expect(s.count).toBe(3)
    expect(s.first?.month).toBe('2025-03')
    expect(s.latest?.month).toBe('2026-03')
    expect(s.prevPoint?.month).toBe('2026-02')
    expect(s.yoyPoint?.month).toBe('2025-03')
  })

  it('最新月の前月が欠けていれば prevPoint は null（飛んだ月とは比較しない）', () => {
    const s = summarize(toMonthlySeries([rec({ month: '2026-01' }), rec({ month: '2026-03' })]))
    expect(s.prevPoint).toBeNull()
  })

  it('空データでも安全', () => {
    expect(summarize([])).toEqual({ count: 0, first: null, latest: null, prevPoint: null, yoyPoint: null })
  })
})

describe('spendingStats', () => {
  const series = toMonthlySeries([
    rec({ month: '2026-01', target_balance: 100000, current_balance: 50000 }), // spent null
    rec({ month: '2026-02', target_balance: 100000, current_balance: 60000 }), // 40000
    rec({ month: '2026-03', target_balance: 100000, current_balance: 85000 }), // 15000
    rec({ month: '2026-04', target_balance: 100000, current_balance: 75000 }), // 25000
  ])

  it('算出できた月だけで平均・最多・最少を出す', () => {
    expect(spendingStats(series)).toEqual({
      counted: 3,
      avg: Math.round((40000 + 15000 + 25000) / 3),
      max: { month: '2026-02', value: 40000 },
      min: { month: '2026-03', value: 15000 },
    })
  })

  it('期間（直近N件）で絞り込む', () => {
    expect(spendingStats(series, 2).counted).toBe(2)
    expect(spendingStats(series, 2).max).toEqual({ month: '2026-04', value: 25000 })
  })

  it('データが無ければ null', () => {
    expect(spendingStats([])).toEqual({ counted: 0, avg: null, max: null, min: null })
  })
})

describe('buildHighlights', () => {
  it('平均との差と最多・最少月を事実として並べる', () => {
    const series = toMonthlySeries([
      rec({ month: '2026-01', target_balance: 100000, current_balance: 50000 }),
      rec({ month: '2026-02', target_balance: 100000, current_balance: 60000 }), // 40000
      rec({ month: '2026-03', target_balance: 100000, current_balance: 80000 }), // 20000
      rec({ month: '2026-04', target_balance: 100000, current_balance: 70000 }), // 30000
    ])
    expect(buildHighlights(series)).toEqual([
      '直近3ヶ月の平均（30,000円）と同じでした。',
      '直近3ヶ月で最も多かったのは2026年2月（40,000円）、最も少なかったのは2026年3月（20,000円）です。',
    ])
  })

  it('目標残高を変えた月は、振込額と使った額がずれる理由を示す', () => {
    const series = toMonthlySeries([
      rec({ month: '2026-03', target_balance: 100000, current_balance: 40000 }),
      rec({ month: '2026-04', target_balance: 120000, current_balance: 66000 }),
    ])
    expect(buildHighlights(series)[0]).toBe(
      '2026年4月は目標残高を100,000円から120,000円に変更したため、振込額は使った額より20,000円多くなっています。',
    )
  })

  it('前月の記録が無い最新月は算出不能と明示する', () => {
    const series = toMonthlySeries([rec({ month: '2026-04' })])
    expect(buildHighlights(series)).toEqual(['2026年4月は前月の記録がないため、使った額を算出できません。'])
  })

  it('データが無ければ空', () => {
    expect(buildHighlights([])).toEqual([])
  })
})

describe('buildAiSummaryInput', () => {
  it('使った額の推移と振込合計だけを日本語キーで渡す（給料・残高は送らない）', () => {
    const input = buildAiSummaryInput([
      rec({ month: '2026-02', target_balance: 100000, current_balance: 60000, salary_shota: 999999 }),
      rec({ month: '2026-03', target_balance: 100000, current_balance: 70000, trans_shota: 18000, trans_miyu: 12000 }),
    ])
    expect(input).toEqual({
      対象月: '2026年3月',
      共有口座で使った額の推移: [
        { 月: '2026年2月', 使った額: null },
        { 月: '2026年3月', 使った額: 30000 },
      ],
      対象月の振込合計: 30000,
      使った額の平均: { 何ヶ月分か: 1, 平均額: 30000 },
    })
    const sent = JSON.stringify(input)
    expect(sent).not.toMatch(/salary|999999|balance|shota|miyu/i)
  })

  it('データが無ければ null', () => {
    expect(buildAiSummaryInput([])).toBeNull()
  })
})
