// ログイン状態。Supabase Auth のセッションと household_members（誰が・どの世帯の夫/妻か）から作る。
// セッション自体は supabase-js が保存・更新する。ここでは画面が使う形に写すだけ。
// データの読み書きの可否は DB の RLS が決める（この状態はあくまで画面の出し分け用）。
import { create } from 'zustand'
import type { AuthError, Session } from '@supabase/supabase-js'
import { AUTH_STORAGE_KEY, supabase } from '@/lib/supabase'
import { emailToUsername, usernameToEmail } from '@/lib/auth'
import type { PersonKey } from '@/lib/people'

/** loading: 起動直後でセッション確認中 */
export type AuthStatus = 'loading' | 'signedOut' | 'signedIn'

interface AuthState {
  status: AuthStatus
  userId: string | null
  username: string
  householdId: string | null
  personKey: PersonKey | null
  /** ログイン画面に出すエラー（世帯に未登録など） */
  error: string
  /** セッションの監視を始める。戻り値は監視の解除 */
  init: () => () => void
  /** 失敗時はエラーメッセージを返す（成功時は null） */
  signIn: (username: string, password: string) => Promise<string | null>
  signOut: () => Promise<void>
}

const INVALID_LOGIN = 'ユーザー名またはパスワードが正しくありません'
const NOT_A_MEMBER = 'このアカウントは世帯に登録されていません。管理者に確認してください'
const CHECK_FAILED = 'ログイン情報を確認できませんでした。通信状況を確認して、もう一度お試しください'
const TOO_MANY = 'ログインの試行が多すぎます。しばらく待ってからお試しください'

function signInErrorMessage(error: AuthError | null): string {
  if (error?.status === 400) return INVALID_LOGIN // ID・パスワード違い（どちらが違うかは出さない）
  if (error?.status === 429) return TOO_MANY
  return CHECK_FAILED // 通信エラー・サーバ側の問題
}

// 旧ログイン（app_settings.auth_hash 照合）がブラウザに残した状態。読まずに消す。
const LEGACY_STORAGE_KEY = 'lifolio_auth'

const signedOutState = { userId: null, username: '', householdId: null, personKey: null }

export const useAuthStore = create<AuthState>()((set, get) => {
  // 同じユーザーの確認を重複させない（ログイン直後は signIn と onAuthStateChange の両方から来る）
  let inflight: { userId: string; promise: Promise<void> } | null = null
  // ログアウトのたびに進める。確認の途中でログアウトされたら、古い確認結果で signedIn に戻さない
  let generation = 0

  /** この端末のセッションを破棄する。ログアウトがサーバに届かなくても（通信エラー等）端末からは必ず消す */
  async function endLocalSession(): Promise<void> {
    generation++
    inflight = null
    const { error } = await supabase.auth.signOut({ scope: 'local' })
    if (error) localStorage.removeItem(AUTH_STORAGE_KEY)
  }

  async function loadMember(session: Session): Promise<void> {
    const gen = generation
    const { data, error } = await supabase
      .from('household_members')
      .select('household_id, person_key')
      .eq('user_id', session.user.id)
      .maybeSingle()

    if (gen !== generation) return
    if (error) {
      set({ status: 'signedOut', ...signedOutState, error: CHECK_FAILED })
      return
    }
    if (!data) {
      // ログインはできても世帯に紐付いていない人は使えない（RLS でも何も見えない）
      await endLocalSession()
      set({ status: 'signedOut', ...signedOutState, error: NOT_A_MEMBER })
      return
    }
    set({
      status: 'signedIn',
      userId: session.user.id,
      username: emailToUsername(session.user.email),
      householdId: data.household_id,
      personKey: data.person_key as PersonKey,
      error: '',
    })
  }

  function applySession(session: Session | null): Promise<void> {
    if (!session) {
      generation++
      inflight = null
      set(s => ({ status: 'signedOut', ...signedOutState, error: s.error }))
      return Promise.resolve()
    }
    const userId = session.user.id
    const { status, userId: current } = get()
    if (status === 'signedIn' && current === userId) return Promise.resolve() // トークン更新など
    if (inflight?.userId === userId) return inflight.promise
    const promise = loadMember(session).finally(() => {
      if (inflight?.promise === promise) inflight = null
    })
    inflight = { userId, promise }
    return promise
  }

  return {
    status: 'loading',
    ...signedOutState,
    error: '',

    init: () => {
      localStorage.removeItem(LEGACY_STORAGE_KEY)
      // 起動時の INITIAL_SESSION・ログイン・ログアウト・トークン更新がすべてここに来る。
      // コールバック内で Supabase を await すると supabase-js がデッドロックするため、処理は後回しにする。
      const { data } = supabase.auth.onAuthStateChange((_event, session) => {
        setTimeout(() => void applySession(session), 0)
      })
      return () => data.subscription.unsubscribe()
    },

    signIn: async (username, password) => {
      set({ error: '' })
      const email = usernameToEmail(username)
      if (!email) return INVALID_LOGIN
      const { data, error } = await supabase.auth.signInWithPassword({ email, password })
      if (error || !data.session) return signInErrorMessage(error)
      await applySession(data.session)
      return get().status === 'signedIn' ? null : get().error || CHECK_FAILED
    },

    // scope: 'local' … この端末だけログアウトする（既定の global だと夫のスマホ等もログアウトされる）
    signOut: async () => {
      await endLocalSession()
      set({ status: 'signedOut', ...signedOutState, error: '' })
    },
  }
})
