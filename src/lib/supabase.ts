import { createClient } from '@supabase/supabase-js'

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string

/** ログインのセッションを保存する localStorage のキー。ログアウトがサーバに届かないときに直接消せるよう固定する */
export const AUTH_STORAGE_KEY = 'lifolio-session'

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: { storageKey: AUTH_STORAGE_KEY },
})
