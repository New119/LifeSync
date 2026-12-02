import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { beforeEach, expect, it, vi } from 'vitest'
import App from '../src/App'
import { CalendarRenderBoundary } from '../src/features/calendar/CalendarRenderBoundary'
import { eventFixture } from './fixtures/events'
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status })
function setup(items = [eventFixture()]) {
  const fetcher = vi
    .fn()
    .mockImplementation((url: string) =>
      Promise.resolve(
        json(
          url.endsWith('/categories')
            ? { items: [] }
            : url.includes('/transactions?')
              ? {
                  items: [],
                  total: 0,
                  limit: 50,
                  offset: 0,
                  income_yen: 0,
                  expense_yen: 0,
                }
              : url.endsWith('/health')
                ? { status: 'ok' }
                : url.includes('?')
                  ? { items, total: items.length, limit: 100, offset: 0 }
                  : eventFixture(),
        ),
      ),
    )
  vi.stubGlobal('fetch', fetcher)
  render(
    <MemoryRouter initialEntries={['/calendar?date=2026-11-22&view=month']}>
      <App />
    </MemoryRouter>,
  )
  return fetcher
}
beforeEach(() => {
  window.history.replaceState(null, '', '/')
})
it('月・週・日を切替え、前後・今日・日付選択が動く', async () => {
  setup([])
  expect(
    await screen.findByText('この日の予定はありません', {}, { timeout: 5000 }),
  ).toBeInTheDocument()
  for (const view of ['week', 'day', 'month']) {
    fireEvent.change(screen.getByLabelText('表示'), { target: { value: view } })
    await waitFor(() =>
      expect(
        document.querySelector(
          view === 'month'
            ? '.fc-dayGridMonth-view'
            : view === 'week'
              ? '.fc-timeGridWeek-view'
              : '.fc-timeGridDay-view',
        ),
      ).toBeInTheDocument(),
    )
  }
  fireEvent.click(screen.getByRole('button', { name: '次へ' }))
  expect(screen.getByLabelText('選択日')).toHaveValue('2026-12-22')
  fireEvent.click(screen.getByRole('button', { name: '前へ' }))
  expect(screen.getByLabelText('選択日')).toHaveValue('2026-11-22')
  fireEvent.click(screen.getByRole('button', { name: '今日' }))
  expect(screen.getByLabelText('選択日')).not.toHaveValue('')
}, 10000)
it('詳細は全期間の支出合計と件数・メモをテキスト表示する', async () => {
  setup()
  const list = screen.getByRole('region', { name: '選択日の予定' })
  fireEvent.click(await within(list).findByRole('button', { name: /休日/ }))
  const dialog = await screen.findByRole('dialog', { name: '予定の詳細' })
  expect(await within(dialog).findByText('￥2,000')).toBeInTheDocument()
  expect(within(dialog).getByText('2件')).toBeInTheDocument()
  expect(within(dialog).getByText('紐付いた支出（全期間）')).toBeInTheDocument()
})
it('不正な期間を送信せず、通信失敗で入力を保持する', async () => {
  const fetcher = setup([])
  fireEvent.click(screen.getByRole('button', { name: /予定を追加/ }))
  fireEvent.change(screen.getByLabelText('件名'), { target: { value: '外出' } })
  fireEvent.click(screen.getByRole('radio', { name: '終日' }))
  fireEvent.change(screen.getByLabelText('終了日'), {
    target: { value: '2026-11-21' },
  })
  fireEvent.click(screen.getByRole('button', { name: '保存' }))
  expect(await screen.findByText(/終了日は開始日以降/)).toBeInTheDocument()
  expect(
    fetcher.mock.calls.filter(([, init]) => init?.method === 'POST'),
  ).toHaveLength(0)
  fireEvent.change(screen.getByLabelText('終了日'), {
    target: { value: '2026-11-22' },
  })
  fetcher.mockImplementation((url: string, init?: RequestInit) =>
    init?.method === 'POST'
      ? Promise.reject(new Error('offline'))
      : Promise.resolve(
          json(
            url.endsWith('/health')
              ? { status: 'ok' }
              : { items: [], total: 0, limit: 100, offset: 0 },
          ),
        ),
  )
  fireEvent.click(screen.getByRole('button', { name: '保存' }))
  expect(await screen.findByText(/登録済みの可能性/)).toBeInTheDocument()
  expect(screen.getByLabelText('件名')).toHaveValue('外出')
  expect(
    fetcher.mock.calls.filter(([, init]) => init?.method === 'POST'),
  ).toHaveLength(1)
}, 10000)
it('409では入力を保持し、最新を確認するまで古いversionを再送しない', async () => {
  const fetcher = setup()
  fireEvent.click(
    await within(
      screen.getByRole('region', { name: '選択日の予定' }),
    ).findByRole('button', { name: /休日/ }),
  )
  fireEvent.click(await screen.findByRole('button', { name: '編集' }))
  fireEvent.change(screen.getByLabelText('件名'), {
    target: { value: '自分の変更' },
  })
  fetcher.mockImplementation((url: string, init?: RequestInit) =>
    Promise.resolve(
      init?.method === 'PATCH'
        ? json({ error: { fields: [] } }, 409)
        : json(
            url.endsWith('/health')
              ? { status: 'ok' }
              : eventFixture({ title: '他の変更', version: 2 }),
          ),
    ),
  )
  fireEvent.click(screen.getByRole('button', { name: '保存' }))
  expect(await screen.findByText(/別の操作で予定が変更/)).toBeInTheDocument()
  expect(screen.getByLabelText('件名')).toHaveValue('自分の変更')
  fireEvent.click(screen.getByRole('button', { name: '保存' }))
  expect(
    fetcher.mock.calls.filter(([, init]) => init?.method === 'PATCH'),
  ).toHaveLength(1)
  fireEvent.click(screen.getByRole('button', { name: '最新状態を確認' }))
  expect(await screen.findByText('他の変更')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '最新状態で再編集' }))
  fireEvent.click(
    screen.getByRole('button', { name: '破棄して最新状態から編集' }),
  )
  expect(screen.getByLabelText('件名')).toHaveValue('他の変更')
  // ~2s alone (FullCalendar in jsdom); same per-test budget as the other heavy render above.
}, 10000)
it('422の項目エラーを対応する入力欄へ表示する', async () => {
  const fetcher = setup([])
  fireEvent.click(screen.getByRole('button', { name: /予定を追加/ }))
  fireEvent.change(screen.getByLabelText('件名'), { target: { value: '入力' } })
  fetcher.mockResolvedValue(
    json(
      { error: { fields: [{ path: 'title', message: 'SQL secret' }] } },
      422,
    ),
  )
  fireEvent.click(screen.getByRole('button', { name: '保存' }))
  await waitFor(() =>
    expect(screen.getByLabelText('件名')).toHaveAttribute(
      'aria-invalid',
      'true',
    ),
  )
  expect(screen.queryByText('SQL secret')).not.toBeInTheDocument()
})
it('遅い古い一覧応答が新しい範囲を上書きしない', async () => {
  let resolveOld: (value: Response) => void = () => {}
  vi.stubGlobal(
    'fetch',
    vi.fn().mockImplementation((url: string) =>
      url.endsWith('/health')
        ? Promise.resolve(json({ status: 'ok' }))
        : url.includes('from=2026-10')
          ? new Promise<Response>((resolve) => {
              resolveOld = resolve
            })
          : Promise.resolve(
              json({ items: [], total: 0, limit: 100, offset: 0 }),
            ),
    ),
  )
  render(
    <MemoryRouter initialEntries={['/calendar?date=2026-11-22']}>
      <App />
    </MemoryRouter>,
  )
  expect(await screen.findByText('予定を読み込んでいます…')).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: '次へ' }))
  await screen.findByText('この日の予定はありません')
  await act(async () =>
    resolveOld(
      json({
        items: [eventFixture({ title: '古い結果' })],
        total: 1,
        limit: 100,
        offset: 0,
      }),
    ),
  )
  expect(screen.queryByText('古い結果')).not.toBeInTheDocument()
})

