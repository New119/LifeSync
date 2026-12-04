import { afterEach, expect, it, vi } from 'vitest'
import {
  planAria,
  planLabel,
  plansFrom,
  plansOn,
} from '../src/features/calendar/useRecurringPlans'
import {
  checkedMonthItem,
  checkedTemplate,
  listMonth,
  RecurringApiError,
} from '../src/features/recurring/recurringApi'
import {
  initialRecurring,
  recurringCreate,
  recurringPatch,
  validateRecurring,
} from '../src/features/recurring/recurringForm'
import {
  dayOfMonthLabel,
  earliestStart,
  isStopped,
  plannedTotals,
  recurringDeleteWarning,
  recurringLabel,
} from '../src/features/recurring/recurringFormat'
import {
  getTransaction,
  TransactionApiError,
} from '../src/features/transactions/transactionApi'
import {
  plannedFixture,
  recordedFixture,
  skippedFixture,
  TEMPLATE_ID,
  templateFixture,
} from './fixtures/recurring'
import { categories, transactionFixture } from './fixtures/transactions'

afterEach(() => {
  vi.unstubAllGlobals()
})

const CARD = 'e1000000-0000-4000-8000-000000000001'

it('定期と月の項目の応答を検証し、状態と記録の対応が矛盾するものを拒否する', () => {
  expect(checkedTemplate(templateFixture())).toEqual(templateFixture())
  expect(checkedMonthItem(plannedFixture()).status).toBe('planned')
  expect(checkedMonthItem(recordedFixture()).status).toBe('recorded')
  expect(checkedMonthItem(skippedFixture()).status).toBe('skipped')
  for (const bad of [
    templateFixture({ card_id: CARD, card_name: 'メインカード' }), // bank + card
    templateFixture({ card_id: CARD, card_name: null }),
    templateFixture({ end_on: '2026-09-30' }), // before start_on
    templateFixture({ day_of_month: 32 }),
    templateFixture({ amount_yen: 0 }),
  ])
    expect(() => checkedTemplate(bad)).toThrow(RecurringApiError)
  expect(
    checkedTemplate(
      templateFixture({
        payment_method: 'credit_card',
        card_id: CARD,
        card_name: 'メインカード',
      }),
    ).card_name,
  ).toBe('メインカード')
  for (const bad of [
    plannedFixture({ occurrence_id: recordedFixture().occurrence_id }),
    recordedFixture({ transaction_id: null }),
    recordedFixture({ occurrence_version: null }),
    skippedFixture({ transaction_id: recordedFixture().transaction_id }),
    plannedFixture({ scheduled_on: '2026-12-01' }), // outside its month
    plannedFixture({ status: 'pending' as never }),
  ])
    expect(() => checkedMonthItem(bad)).toThrow(RecurringApiError)
})

it('月の一覧は別の月の項目を含む応答を拒否する', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(
      Response.json({ items: [plannedFixture({ month: '2026-12', scheduled_on: '2026-12-27' })] }),
    ),
  )
  await expect(listMonth('2026-11')).rejects.toBeInstanceOf(RecurringApiError)
})

it('取引のrecurringを検証し、省略はnullとして扱う', async () => {
  const recurring = { template_id: TEMPLATE_ID, name: '家賃', month: '2026-11' }
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(Response.json(transactionFixture({ recurring }))),
  )
  expect((await getTransaction(transactionFixture().id)).recurring).toEqual(recurring)
  const { recurring: _omit, ...legacy } = transactionFixture()
  void _omit
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(legacy)))
  expect((await getTransaction(legacy.id)).recurring).toBeNull()
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(
      Response.json(transactionFixture({ recurring: { ...recurring, month: '2026-13' } })),
    ),
  )
  await expect(getTransaction(legacy.id)).rejects.toBeInstanceOf(TransactionApiError)
})

