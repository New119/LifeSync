import { useCallback, type CSSProperties } from 'react'
import { Link, useSearchParams } from 'react-router'
import { DateTime } from 'luxon'
import { PageHeader } from '../../components/layout/PageHeader'
import { Button } from '../../components/ui/Form'
import { useDataRevision, useResource } from '../../lib/data-resource'
import { todayInTokyo } from '../../lib/url-state'
import type {
  AttendanceCounts,
  AttendanceMark,
  ClassAttendance,
} from '../../types/timetables'
import {
  ATTENDANCE_LABEL,
  attendanceRate,
  overallTally,
  rateText,
  tally,
  type Tally,
} from './attendance'
import { periodRange, schoolYearOf } from './timetableForm'
import {
  attendanceSummary,
  listTimetables,
  timetableError,
} from './timetableApi'
import './timetable.css'

const SWATCH = {
  present: '#2563eb',
  late: '#eab308',
  absent: '#dc2626',
  excused: '#ec4899',
  unrecorded: '#cbd5e1',
} as const
const PARTS = ['present', 'late', 'absent', 'excused', 'unrecorded'] as const
const PART_LABEL = { ...ATTENDANCE_LABEL, unrecorded: '未記録' }
// Below this the rate is shown in red (many schools require about 2/3 to pass).
const LOW_RATE = 2 / 3

// 出席率: 出席・遅刻・欠席・公欠 the user recorded on the calendar, for the whole school year
// and for each class, from April 1 through today.
export function AttendancePage() {
  const revision = useDataRevision()
  const list = useResource(listTimetables, revision)
  const [params, setParams] = useSearchParams()
  const rows = list.data ?? []
  const requested = Number(params.get('year'))
  const current = schoolYearOf(todayInTokyo())
  const selected =
    rows.find((r) => r.school_year === requested) ??
    rows.find((r) => r.school_year === current) ??
    rows.at(-1)
  return (
    <div className="timetable-page">
      <PageHeader
        title="出席率"
        description="カレンダーで記録した出席・遅刻・欠席・公欠を、全体と授業ごとにまとめます。"
        actions={
          <Link className="button button-secondary" to="/calendar">
            カレンダーへ
          </Link>
        }
        controls={
          rows.length > 1 && (
            <div className="timetable-years" role="group" aria-label="年度">
              {rows.map((row) => (
                <Button
                  key={row.id}
                  variant={row.id === selected?.id ? 'primary' : 'secondary'}
                  aria-pressed={row.id === selected?.id}
                  onClick={() =>
                    setParams((previous) => {
                      const next = new URLSearchParams(previous)
                      next.set('year', String(row.school_year))
                      return next
                    })
                  }
                >
                  {row.name}
                </Button>
              ))}
            </div>
          )
        }
      />
      {list.status === 'error' && (
        <div className="calendar-error" role="alert">
          <p>{timetableError(list.error)}</p>
          <Button onClick={list.retry}>再取得</Button>
        </div>
      )}
      {list.status === 'loading' && <p role="status">読み込んでいます…</p>}
      {list.status === 'success' && !selected && (
        <p className="timetable-note" role="note">
          時間割がまだありません。<Link to="/timetable">時間割の設定</Link>
          で授業を登録すると、カレンダーの授業ごとに出欠を記録できます。
        </p>
      )}
      {selected && (
        <Summary
          key={selected.id}
          timetableId={selected.id}
          revision={revision}
        />
      )}
    </div>
  )
}

