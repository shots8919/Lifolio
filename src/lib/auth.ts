// ログインIDの扱い。
// 画面ではユーザー名でログインし、内部では Supabase Auth のメールアドレスに変換する。
// ドメインの lifolio.invalid は RFC 2606 の予約名で、実在しない（メールは届かない）。
// 本番のユーザーは Supabase の管理画面で「<ユーザー名>@lifolio.invalid」として作成する
// （docs/redesign/runbooks/S4-auth-rls.md）。

export const LOGIN_EMAIL_DOMAIN = 'lifolio.invalid'

/** ログインに使えるユーザー名: 英小文字・数字・「.」「_」「-」の 1〜32 文字（大文字は小文字として扱う） */
const USERNAME_RE = /^[a-z0-9._-]{1,32}$/

/** パスワード変更時の最小文字数（Supabase 側の最小値 6 より厳しくする） */
export const MIN_PASSWORD_LENGTH = 8

/** ユーザー名 → ログイン用メールアドレス。使えない文字を含むときは null */
export function usernameToEmail(username: string): string | null {
  const name = username.trim().toLowerCase()
  return USERNAME_RE.test(name) ? `${name}@${LOGIN_EMAIL_DOMAIN}` : null
}

/** ログイン用メールアドレス → 画面に出すユーザー名（このアプリの形式でなければそのまま返す） */
export function emailToUsername(email: string | undefined): string {
  if (!email) return ''
  const suffix = `@${LOGIN_EMAIL_DOMAIN}`
  return email.endsWith(suffix) ? email.slice(0, -suffix.length) : email
}
