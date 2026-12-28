import { describe, it, expect } from 'vitest'
import type { AccountRecord } from '@/types'
import {
  toMonthlySeries,
  addMonths,
  withinRecentMonths,
  recentMonthList,
  prevMonth,
  sameMonthLastYear,
  formatMonthJa,
  findByMonth,
  summarize,
  spendingStats,
  cushionStats,
  annualSummaries,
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

  it('手取りに占める割合 = 使った額 ÷ 2人の給料（手取り）合計、残りの割合 = 残り ÷ 目標', () => {
    const series = toMonthlySeries([
      rec({ month: '2026-01', target_balance: 100000, current_balance: 40000 }),
      rec({ month: '2026-02', target_balance: 100000, current_balance: 66000, salary_shota: 330000, salary_miyu: 220000 }),
    ])
    expect(series[0].spentPctOfIncome).toBeNull() // 使った額が算出不能
    expect(series[0].remainingPct).toBe(40)
    expect(series[1].spentPctOfIncome).toBe(6.2) // 34000 / 550000 = 6.18%
    expect(series[1].remainingPct).toBe(66)
  })

  it('給料0・目標0でも割合は null（0除算しない）', () => {
    const series = toMonthlySeries([
      rec({ month: '2026-01', target_balance: 0, current_balance: 0 }),
      rec({ month: '2026-02', target_balance: 0, current_balance: 0 }),
    ])
    expect(series[1].spentPctOfIncome).toBeNull()
    expect(series[1].remainingPct).toBeNull()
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

describe('暦の直近Nヶ月', () => {
  it('addMonths は年をまたいで前後に動かせる', () => {
    expect(addMonths('2026-01', -1)).toBe('2025-12')
    expect(addMonths('2026-03', -11)).toBe('2025-04')
    expect(addMonths('2025-12', 1)).toBe('2026-01')
  })

  it('記録が抜けた月があっても、期間は暦のNヶ月で切る（件数では切らない）', () => {
    const series = toMonthlySeries([
      rec({ month: '2025-12' }),
      rec({ month: '2026-01' }),
      rec({ month: '2026-04' }), // 2・3月は記録なし
    ])
    expect(withinRecentMonths(series, 3).map(p => p.month)).toEqual(['2026-04'])
    expect(withinRecentMonths(series, 4).map(p => p.month)).toEqual(['2026-01', '2026-04'])
    expect(withinRecentMonths([], 3)).toEqual([])
  })

  it('グラフ用の月一覧は抜けた月も含み、最初の記録より前は含めない', () => {
    const series = toMonthlySeries([rec({ month: '2026-01' }), rec({ month: '2026-04' })])
    expect(recentMonthList(series, 12)).toEqual(['2026-01', '2026-02', '2026-03', '2026-04'])
    expect(recentMonthList(series, 2)).toEqual(['2026-03', '2026-04'])
    expect(recentMonthList([], 12)).toEqual([])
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

describe('cushionStats（口座の余裕）', () => {
  it('残りの割合は「前回補充した直後の残高（前月の目標）」で割る。目標を変えた月も公平に比べる', () => {
    const series = toMonthlySeries([
      rec({ month: '2026-02', target_balance: 100000, current_balance: 45000 }), // 前月なし → 今月の目標で代用: 45%
      rec({ month: '2026-03', target_balance: 100000, current_balance: 39000 }), // 39000/100000 = 39%
      rec({ month: '2026-04', target_balance: 120000, current_balance: 42000 }), // 10万まで補充した口座に4.2万 → 42%（35%ではない）
      rec({ month: '2026-05', target_balance: 120000, current_balance: 90000 }), // 90000/120000 = 75%
    ])
    expect(series[2].remainingPct).toBe(42)
    expect(cushionStats(series)).toEqual({
      counted: 4,
      latest: { month: '2026-05', value: 90000, pct: 75 },
      min: { month: '2026-03', value: 39000, pct: 39 },
      avgPct: 50.3,
    })
  })

  it('期間で絞り込み、空なら null', () => {
    const series = toMonthlySeries([
      rec({ month: '2026-01', current_balance: 10000 }),
      rec({ month: '2026-02', current_balance: 50000 }),
    ])
    expect(cushionStats(series, 1).min?.month).toBe('2026-02')
    expect(cushionStats([])).toEqual({ counted: 0, latest: null, min: null, avgPct: null })
  })
})

describe('annualSummaries（年間まとめ）', () => {
  const series = toMonthlySeries([
    rec({ month: '2025-11', target_balance: 100000, current_balance: 50000, trans_shota: 30000, trans_miyu: 20000 }),
    rec({ month: '2025-12', target_balance: 100000, current_balance: 60000, trans_shota: 24000, trans_miyu: 16000, salary_shota: 300000, salary_miyu: 200000 }), // 40000
    rec({ month: '2026-01', target_balance: 100000, current_balance: 80000, trans_shota: 12000, trans_miyu: 8000, salary_shota: 300000, salary_miyu: 200000 }), // 20000
    rec({ month: '2026-02', target_balance: 100000, current_balance: 70000, trans_shota: 18000, trans_miyu: 12000, salary_shota: 300000, salary_miyu: 200000 }), // 30000
  ])

  it('暦年ごとに、記録数・使った額の合計/平均/最多/最少・2人の振込合計・手取り比を出す', () => {
    const [y25, y26] = annualSummaries(series)
    expect(y25).toEqual({
      year: '2025', firstMonth: '2025-11', lastMonth: '2025-12', months: 2, spentMonths: 1,
      spentTotal: 40000, spentAvg: 40000,
      max: { month: '2025-12', value: 40000 }, min: { month: '2025-12', value: 40000 },
      transShota: 54000, transMiyu: 36000,
      spentPctOfIncome: 8,
    })
    expect(y26.spentTotal).toBe(50000)
    expect(y26.spentAvg).toBe(25000)
    expect(y26.max).toEqual({ month: '2026-02', value: 30000 })
    expect(y26.spentPctOfIncome).toBe(5) // 50000 / 1,000,000
    expect(y26.transShota + y26.transMiyu).toBe(50000)
  })

  it('年をまたいでも使った額は暦の前月から算出する（1月は前年12月の目標で計算）', () => {
    const y26 = annualSummaries(series)[1]
    expect(y26.spentMonths).toBe(2)
  })

  it('空なら空配列', () => {
    expect(annualSummaries([])).toEqual([])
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
      '直近3ヶ月分の平均（30,000円）と同じでした。',
      '直近3ヶ月分で最も多かったのは2026年2月（40,000円）、最も少なかったのは2026年3月（20,000円）です。',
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
  const records = [
    rec({
      month: '2026-02', target_balance: 100000, current_balance: 60000,
      salary_shota: 330000, salary_miyu: 220000, trans_shota: 24000, trans_miyu: 16000, ratio_shota: 0.6, ratio_miyu: 0.4,
      shota_deduct_items: [{ label: '株式会社テスト 家賃補助', amount: 20000 }],
    }),
    rec({
      month: '2026-03', target_balance: 100000, current_balance: 70000,
      salary_shota: 340000, salary_miyu: 230000, trans_shota: 18100, trans_miyu: 11900, ratio_shota: 0.6034, ratio_miyu: 0.3966,
      miyu_deduct_items: [{ label: '交通費', amount: 8000 }],
    }),
  ]

  it('直近の月ごとに、使った額・残り・目標と、夫／妻の給料（手取り）・振込額・負担割合を渡す', () => {
    const input = buildAiSummaryInput(records)!
    expect(input.対象月).toBe('2026年3月')
    expect(input.月ごとの記録).toHaveLength(2)
    expect(input.月ごとの記録[1]).toEqual({
      月: '2026年3月',
      使った額: 30000,
      補充前の残り: 70000,
      目標残高: 100000,
      二人の内訳: [
        { 人: '夫', '給料（手取り）': 340000, 振込額: 18100, '負担割合（%）': 60.3 },
        { 人: '妻', '給料（手取り）': 230000, 振込額: 11900, '負担割合（%）': 39.7 },
      ],
    })
    expect(input.使った額の平均).toEqual({ 何ヶ月分か: 1, 平均額: 30000 })
  })

  it('名前・控除の内訳（自由記述）・識別情報は送らない', () => {
    const sent = JSON.stringify(buildAiSummaryInput(records))
    expect(sent).not.toMatch(/shota|miyu|株式会社|家賃補助|交通費|confirmed|2026-01-01T/i)
  })

  it('期間（直近N件）で絞り込む', () => {
    expect(buildAiSummaryInput(records, 1)!.月ごとの記録.map(m => m.月)).toEqual(['2026年3月'])
  })

  it('データが無ければ null', () => {
    expect(buildAiSummaryInput([])).toBeNull()
  })
})
