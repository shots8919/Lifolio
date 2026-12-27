// ============================================================================
// people.ts ── 2人の「画面に出す呼び名」を一元管理する
//
// 2026-12-28 ユーザー指示: 表示名を SHOTA/MIYU から「夫／妻」に変更（SHOTA＝夫、MIYU＝妻）。
// 内部ID（'shota' / 'miyu'）、DB列（salary_shota など。account_records は保護対象スキーマ）、
// CSS変数（--shota / --miyu）は変更しない。画面・CSV・AIへの文面に出す名前はここだけで決める。
// ============================================================================

export type PersonKey = 'shota' | 'miyu'

export const PERSON_LABEL: Record<PersonKey, string> = {
  shota: '夫',
  miyu: '妻',
}

/** 表示順（夫 → 妻） */
export const PERSONS: readonly PersonKey[] = ['shota', 'miyu']
