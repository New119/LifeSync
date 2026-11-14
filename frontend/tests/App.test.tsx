import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { BrowserRouter, MemoryRouter, useNavigate } from 'react-router'
import { beforeEach, expect, it, vi } from 'vitest'
import App from '../src/App'
import { useUrlState } from '../src/lib/url-state'
import { UrlStateProvider } from '../src/components/layout/UrlStateProvider'

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockImplementation((url: string) =>
        Promise.resolve(
          new Response(
            JSON.stringify(
              url.includes('/events')
                ? { items: [], total: 0, limit: 100, offset: 0 }
                : { status: 'ok' },
            ),
          ),
        ),
      ),
  )
})

it.each([
  ['/', 'ホーム'],
  ['/calendar', 'カレンダー'],
  ['/transactions', '家計簿'],
  ['/budget', '予算'],
  ['/unknown', 'ページが見つかりません'],
])('%sの画面を表示する', (path, name) => {
  render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  )
  expect(screen.getByRole('heading', { level: 1, name })).toBeInTheDocument()
})

it('API接続結果を日本語で表示し、ページ移動で再取得しない', async () => {
  render(
    <MemoryRouter>
      <App />
    </MemoryRouter>,
  )
  expect(await screen.findByText('API接続：正常')).toBeInTheDocument()
  const nav = screen.getByRole('navigation', { name: 'メインナビゲーション' })
  for (const label of ['カレンダー', '家計簿', '予算', 'ホーム']) {
    fireEvent.click(within(nav).getByRole('link', { name: label }))
    expect(
      screen.getByRole('heading', { level: 1, name: label }),
    ).toBeInTheDocument()
    expect(within(nav).getByRole('link', { name: label })).toHaveAttribute(
      'aria-current',
      'page',
    )
    expect(
      within(nav)
        .getAllByRole('link')
        .filter((link) => link.hasAttribute('aria-current')),
    ).toHaveLength(1)
  }
  expect(
    vi.mocked(fetch).mock.calls.filter(([url]) => url === '/api/v1/health'),
  ).toHaveLength(1)
})

it('通信失敗を表示する', async () => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
  render(
    <MemoryRouter>
      <App />
    </MemoryRouter>,
  )
  expect(
    await screen.findByText(/バックエンドの起動を確認/),
  ).toBeInTheDocument()
})

it('404からホームに戻れる', () => {
  render(
    <MemoryRouter initialEntries={['/missing']}>
      <App />
    </MemoryRouter>,
  )
  fireEvent.click(screen.getByRole('link', { name: 'ホームに戻る' }))
  expect(
    screen.getByRole('heading', { level: 1, name: 'ホーム' }),
  ).toHaveFocus()
})

it('URLの日付と表示を復元する', () => {
  render(
    <MemoryRouter initialEntries={['/calendar?date=2026-11-12&view=week']}>
      <App />
    </MemoryRouter>,
  )
  expect(screen.getByLabelText('選択日')).toHaveValue('2026-11-12')
  expect(screen.getByLabelText('表示')).toHaveValue('week')
})

it('URLの月と種別を復元する', () => {
  render(
    <MemoryRouter initialEntries={['/transactions?month=2026-11&type=expense']}>
      <App />
    </MemoryRouter>,
  )
  expect(screen.getByLabelText('対象月')).toHaveValue('2026-11')
  expect(screen.getByLabelText('種別')).toHaveValue('expense')
})

it.each(['/', '/budget'])('%sで月を復元する', (path) => {
  render(
    <MemoryRouter initialEntries={[`${path}?month=2024-02`]}>
      <App />
    </MemoryRouter>,
  )
  expect(screen.getByLabelText('対象月')).toHaveValue('2024-02')
})

it('月変更をURLへ反映しpopstateで戻る・進むを復元する', () => {
  window.history.replaceState(
    null,
    '',
    '/transactions?month=2026-11&type=expense&category_id=keep',
  )
  render(
    <BrowserRouter>
      <App />
    </BrowserRouter>,
  )
  fireEvent.change(screen.getByLabelText('対象月'), {
    target: { value: '2026-12' },
  })
  expect(window.location.search).toContain('month=2026-12')
  expect(window.location.search).toContain('category_id=keep')
  fireEvent.change(screen.getByLabelText('種別'), {
    target: { value: 'income' },
  })
  expect(window.location.search).toContain('type=income')
  act(() => {
    window.history.replaceState(
      null,
      '',
      '/transactions?month=2026-11&type=expense',
    )
    window.dispatchEvent(new PopStateEvent('popstate'))
  })
  expect(screen.getByLabelText('対象月')).toHaveValue('2026-11')
  expect(screen.getByLabelText('種別')).toHaveValue('expense')
  act(() => {
    window.history.replaceState(
      null,
      '',
      '/transactions?month=2026-12&type=income',
    )
    window.dispatchEvent(new PopStateEvent('popstate'))
  })
  expect(screen.getByLabelText('対象月')).toHaveValue('2026-12')
  expect(screen.getByLabelText('種別')).toHaveValue('income')
  fireEvent.change(screen.getByLabelText('種別'), { target: { value: 'all' } })
  expect(window.location.search).not.toContain('type=')
})

