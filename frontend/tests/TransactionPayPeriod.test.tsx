import { render, screen } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { TransactionDialog } from '../src/features/transactions/TransactionDialog'
import { getTransactionDetail } from '../src/features/transactions/transactionApi'
import { categories, transactionFixture } from './fixtures/transactions'

const payPeriod = {
  id: 'f0000000-0000-4000-8000-000000000001',
  version: 1,
  employer_id: 'e0000000-0000-4000-8000-000000000001',
  employer_name: 'カフェ',
  period_start: '2026-11-01',
  period_end: '2026-11-30',
}
const income = transactionFixture({
  kind: 'income',
  category_id: categories[1].id,
})

beforeEach(() => {
  vi.restoreAllMocks()
})
function mockApi(detail: unknown) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) =>
      Response.json(url.endsWith('categories') ? { items: categories } : detail),
    ),
  )
}

it('確定した給与の収入は勤務先と期間を表示し、削除で確定も取り消されると警告する', async () => {
  mockApi({ ...income, pay_period: payPeriod })
  render(
    <TransactionDialog
      session={{ id: income.id, mode: 'delete' }}
      onClose={vi.fn()}
    />,
  )
  expect(
    await screen.findByText('カフェの給与（11月1日〜11月30日勤務分）'),
  ).toBeInTheDocument()
  expect(
    screen.getByText(/給与の確定も取り消されます（シフトは残り、見込みに戻ります）/),
  ).toBeInTheDocument()
  expect(screen.getByText(/この収支を削除すると元に戻せません/)).toBeInTheDocument()
})

it('紐付けのない収入には給与の表示も追加の警告も出さない', async () => {
  mockApi({ ...income, pay_period: null })
  render(
    <TransactionDialog
      session={{ id: income.id, mode: 'delete' }}
      onClose={vi.fn()}
    />,
  )
  expect(await screen.findByText(/この収支を削除すると元に戻せません/)).toBeInTheDocument()
  expect(screen.queryByText(/の給与（/)).toBeNull()
  expect(screen.queryByText(/給与の確定も取り消されます/)).toBeNull()
})

it('確定した給与の収入は編集で種別を変えられない', async () => {
  mockApi({ ...income, pay_period: payPeriod })
  render(
    <TransactionDialog
      session={{ id: income.id, mode: 'edit' }}
      onClose={vi.fn()}
    />,
  )
  const kind = await screen.findByLabelText('収入・支出')
  expect(kind).toBeDisabled()
  expect(screen.getByText('確定した給与の収入は支出に変更できません。')).toBeInTheDocument()
  expect(screen.getByText('カフェの給与（11月1日〜11月30日勤務分）')).toBeInTheDocument()
})

it('紐付けのない収入は種別を変更できる', async () => {
  mockApi({ ...income, pay_period: null })
  render(
    <TransactionDialog
      session={{ id: income.id, mode: 'edit' }}
      onClose={vi.fn()}
    />,
  )
  expect(await screen.findByLabelText('収入・支出')).toBeEnabled()
})

it('pay_periodの形が不正なら詳細を使わない', async () => {
  for (const bad of [
    { ...payPeriod, id: 'x' },
    { ...payPeriod, period_end: '2026-10-01' },
    { ...payPeriod, employer_name: '' },
    { ...payPeriod, version: 0 },
  ]) {
    mockApi({ ...income, pay_period: bad })
    await expect(getTransactionDetail(income.id)).rejects.toMatchObject({
      status: 0,
    })
  }
  mockApi({ ...transactionFixture(), pay_period: payPeriod })
  await expect(getTransactionDetail(income.id)).rejects.toMatchObject({
    status: 0,
  })
  mockApi({ ...income })
  expect((await getTransactionDetail(income.id)).pay_period).toBeNull()
})
