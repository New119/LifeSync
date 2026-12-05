// OpenAPI TimetableCreate / TimetableReplace / TimetableResponse / SessionList (時間割).
// A timetable is sent and replaced as one document. Dates are Asia/Tokyo; term and break
// end dates are inclusive. Times are "HH:MM" JST; session instants are UTC Z.
export interface TimetablePeriod {
  number: number // 1〜12
  start: string
  end: string
}

export interface TimetableClassInput {
  name: string
  room?: string
  weekday: number // ISO 1=月 … 7=日
  first_period: number
  last_period: number
}

export interface TimetableTermInput {
  name: string
  start_on: string
  end_on: string
  classes: TimetableClassInput[]
}

export interface TimetableBreakInput {
  name: string
  start_on: string
  end_on: string
}

export interface TimetableCreate {
  school_year: number // April school_year 〜 March school_year+1
  name: string
  periods: TimetablePeriod[]
  terms: TimetableTermInput[]
  breaks: TimetableBreakInput[]
}

export type TimetableReplace = TimetableCreate & { expected_version: number }

export interface TimetableClass extends Required<TimetableClassInput> {
  id: string
}

export interface TimetableTerm extends TimetableTermInput {
  id: string
  classes: TimetableClass[]
}

export interface TimetableBreak extends TimetableBreakInput {
  id: string
}

export interface Timetable {
  id: string
  user_id: string
  school_year: number
  name: string
  periods: TimetablePeriod[]
  terms: TimetableTerm[]
  breaks: TimetableBreak[]
  created_at: string
  updated_at: string
  version: number
}

export interface ClassSession {
  date: string
  timetable_id: string
  term_name: string
  class_id: string
  name: string
  room: string
  first_period: number
  last_period: number
  start_at: string
  end_at: string
  attendance: AttendanceStatus | null
}

export interface BreakDays {
  timetable_id: string
  name: string
  start_on: string
  end_on: string // inclusive
}

export interface SessionList {
  items: ClassSession[]
  breaks: BreakDays[]
}

// 出席・遅刻・欠席・公欠, shown blue, yellow, red and pink. Recorded by the user for sessions held
// today or earlier, keyed by timetable, date and first period.
export type AttendanceStatus = 'present' | 'late' | 'absent' | 'excused'

export interface AttendanceInput {
  date: string
  first_period: number
  status: AttendanceStatus
}

export interface AttendanceCounts {
  present: number
  late: number
  absent: number
  excused: number // 公欠: left out of the attendance rate
  unrecorded: number
}

export interface AttendanceMark {
  date: string
  first_period: number
  status: AttendanceStatus | null
}

export interface ClassAttendance extends AttendanceCounts {
  term_name: string
  name: string
  sessions: AttendanceMark[]
}

// OpenAPI AttendanceSummary: sessions from April 1 through `through` (today, JST).
export interface AttendanceSummary extends AttendanceCounts {
  timetable_id: string
  school_year: number
  through: string
  classes: ClassAttendance[]
}