it('日付と表示の変更をURLへ反映する', () => {
  window.history.replaceState(null, '', '/calendar?date=2026-11-12&view=month')
  render(
    <BrowserRouter>
      <App />
    </BrowserRouter>,
  )
  fireEvent.change(screen.getByLabelText('選択日'), {
    target: { value: '2024-02-29' },
  })
  fireEvent.change(screen.getByLabelText('表示'), { target: { value: 'day' } })
  expect(window.location.search).toBe('?date=2024-02-29&view=day')
})

it('不正クエリを安全な既定値に戻す', () => {
  render(
    <MemoryRouter initialEntries={['/calendar?date=2026-02-30&view=script']}>
      <App />
    </MemoryRouter>,
  )
  expect(screen.getByLabelText('選択日')).not.toHaveValue('2026-02-30')
  expect(screen.getByLabelText('表示')).toHaveValue('month')
})

it('タブレットナビの開閉状態を示す', () => {
  render(
    <MemoryRouter>
      <App />
    </MemoryRouter>,
  )
  const button = screen.getByRole('button', { name: 'ナビゲーションを開閉' })
  expect(button).toHaveAttribute('aria-expanded', 'false')
  fireEvent.click(button)
  expect(button).toHaveAttribute('aria-expanded', 'true')
  fireEvent.keyDown(screen.getByLabelText('サイドバー'), { key: 'Escape' })
  expect(button).toHaveAttribute('aria-expanded', 'false')
})

function HistoryControls() {
  const navigate = useNavigate()
  return (
    <>
      <button onClick={() => navigate(-1)}>戻る</button>
      <button onClick={() => navigate(1)}>進む</button>
    </>
  )
}

it('履歴の戻る・進むで月と種別を復元する', () => {
  render(
    <MemoryRouter initialEntries={['/transactions?month=2026-11&type=expense']}>
      <HistoryControls />
      <App />
    </MemoryRouter>,
  )
  fireEvent.change(screen.getByLabelText('対象月'), {
    target: { value: '2026-12' },
  })
  fireEvent.change(screen.getByLabelText('種別'), {
    target: { value: 'income' },
  })
  fireEvent.click(screen.getByRole('button', { name: '戻る' }))
  expect(screen.getByLabelText('種別')).toHaveValue('expense')
  fireEvent.click(screen.getByRole('button', { name: '戻る' }))
  expect(screen.getByLabelText('対象月')).toHaveValue('2026-11')
  fireEvent.click(screen.getByRole('button', { name: '進む' }))
  expect(screen.getByLabelText('対象月')).toHaveValue('2026-12')
  fireEvent.click(screen.getByRole('button', { name: '進む' }))
  expect(screen.getByLabelText('種別')).toHaveValue('income')
})

it('共通レイアウトから案内ダイアログを開閉できる', () => {
  render(
    <MemoryRouter>
      <App />
    </MemoryRouter>,
  )
  const trigger = screen.getByRole('button', { name: 'LifeSyncについて' })
  trigger.focus()
  fireEvent.click(trigger)
  expect(
    screen.getByRole('dialog', { name: 'LifeSyncについて' }),
  ).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '閉じる' }))
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(trigger).toHaveFocus()
})

it('末尾スラッシュでもルートと文書タイトルが一致する', () => {
  render(
    <MemoryRouter initialEntries={['/calendar/']}>
      <App />
    </MemoryRouter>,
  )
  expect(
    screen.getByRole('heading', { level: 1, name: 'カレンダー' }),
  ).toBeInTheDocument()
  expect(document.title).toBe('カレンダー | LifeSync')
})

function RapidQueryChanges() {
  const { update } = useUrlState()
  return (
    <button
      onClick={() => {
        update({ month: '2026-12' })
        update({ type: 'income' })
      }}
    >
      月と種別を連続変更
    </button>
  )
}

it('再描画前の連続更新でも月と種別を両方保持する', () => {
  window.history.replaceState(
    null,
    '',
    '/transactions?month=2026-11&type=expense&category_id=keep',
  )
  render(
    <BrowserRouter>
      <UrlStateProvider>
        <RapidQueryChanges />
      </UrlStateProvider>
    </BrowserRouter>,
  )
  fireEvent.click(screen.getByRole('button', { name: '月と種別を連続変更' }))
  expect(new URLSearchParams(window.location.search).get('month')).toBe(
    '2026-12',
  )
  expect(new URLSearchParams(window.location.search).get('type')).toBe('income')
  expect(new URLSearchParams(window.location.search).get('category_id')).toBe(
    'keep',
  )
})
