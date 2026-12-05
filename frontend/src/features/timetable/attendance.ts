import type {
  AttendanceCounts,
  AttendanceStatus,
  ClassSession,
} from '../../types/timetables'

// 出席・遅刻・欠席・公欠: blue, yellow, red and pink everywhere, always with the word beside the colour.
export const ATTENDANCE: readonly AttendanceStatus[] = [
  'present',
  'late',
  'absent',
  'excused',
]
export const ATTENDANCE_LABEL: Record<AttendanceStatus, string> = {
  present: '出席',
  late: '遅刻',
  absent: '欠席',
  excused: '公欠',
}

export const slotKey = (
  s: Pick<ClassSession, 'timetable_id' | 'date' | 'first_period'>,
) => `${s.timetable_id}:${s.date}:${s.first_period}`

// 遅刻3回で欠席1回. Counted within each class (a class's own 遅刻 make its absences).
export const LATES_PER_ABSENCE = 3

export interface Tally {
  recorded: number // 出席 + 遅刻 + 欠席 (公欠 and 未記録 are left out)
  missed: number // 欠席 + 遅刻 ÷ 3 (rounded down)
}
export function tally(c: AttendanceCounts): Tally {
  return {
    recorded: c.present + c.late + c.absent,
    missed: c.absent + Math.floor(c.late / LATES_PER_ABSENCE),
  }
}
// 全体: the sum of each class's tally, so 遅刻 in different classes do not add up.
export const overallTally = (classes: AttendanceCounts[]): Tally =>
  classes.map(tally).reduce(
    (sum, t) => ({
      recorded: sum.recorded + t.recorded,
      missed: sum.missed + t.missed,
    }),
    { recorded: 0, missed: 0 },
  )

// 出席率 = (記録した回数 − 欠席扱い) / 記録した回数; null when nothing is recorded.
export function attendanceRate(t: Tally): number | null {
  return t.recorded ? (t.recorded - t.missed) / t.recorded : null
}
export const rateText = (t: Tally) => {
  const rate = attendanceRate(t)
  return rate === null ? '—' : `${Math.round(rate * 100)}%`
}
