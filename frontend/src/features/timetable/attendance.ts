import type {
  AttendanceCounts,
  AttendanceStatus,
  ClassSession,
} from '../../types/timetables'

// 出席・遅刻・欠席: blue, yellow and red everywhere, always with the word beside the colour.
export const ATTENDANCE: readonly AttendanceStatus[] = [
  'present',
  'late',
  'absent',
]
export const ATTENDANCE_LABEL: Record<AttendanceStatus, string> = {
  present: '出席',
  late: '遅刻',
  absent: '欠席',
}

export const slotKey = (
  s: Pick<ClassSession, 'timetable_id' | 'date' | 'first_period'>,
) => `${s.timetable_id}:${s.date}:${s.first_period}`

// 出席率 = (出席 + 遅刻) / 記録した回数. 未記録 is left out; null when nothing is recorded.
export function attendanceRate(c: AttendanceCounts): number | null {
  const recorded = c.present + c.late + c.absent
  return recorded ? (c.present + c.late) / recorded : null
}
export const rateText = (c: AttendanceCounts) => {
  const rate = attendanceRate(c)
  return rate === null ? '—' : `${Math.round(rate * 100)}%`
}
