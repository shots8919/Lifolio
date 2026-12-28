import { useEffect } from 'react'
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom'
import { useAuthStore } from '@/stores/authStore'
import LoginPage from '@/features/auth/LoginPage'
import AppLayout from '@/components/layout/AppLayout'
import DashboardPage from '@/pages/DashboardPage'
import CalculatePage from '@/features/account/CalculatePage'
import DataPage from '@/features/account/DataPage'
import AnalysisPage from '@/features/account/AnalysisPage'
import SettingsPage from '@/pages/SettingsPage'
import MealPage from '@/features/meal/MealPage'

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const status = useAuthStore(s => s.status)
  const location = useLocation()
  if (status === 'loading') {
    return (
      <div className="min-h-screen flex items-center justify-center text-sm" style={{ color: 'var(--muted)' }}>
        読み込み中…
      </div>
    )
  }
  if (status === 'signedOut') {
    // ログイン後に元のページへ戻れるように、開こうとしたURLを渡す
    return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />
  }
  return <>{children}</>
}

export default function App() {
  useEffect(() => useAuthStore.getState().init(), [])

  return (
    <BrowserRouter basename="/Lifolio">
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route
          path="/"
          element={
            <ProtectedRoute>
              <AppLayout />
            </ProtectedRoute>
          }
        >
          <Route index element={<DashboardPage />} />
          <Route path="account/calculate" element={<CalculatePage />} />
          <Route path="account/data" element={<DataPage />} />
          <Route path="account/analysis" element={<AnalysisPage />} />
          <Route path="meal/plan" element={<MealPage />} />
          <Route path="meal/recipes" element={<MealPage />} />
          <Route path="meal/preferences" element={<MealPage />} />
          <Route path="settings" element={<SettingsPage />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  )
}
