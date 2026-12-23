import type {
  Timetable,
  TimetableClassInput,
  TimetableCreate,
  TimetablePeriod,
} from '../../types/timetables'

// The editor works on a weekly grid: one cell per weekday × period. Saving merges
// consecutive periods with the same class name and room into one class (1〜3限 →
// first_period 1, last_period 3), so a long class is entered by typing it in each cell.
export const WEEKDAYS = ['月', '火', '水', '木', '金', '土', '日'] as const
export const weekdayLabel = (weekday: number) => WEEKDAYS[weekday - 1] ?? ''

export interface Cell {
  name: string
  room: string
}
export interface TermForm {
  key: string
  name: string
  start_on: string
  end_on: string
  // `${weekday}-${period}` → cell; empty cells are absent or blank.
  cells: Record<string, Cell>
}
export interface BreakForm {
  key: string
  name: string
  start_on: string
  end_on: string
}
export interface PeriodForm {
  number: number
  start: string
  end: string
}
export interface TimetableForm {
  school_year: string
  name: string
  periods: PeriodForm[]
  terms: TermForm[]
  breaks: BreakForm[]
  showSunday: boolean
  // The school year the term and break dates were last aligned to (see changeYear).
  datesYear: number
}

let counter = 0
export const newKey = () => `k${++counter}`
export const cellKey = (weekday: number, period: number) =>
  `${weekday}-${period}`

/** The school year (April start) that a Tokyo date belongs to. */
export function schoolYearOf(date: string): number {
  const year = Number(date.slice(0, 4))
  return Number(date.slice(5, 7)) >= 4 ? year : year - 1
}
export const yearRange = (year: number) => ({
  first: `${year}-04-01`,
  last: `${year + 1}-03-31`,
})

// A common university schedule as a starting point; every value is editable.
export const DEFAULT_PERIODS: PeriodForm[] = [
  { number: 1, start: '09:00', end: '10:30' },
  { number: 2, start: '10:40', end: '12:10' },
  { number: 3, start: '13:00', end: '14:30' },
  { number: 4, start: '14:40', end: '16:10' },
  { number: 5, start: '16:20', end: '17:50' },
  { number: 6, start: '18:00', end: '19:30' },
]

export function emptyForm(year: number): TimetableForm {
  return {
    school_year: String(year),
    name: `${year}年度`,
    periods: DEFAULT_PERIODS.map((p) => ({ ...p })),
    terms: [
      {
        key: newKey(),
        name: '前期',
        start_on: `${year}-04-01`,
        end_on: `${year}-07-31`,
        cells: {},
      },
      {
        key: newKey(),
        name: '後期',
        start_on: `${year}-10-01`,
        end_on: `${year + 1}-01-31`,
        cells: {},
      },
    ],
    breaks: [],
    showSunday: false,
    datesYear: year,
  }
}

export function formFrom(row: Timetable): TimetableForm {
  return {
    school_year: String(row.school_year),
    name: row.name,
    periods: row.periods.map((p) => ({ ...p })),
    terms: row.terms.map((term) => {
      const cells: Record<string, Cell> = {}
      for (const item of term.classes)
        for (const p of row.periods)
          if (p.number >= item.first_period && p.number <= item.last_period)
            cells[cellKey(item.weekday, p.number)] = {
              name: item.name,
              room: item.room,
            }
      return {
        key: newKey(),
        name: term.name,
        start_on: term.start_on,
        end_on: term.end_on,
        cells,
      }
    }),
    breaks: row.breaks.map((b) => ({
      key: newKey(),
      name: b.name,
      start_on: b.start_on,
      end_on: b.end_on,
    })),
    showSunday: row.terms.some((t) => t.classes.some((c) => c.weekday === 7)),
    datesYear: row.school_year,
  }
}

/** Grid cells → classes: consecutive periods with the same name and room merge. */
export function classesFrom(
  cells: Record<string, Cell>,
  periods: PeriodForm[],
): TimetableClassInput[] {
  const numbers = periods.map((p) => p.number).sort((a, b) => a - b)
  const classes: TimetableClassInput[] = []
  for (let weekday = 1; weekday <= 7; weekday++) {
    let open: TimetableClassInput | null = null
    for (const number of numbers) {
      const cell = cells[cellKey(weekday, number)]
      const name = cell?.name.trim() ?? ''
      const room = cell?.room.trim() ?? ''
      if (open && name && open.name === name && open.room === room) {
        open.last_period = number
        continue
      }
      open = name
        ? { name, room, weekday, first_period: number, last_period: number }
        : null
      if (open) classes.push(open)
    }
  }
  return classes
}

// Count limits of a timetable. Keep these the same as MAX_PERIODS, MAX_TERMS,
// MAX_CLASSES and MAX_BREAKS in backend/app/schemas/timetables.py.
export const MAX_PERIODS = 12
export const MAX_TERMS = 6
// Classes are counted after classesFrom merges consecutive periods, as the API
// receives them. The API applies this limit to each term and to the total.
export const MAX_CLASSES = 120
export const MAX_BREAKS = 60

export type FormErrors = string[]

const minutes = (value: string) =>
  /^\d\d:\d\d$/.test(value)
    ? Number(value.slice(0, 2)) * 60 + Number(value.slice(3))
    : NaN