it('定期の入力を検証し、カードはカード払いの支出だけに付ける', () => {
  // The test clock is 2026-11-14 JST.
  expect(earliestStart('2026-11-14')).toBe('2025-11-14')
  const values = {
    ...initialRecurring(),
    name: ' 家賃 ',
    amount: '80000',
    category_id: categories[0].id,
  }
  const ok = validateRecurring(values, categories)
  expect(ok.payload).toEqual({
    name: '家賃',
    kind: 'expense',
    amount_yen: 80000,
    category_id: categories[0].id,
    payment_method: 'bank',
    card_id: null,
    day_of_month: 27,
    start_on: '2026-11-14',
    end_on: null,
    note: '',
  })
  expect(recurringCreate(ok.payload!)).not.toHaveProperty('card_id')
  expect(recurringCreate(ok.payload!)).not.toHaveProperty('end_on')
  // A card left over from credit_card is dropped for another method.
  expect(validateRecurring({ ...values, card_id: CARD }, categories).payload?.card_id).toBeNull()
  expect(
    validateRecurring(
      { ...values, payment_method: 'credit_card', card_id: CARD },
      categories,
    ).payload?.card_id,
  ).toBe(CARD)
  const bad = validateRecurring(
    {
      ...values,
      name: '',
      amount: '1.5',
      kind: 'income',
      day_of_month: '0',
      start_on: '2025-11-13',
      end_on: '2025-11-01',
      note: 'x'.repeat(501),
    },
    categories,
  )
  expect(bad.payload).toBeUndefined()
  expect(Object.keys(bad.errors).sort()).toEqual(
    ['amount', 'category_id', 'day_of_month', 'end_on', 'name', 'note', 'start_on'].sort(),
  )
  expect(bad.errors.category_id).toBe('収入のカテゴリを選択してください。')
  // An unchanged old start date stays valid on edit.
  const old = templateFixture({ start_on: '2025-01-01' })
  expect(validateRecurring(initialRecurring(old), categories, old).payload).toBeDefined()
})

it('変更した項目だけをPATCHで送る', () => {
  const row = templateFixture()
  const { payload } = validateRecurring(
    { ...initialRecurring(row), amount: '82000', end_on: '2027-03-31' },
    categories,
    row,
  )
  expect(recurringPatch(payload!, row)).toEqual({
    expected_version: 1,
    amount_yen: 82000,
    end_on: '2027-03-31',
  })
})

it('これからの合計は予定だけを数え、表示用の文言を作る', () => {
  const items = [
    plannedFixture(),
    plannedFixture({ template_id: 'f1000000-0000-4000-8000-000000000009', kind: 'income', amount_yen: 30000 }),
    recordedFixture(),
    skippedFixture(),
  ]
  expect(plannedTotals(items)).toEqual({ expense: 80000, income: 30000 })
  expect(dayOfMonthLabel(31)).toBe('毎月末日')
  expect(dayOfMonthLabel(5)).toBe('毎月5日')
  expect(isStopped({ end_on: '2026-11-14' }, '2026-11-14')).toBe(true)
  expect(isStopped({ end_on: '2026-11-15' }, '2026-11-14')).toBe(false)
  expect(isStopped({ end_on: null }, '2026-11-14')).toBe(false)
  const recurring = { template_id: TEMPLATE_ID, name: '家賃', month: '2026-11' }
  expect(recurringLabel(recurring)).toBe('定期：家賃')
  expect(recurringDeleteWarning(recurring)).toBe(
    'この取引を削除すると、家賃の11月分はスキップになります（自動で作り直しません）。',
  )
})

it('カレンダーには予定の月だけを支払日に1回表示する', () => {
  const plans = plansFrom([
    [plannedFixture(), recordedFixture(), skippedFixture()],
    [plannedFixture()],
  ])
  expect(plans).toHaveLength(1)
  expect(plansOn(plans, '2026-11-27')).toEqual(plans)
  expect(plansOn(plans, '2026-11-05')).toEqual([])
  expect(planLabel(plans[0])).toBe('定期：家賃 ￥80,000（予定）')
  expect(planAria(plans)).toBe('、定期：家賃 ￥80,000（予定）')
  const income = plansFrom([[plannedFixture({ kind: 'income', name: '仕送り' })]])
  expect(planLabel(income[0])).toBe('定期：仕送り ￥80,000（予定・収入）')
})