it('描画の失敗は安全な案内に変え、内部例外を表示しない', () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  function BrokenCalendar(): never {
    throw new Error('private internal details')
  }
  render(
    <CalendarRenderBoundary>
      <BrokenCalendar />
    </CalendarRenderBoundary>,
  )
  expect(screen.getByRole('alert')).toHaveTextContent(
    'カレンダーを読み込めませんでした。',
  )
  expect(
    screen.getByRole('button', { name: 'カレンダー画面を再読み込み' }),
  ).toBeInTheDocument()
  expect(screen.queryByText('private internal details')).not.toBeInTheDocument()
})

it('スマホは月／日の切替で、月の日付タップは選択のみ、一覧に開始〜終了時刻を出す', async () => {
  const original = window.matchMedia
  window.matchMedia = ((query: string) => ({
    ...original(query),
    matches: true,
  })) as typeof window.matchMedia
  try {
    setup([
      eventFixture({
        title: '朝の打合せ',
        all_day: false,
        start_date: null,
        end_date: null,
        start_at: '2026-11-22T00:00:00Z',
        end_at: '2026-11-22T01:30:00Z',
      }),
    ])
    const list = screen.getByRole('region', { name: '選択日の予定' })
    const item = await within(list).findByRole(
      'button',
      { name: /朝の打合せ/ },
      { timeout: 5000 },
    )
    expect(item).toHaveTextContent('09:00〜10:30')
    const select = screen.getByLabelText('表示')
    expect(
      within(select)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['月', '日'])
    fireEvent.click(
      await screen.findByRole('button', { name: /^2026-11-21を選択/ }),
    )
    expect(screen.getByLabelText('選択日')).toHaveValue('2026-11-21')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    fireEvent.change(select, { target: { value: 'day' } })
    await waitFor(() =>
      expect(document.querySelector('.fc-timeGridDay-view')).toBeInTheDocument(),
    )
  } finally {
    window.matchMedia = original
  }
}, 10000)
