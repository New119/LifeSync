// OpenAPI EventCreate / EventPatch / EventResponse / EventDetail / EventList.
// Instants are RFC3339 with an offset on input and UTC Z on output; dates are YYYY-MM-DD.
interface EventInputFields {
  title: string
  note?: string
}

export type EventCreate = EventInputFields & (
  | { all_day: true; start_date: string; end_date: string; start_at?: null; end_at?: null }
  | { all_day: false; start_at: string; end_at: string; start_date?: null; end_date?: null }
)

// On a kind switch all four period fields must be provided; clear the unused pair with null.
export interface EventPatch {
  expected_version: number
  title?: string
  all_day?: boolean
  start_at?: string | null
  end_at?: string | null
  start_date?: string | null
  end_date?: string | null
  note?: string
}

export interface EventResponse {
  id: string
  user_id: string
  title: string
  all_day: boolean
  start_at: string | null
  end_at: string | null
  start_date: string | null
  end_date: string | null
  note: string
  created_at: string
  updated_at: string
  version: number
}

export interface EventDetail extends EventResponse {
  linked_expense_total_yen: number
  linked_expense_count: number
}

export interface EventRange {
  from: string
  to: string
  limit?: number
  offset?: number
}

export interface EventList {
  items: EventResponse[]
  total: number
  limit: number
  offset: number
}

export interface DeleteEventQuery {
  expected_version: number
}
