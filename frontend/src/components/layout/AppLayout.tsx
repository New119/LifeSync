import { useEffect, useRef, useState } from 'react'
import { Link, matchPath, Outlet, useLocation } from 'react-router'
import { Navigation } from './Navigation'
import { destinations } from '../../lib/navigation'
import { ApiStatus } from './ApiStatus'
import { Button } from '../ui/Form'
import { Dialog } from '../ui/Dialog'
import { Icon } from '../ui/Icon'
import { UrlStateProvider } from './UrlStateProvider'
import { useAuth } from '../../features/auth/AuthContext'

export function AppLayout() {
  const { pathname } = useLocation()
  const [expanded, setExpanded] = useState(false)
  const [about, setAbout] = useState(false)
  const mainRef = useRef<HTMLElement>(null)
  const initialPath = useRef(pathname)
  const menuRef = useRef<HTMLButtonElement>(null)
  const { mode, signOut } = useAuth()
  const [signingOut, setSigningOut] = useState(false)
  useEffect(() => {
    const title =
      destinations.find((item) =>
        matchPath({ path: item.to, end: true }, pathname),
      )?.label ??
      // Pages reached from another screen, not the navigation (LS-15, LS-16).
      (matchPath({ path: '/cards', end: true }, pathname)
        ? 'カードの請求'
        : matchPath({ path: '/recurring', end: true }, pathname)
          ? '定期の支払い・収入'
          : 'ページが見つかりません')
    document.title = `${title} | LifeSync`
    if (initialPath.current !== pathname) {
      mainRef.current?.querySelector('h1')?.focus()
      initialPath.current = pathname
    }
  }, [pathname])

  return (
    <div className="app-shell">
      <a href="#main" className="skip-link">
        本文へスキップ
      </a>
      <aside
        className="sidebar"
        aria-label="サイドバー"
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            setExpanded(false)
            menuRef.current?.focus()
          }
        }}
      >
        <Link to="/" className="brand" aria-label="LifeSync ホーム">
          <span className="brand-mark" aria-hidden="true">
            L<span />
          </span>
          <span>LifeSync</span>
        </Link>
        <p className="sidebar-caption">マイワークスペース</p>
        <div
          id="desktop-navigation"
          className={
            expanded ? 'tablet-navigation expanded' : 'tablet-navigation'
          }
        >
          <Navigation onNavigate={() => setExpanded(false)} />
        </div>
        <div className="sidebar-note">
          <span className="local-dot" aria-hidden="true" />
          {mode === 'remote' ? (
            <>
              リモート接続<p>Tailscale経由・ログイン中</p>
            </>
          ) : (
            <>
              ローカルワークスペース<p>あなたのPCで動作しています</p>
            </>
          )}
        </div>
      </aside>
      <div className="workspace">
        <div className="topbar">
          <Button
            ref={menuRef}
            className="tablet-menu"
            aria-label="ナビゲーションを開閉"
            aria-expanded={expanded}
            aria-controls="desktop-navigation"
            onClick={() => setExpanded(!expanded)}
          >
            <Icon name="menu" />
          </Button>
          <span className="topbar-brand">LifeSync</span>
          <span className="topbar-caption">
            カレンダーと家計管理をひとつに。
          </span>
          <Button className="about-button" onClick={() => setAbout(true)}>
            <Icon name="info" />
            <span>LifeSyncについて</span>
          </Button>
        </div>
        {expanded && (
          <div
            className="tablet-dismiss"
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                setExpanded(false)
                menuRef.current?.focus()
              }
            }}
          >
            <Button
              onClick={() => {
                setExpanded(false)
                menuRef.current?.focus()
              }}
            >
              ナビゲーションを閉じる
            </Button>
          </div>
        )}
        <main id="main" ref={mainRef} tabIndex={-1} className="main-content">
          <UrlStateProvider>
            <Outlet />
          </UrlStateProvider>
        </main>
        <footer className="app-footer">
          <ApiStatus />
          <span>Asia/Tokyo · JPY</span>
          {mode === 'public' && (
            <Link className="footer-link" to="/account">
              アカウント
            </Link>
          )}
          {mode !== 'local' && (
            <Button
              className="logout-button"
              disabled={signingOut}
              onClick={() => {
                setSigningOut(true)
                void signOut().finally(() => setSigningOut(false))
              }}
            >
              {signingOut ? 'ログアウト中…' : 'ログアウト'}
            </Button>
          )}
        </footer>
      </div>
      <Navigation mobile />
      <Dialog
        open={about}
        onClose={() => setAbout(false)}
        title="LifeSyncについて"
        description="カレンダーと家計管理をひとつに。"
      >
        <div className="about-content">
          <p>
            ホーム・カレンダー・シフト・家計簿・予算を、共通ナビゲーションから移動できます。
          </p>
          <p>
            予定と収支の記録、予定への支出の紐付け、ホームの月次集計と予算管理を利用できます。
          </p>
          <p>
            画面で選んだ月や日付はURLに保持されます。ブラウザの戻る・進むでも復元できます。
          </p>
        </div>
      </Dialog>
    </div>
  )
}