function Summary({
  timetableId,
  revision,
}: {
  timetableId: string
  revision: number
}) {
  const loader = useCallback(
    (signal: AbortSignal) => attendanceSummary(timetableId, signal),
    [timetableId],
  )
  const summary = useResource(loader, revision)
  if (summary.status === 'loading')
    return <p role="status">読み込んでいます…</p>
  if (summary.status === 'error' || !summary.data)
    return (
      <div className="calendar-error" role="alert">
        <p>{timetableError(summary.error)}</p>
        <Button onClick={summary.retry}>再取得</Button>
      </div>
    )
  const data = summary.data
  return (
    <>
      <p className="timetable-note" role="note">
        出席率＝（記録した回数 − 欠席扱い）÷
        記録した回数。欠席扱い＝欠席＋遅刻3回で1回（授業ごとに数え、端数は切り捨て）。公欠と未記録の回は記録した回数に含めません（出席率に影響しません）。出欠はカレンダーで日付を選び、授業の「出席・遅刻・欠席・公欠」を押して記録します。
      </p>
      <section className="attendance-overall" aria-label="全体の出席率">
        <div className="attendance-head">
          <h2>全体</h2>
          <Rate tally={overallTally(data.classes)} label="全体の出席率" />
        </div>
        <Bar counts={data} />
        <Counts counts={data} />
        <Missed tally={overallTally(data.classes)} />
        <p className="muted">
          {DateTime.fromISO(data.through).toFormat('M月d日')}までの授業
        </p>
      </section>
      {data.classes.length === 0 ? (
        <p className="calendar-empty">まだ授業の回がありません。</p>
      ) : (
        <div className="attendance-classes">
          {data.classes.map((item) => (
            <ClassCard key={`${item.term_name}/${item.name}`} item={item} />
          ))}
        </div>
      )}
    </>
  )
}

function ClassCard({ item }: { item: ClassAttendance }) {
  return (
    <section className="attendance-class" aria-label={`${item.name}の出席率`}>
      <div className="attendance-head">
        <h3>
          {item.name} <span className="muted">{item.term_name}</span>
        </h3>
        <Rate tally={tally(item)} label={`${item.name}の出席率`} />
      </div>
      <Bar counts={item} />
      <Counts counts={item} />
      <Missed tally={tally(item)} />
      <ol className="attendance-dots" aria-label={`${item.name}の各回`}>
        {item.sessions.map((mark) => (
          <Dot key={`${mark.date}/${mark.first_period}`} mark={mark} />
        ))}
      </ol>
    </section>
  )
}

function Dot({ mark }: { mark: AttendanceMark }) {
  const part = mark.status ?? 'unrecorded'
  const text = `${DateTime.fromISO(mark.date).toFormat('M/d')} ${periodRange(mark.first_period, mark.first_period)} ${PART_LABEL[part]}`
  return (
    <li
      className={`is-${part}`}
      style={{ '--swatch': SWATCH[part] } as CSSProperties}
      title={text}
      aria-label={text}
    />
  )
}

function Missed({ tally }: { tally: Tally }) {
  return (
    <p className="attendance-missed">
      欠席扱い {tally.missed}回（遅刻3回で欠席1回）
    </p>
  )
}

function Rate({ tally, label }: { tally: Tally; label: string }) {
  const rate = attendanceRate(tally)
  return (
    <span
      className={`attendance-rate${rate !== null && rate < LOW_RATE ? ' is-low' : ''}`}
      aria-label={`${label} ${rateText(tally)}`}
    >
      {rateText(tally)}
    </span>
  )
}

function Bar({ counts }: { counts: AttendanceCounts }) {
  const total = PARTS.reduce((sum, part) => sum + counts[part], 0)
  if (!total) return null
  return (
    <div className="attendance-bar" aria-hidden="true">
      {PARTS.map((part) =>
        counts[part] ? (
          <span
            key={part}
            style={{
              width: `${(counts[part] / total) * 100}%`,
              background: SWATCH[part],
            }}
          />
        ) : null,
      )}
    </div>
  )
}

function Counts({ counts }: { counts: AttendanceCounts }) {
  return (
    <ul className="attendance-counts">
      {PARTS.map((part) => (
        <li key={part} style={{ '--swatch': SWATCH[part] } as CSSProperties}>
          {PART_LABEL[part]} {counts[part]}回
        </li>
      ))}
    </ul>
  )
}
