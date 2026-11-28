import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { Button } from '../../components/ui/Form'
import {
  getAuthSession,
  logout,
  UNAUTHENTICATED_EVENT,
  type AuthMode,
} from '../../lib/auth'
import { AuthContext } from './AuthContext'
import { LoginPage } from './LoginPage'

type State =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'login'; notice?: string }
  | { status: 'ready'; mode: AuthMode }

export function AuthGate({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State>({ status: 'loading' })
  const apply = useCallback((notice?: string) => {
    return getAuthSession().then(
      (session) =>
        setState(
          session.authenticated
            ? { status: 'ready', mode: session.mode }
            : { status: 'login', notice },
        ),
      () => setState({ status: 'error' }),
    )
  }, [])
  const refresh = useCallback(
    (notice?: string) => {
      setState({ status: 'loading' })
      return apply(notice)
    },
    [apply],
  )
  useEffect(() => {
    void apply()
    const expired = () =>
      setState({
        status: 'login',
        notice:
          'ログインの有効期限が切れました。もう一度ログインしてください。',
      })
    window.addEventListener(UNAUTHENTICATED_EVENT, expired)
    return () => window.removeEventListener(UNAUTHENTICATED_EVENT, expired)
  }, [apply])
  const signOut = useCallback(async () => {
    await logout()
    setState({ status: 'login', notice: 'ログアウトしました。' })
  }, [])

  if (state.status === 'loading')
    return (
      <p className="auth-loading" role="status">
        接続を確認しています…
      </p>
    )
  if (state.status === 'error')
    return (
      <main className="login-page" id="main">
        <div className="login-card">
          <h1>接続できません</h1>
          <p role="alert">LifeSyncのサーバーに接続できませんでした。</p>
          <Button variant="primary" onClick={() => void refresh()}>
            再試行
          </Button>
        </div>
      </main>
    )
  if (state.status === 'login')
    return <LoginPage notice={state.notice} onSuccess={() => apply()} />
  return (
    <AuthContext.Provider value={{ mode: state.mode, signOut }}>
      {children}
    </AuthContext.Provider>
  )
}
