import { describe, it, expect } from 'vitest'
import { niceScale, fmtAxisYen, monthTicks } from './chartScale'

describe('niceScale', () => {
  it('12万のデータは 0〜15万（5万刻み）に収まり、20万まで伸ばさない', () => {
    expect(niceScale(120000)).toEqual({ max: 150000, step: 50000, ticks: [0, 50000, 100000, 150000] })
  })
  it('給料規模（33万）は10万刻み', () => {
    expect(niceScale(330000).ticks).toEqual([0, 100000, 200000, 300000, 400000])
  })
  it('使った額規模（4.5万）は2万刻み', () => {
    expect(niceScale(45000).ticks).toEqual([0, 20000, 40000, 60000])
  })
  it('刻みは常に 1/2/5×10^k（3.8万のような半端値を作らない）', () => {
    for (const v of [1234, 9999, 38000, 51000, 77777, 123456, 999999]) {
      const { step, max } = niceScale(v)
      const lead = step / Math.pow(10, Math.floor(Math.log10(step)))
      expect([1, 2, 5]).toContain(lead)
      expect(max).toBeGreaterThanOrEqual(v)
    }
  })
  it('ちょうど刻みの倍数なら上限＝その値', () => {
    expect(niceScale(100000).max).toBe(100000)
  })
  it('0やNaNでも安全な既定値', () => {
    expect(niceScale(0).ticks).toEqual([0, 5000, 10000])
    expect(niceScale(Number.NaN).max).toBe(10000)
  })
})

describe('fmtAxisYen', () => {
  it('1万以上は「万」表記、未満は桁区切り', () => {
    expect(fmtAxisYen(0)).toBe('0')
    expect(fmtAxisYen(5000)).toBe('5,000')
    expect(fmtAxisYen(15000)).toBe('1.5万')
    expect(fmtAxisYen(100000)).toBe('10万')
    expect(fmtAxisYen(250000)).toBe('25万')
  })
})

describe('monthTicks', () => {
  it('「M月」表記で、最初と年の変わり目にだけ年を付ける', () => {
    expect(monthTicks(['2025-11', '2025-12', '2026-01', '2026-02'])).toEqual([
      { show: true, month: '11月', year: '2025年' },
      { show: true, month: '12月', year: null },
      { show: true, month: '1月', year: '2026年' },
      { show: true, month: '2月', year: null },
    ])
  })
  it('間引き時も最新月は必ず表示し、年は表示されるラベル基準で付ける', () => {
    const t = monthTicks(['2025-11', '2025-12', '2026-01', '2026-02', '2026-03'], 2)
    expect(t.map(x => x.show)).toEqual([true, false, true, false, true])
    expect(t.map(x => x.year)).toEqual(['2025年', null, '2026年', null, null])
  })
})
