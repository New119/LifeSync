import type { EventDetail } from '../../src/types/events'
export function eventFixture(
  overrides: Partial<EventDetail> = {},
): EventDetail {
  return {
    id: 'a0000000-0000-4000-8000-000000000001',
    user_id: '342feaa7-05c5-4102-9d44-48b4d31117d0',
    title: '休日',
    all_day: true,
    start_date: '2026-11-22',
    end_date: '2026-11-23',
    start_at: null,
    end_at: null,
    note: '',
    created_at: '2026-11-01T00:00:00Z',
    updated_at: '2026-11-01T00:00:00Z',
    version: 1,
    linked_expense_total_yen: 2000,
    linked_expense_count: 2,
    ...overrides,
  }
}