/** Checks the same rules as the API, with messages the user can act on. */
export function validate(form: TimetableForm): FormErrors {
  const errors: string[] = []
  const year = Number(form.school_year)
  if (!Number.isInteger(year) || year < 2000 || year > 2100)
    errors.push('年度は2000〜2100の数字で入力してください。')
  if (!form.name.trim() || [...form.name.trim()].length > 40)
    errors.push('時間割の名前を40文字以内で入力してください。')
  if (!form.periods.length) errors.push('時限を1つ以上設定してください。')
  if (form.periods.length > MAX_PERIODS)
    errors.push(
      `時限は${MAX_PERIODS}件までです（現在${form.periods.length}件）。`,
    )
  const sorted = [...form.periods].sort((a, b) => a.number - b.number)
  sorted.forEach((p, index) => {
    const start = minutes(p.start),
      end = minutes(p.end)
    if (!(start < end))
      errors.push(`${p.number}限の終了は開始より後にしてください。`)
    const previous = sorted[index - 1]
    if (previous && start < minutes(previous.end))
      errors.push(
        `${p.number}限は${previous.number}限の終了後に始めてください。`,
      )
  })
  const { first, last } = Number.isInteger(year)
    ? yearRange(year)
    : { first: '', last: '' }
  const within = (start: string, end: string) =>
    start && end && start >= first && end <= last
  if (!form.terms.length) errors.push('授業期間を1つ以上設定してください。')
  if (form.terms.length > MAX_TERMS)
    errors.push(
      `授業期間は${MAX_TERMS}件までです（現在${form.terms.length}件）。`,
    )
  const classCount = form.terms.reduce(
    (sum, term) => sum + classesFrom(term.cells, form.periods).length,
    0,
  )
  if (classCount > MAX_CLASSES)
    errors.push(
      `授業は全授業期間の合計で${MAX_CLASSES}件までです（現在${classCount}件）。`,
    )
  form.terms.forEach((term, index) => {
    const label = term.name.trim() || `授業期間${index + 1}`
    if (!term.name.trim() || [...term.name.trim()].length > 20)
      errors.push(`授業期間${index + 1}の名前を20文字以内で入力してください。`)
    if (!term.start_on || !term.end_on || term.end_on < term.start_on)
      errors.push(`${label}の開始日と終了日を確認してください。`)
    else if (!within(term.start_on, term.end_on))
      errors.push(`${label}は${first}〜${last}の間にしてください。`)
    const termClassCount = classesFrom(term.cells, form.periods).length
    if (termClassCount > MAX_CLASSES)
      errors.push(
        `${label}の授業は1授業期間あたり${MAX_CLASSES}件までです（現在${termClassCount}件）。`,
      )
    for (const cell of Object.values(term.cells))
      if (
        [...cell.name.trim()].length > 40 ||
        [...cell.room.trim()].length > 40
      ) {
        errors.push(`${label}の授業名・教室は40文字以内にしてください。`)
        break
      }
  })
  if (form.breaks.length > MAX_BREAKS)
    errors.push(
      `休みは${MAX_BREAKS}件までです（現在${form.breaks.length}件）。`,
    )
  form.breaks.forEach((item, index) => {
    const label = item.name.trim() || `休み${index + 1}`
    if (!item.name.trim() || [...item.name.trim()].length > 40)
      errors.push(`休み${index + 1}の名前を40文字以内で入力してください。`)
    if (!item.start_on || !item.end_on || item.end_on < item.start_on)
      errors.push(`${label}の開始日と終了日を確認してください。`)
    else if (!within(item.start_on, item.end_on))
      errors.push(`${label}は${first}〜${last}の間にしてください。`)
  })
  return errors
}

export function toPayload(form: TimetableForm): TimetableCreate {
  const periods: TimetablePeriod[] = [...form.periods].sort(
    (a, b) => a.number - b.number,
  )
  return {
    school_year: Number(form.school_year),
    name: form.name.trim(),
    periods,
    terms: form.terms.map((term) => ({
      name: term.name.trim(),
      start_on: term.start_on,
      end_on: term.end_on,
      classes: classesFrom(term.cells, periods),
    })),
    breaks: form.breaks.map((b) => ({
      name: b.name.trim(),
      start_on: b.start_on,
      end_on: b.end_on,
    })),
  }
}

/** "1限" or "1〜3限". */
export const periodRange = (first: number, last: number) =>
  first === last ? `${first}限` : `${first}〜${last}限`

const shiftDate = (value: string, years: number) => {
  if (!/^\d{4}-\d\d-\d\d$/.test(value)) return value
  const year = Number(value.slice(0, 4)) + years
  // February 29 becomes February 28 in a year without it.
  const day =
    value.slice(5) === '02-29' &&
    !(year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0))
      ? '02-28'
      : value.slice(5)
  return `${String(year).padStart(4, '0')}-${day}`
}

/** Changing the school year moves every term and break date by the same number of
 *  years, and renames a default "YYYY年度" name, so the form stays inside the year. */
export function changeYear(form: TimetableForm, value: string): TimetableForm {
  const before = form.datesYear,
    after = Number(value)
  if (
    !/^\d{4}$/.test(value) ||
    after < 2000 ||
    after > 2100 ||
    before === after
  )
    return { ...form, school_year: value }
  const years = after - before
  return {
    ...form,
    school_year: value,
    datesYear: after,
    name: form.name.trim() === `${before}年度` ? `${after}年度` : form.name,
    terms: form.terms.map((t) => ({
      ...t,
      start_on: shiftDate(t.start_on, years),
      end_on: shiftDate(t.end_on, years),
    })),
    breaks: form.breaks.map((b) => ({
      ...b,
      start_on: shiftDate(b.start_on, years),
      end_on: shiftDate(b.end_on, years),
    })),
  }
}
