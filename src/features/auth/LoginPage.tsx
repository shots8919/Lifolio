import { useState, useEffect, useRef } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useAuthStore } from '@/stores/authStore'
import NekoIcon from '@/components/ui/NekoIcon'

/** ログイン後の戻り先。アプリ内のパスだけを許す（外部URLや /login 自身は使わない） */
function returnPath(state: unknown): string {
  const from = (state as { from?: unknown } | null)?.from
  return typeof from === 'string' && from.startsWith('/') && !from.startsWith('//') && !from.startsWith('/login')
    ? from
    : '/'
}

export default function LoginPage() {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [shake, setShake] = useState(false)
  const navigate = useNavigate()
  const location = useLocation()
  const status = useAuthStore(s => s.status)
  const storeError = useAuthStore(s => s.error)
  const signIn = useAuthStore(s => s.signIn)
  const usernameRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (status === 'signedIn') navigate(returnPath(location.state), { replace: true })
  }, [status, navigate, location.state])

  useEffect(() => {
    usernameRef.current?.focus()
  }, [])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!username || !password) return
    setLoading(true)
    setError('')
    const message = await signIn(username, password)
    setLoading(false)
    if (message) {
      setError(message)
      setPassword('')
      triggerShake()
    }
    // 成功時は status が signedIn になり、上の useEffect で元のページへ移動する
  }

  const triggerShake = () => {
    setShake(true)
    setTimeout(() => setShake(false), 400)
  }

  return (
    <div
      className="min-h-screen flex items-center justify-center p-4"
      style={{ background: 'var(--nav-bg)' }}
    >
      <div
        className={`w-full max-w-sm rounded-2xl p-8 shadow-2xl ${shake ? 'animate-shake' : ''}`}
        style={{ background: 'var(--surface)' }}
      >
        {/* Logo */}
        <div className="flex flex-col items-center mb-8">
          <div
            className="w-12 h-12 rounded-xl flex items-center justify-center mb-3"
            style={{ background: 'var(--shota)' }}
          >
            <NekoIcon size={26} />
          </div>
          <h1 className="text-xl font-bold tracking-tight" style={{ color: 'var(--text)' }}>
            Lifo<span style={{ color: 'var(--shota)' }}>lio</span>
          </h1>
          <p className="text-[11px] mt-1 tracking-widest uppercase" style={{ color: 'var(--muted)' }}>
            HOME MANAGEMENT SYSTEM
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-medium mb-1.5" style={{ color: 'var(--muted)' }}>
              ユーザー名
            </label>
            <input
              ref={usernameRef}
              type="text"
              value={username}
              onChange={e => setUsername(e.target.value)}
              className="w-full h-10 px-3 rounded-lg text-sm outline-none transition-colors"
              style={{ border: '1px solid var(--border)', color: 'var(--text)', background: 'var(--surface)' }}
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              disabled={loading}
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1.5" style={{ color: 'var(--muted)' }}>
              パスワード
            </label>
            <input
              type="password"
              value={password}
              onChange={e => setPassword(e.target.value)}
              className="w-full h-10 px-3 rounded-lg text-sm outline-none transition-colors"
              style={{ border: '1px solid var(--border)', color: 'var(--text)', background: 'var(--surface)' }}
              autoComplete="current-password"
              disabled={loading}
            />
          </div>

          {(error || storeError) && (
            <p role="alert" className="text-xs font-medium" style={{ color: 'var(--danger)' }}>{error || storeError}</p>
          )}

          <button
            type="submit"
            disabled={loading || status === 'loading' || !username || !password}
            className="w-full h-10 rounded-lg text-sm font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50 mt-2"
            style={{ background: 'var(--shota)' }}
          >
            {loading ? 'ログイン中...' : 'ログイン'}
          </button>
        </form>
      </div>

    </div>
  )
}
