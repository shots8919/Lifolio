import { describe, expect, it } from 'vitest'
import { emailToUsername, usernameToEmail } from './auth'

describe('usernameToEmail', () => {
  it('ユーザー名を予約ドメインのメールアドレスに変換する', () => {
    expect(usernameToEmail('dev-otto')).toBe('dev-otto@lifolio.invalid')
    expect(usernameToEmail('a.b_c-1')).toBe('a.b_c-1@lifolio.invalid')
  })

  it('前後の空白を除き、大文字は小文字として扱う', () => {
    expect(usernameToEmail('  Dev-Otto ')).toBe('dev-otto@lifolio.invalid')
  })

  it('使えない文字・空・長すぎる名前は null', () => {
    expect(usernameToEmail('')).toBeNull()
    expect(usernameToEmail('   ')).toBeNull()
    expect(usernameToEmail('a@b')).toBeNull()
    expect(usernameToEmail('夫')).toBeNull()
    expect(usernameToEmail('a b')).toBeNull()
    expect(usernameToEmail('a'.repeat(33))).toBeNull()
    expect(usernameToEmail('a'.repeat(32))).toBe(`${'a'.repeat(32)}@lifolio.invalid`)
  })
})

describe('emailToUsername', () => {
  it('予約ドメインを外してユーザー名に戻す', () => {
    expect(emailToUsername('dev-otto@lifolio.invalid')).toBe('dev-otto')
  })

  it('別のドメイン・未定義はそのまま／空文字', () => {
    expect(emailToUsername('someone@example.com')).toBe('someone@example.com')
    expect(emailToUsername(undefined)).toBe('')
  })
})
