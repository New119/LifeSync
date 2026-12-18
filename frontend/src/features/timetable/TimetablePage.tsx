import { useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { PageHeader } from '../../components/layout/PageHeader'
import { Button, InputField } from '../../components/ui/Form'
import {
  dataChanged,
  useDataRevision,
  useResource,
} from '../../lib/data-resource'
import { todayInTokyo } from '../../lib/url-state'
import type { Timetable } from '../../types/timetables'
import {
  deleteTimetable,
  listTimetables,
  saveTimetable,
  timetableError,
} from './timetableApi'
import {
  cellKey,
  changeYear,
  emptyForm,
  formFrom,
  MAX_BREAKS,
  MAX_PERIODS,
  MAX_TERMS,
  newKey,
  schoolYearOf,
  toPayload,
  validate,
  WEEKDAYS,
  yearRange,
  type Cell,
  type TermForm,
  type TimetableForm,
} from './timetableForm'
import './timetable.css'

// 時間割: weekly classes shown on the calendar as fixed events for one school year
// (April to March). Terms, periods and breaks differ by school, so all are user-set.
export function TimetablePage() {
  const revision = useDataRevision()
  const list = useResource(listTimetables, revision)
  const [params, setParams] = useSearchParams()
  const rows = list.data ?? []
  const requested = Number(params.get('year'))
  const current = schoolYearOf(todayInTokyo())
  const selectedYear =
    params.get('year') === 'new'
      ? null
      : Number.isInteger(requested) && requested > 0
        ? requested
        : (rows.find((r) => r.school_year === current)?.school_year ??
          rows.at(-1)?.school_year ??
          null)
  const selected = rows.find((r) => r.school_year === selectedYear)
  const choose = (value: string) =>
    setParams((previous) => {
      const next = new URLSearchParams(previous)
      next.set('year', value)
      return next
    })
  const nextNewYear = rows.some((r) => r.school_year === current)
    ? Math.max(...rows.map((r) => r.school_year)) + 1
    : current
  return (
    <div className="timetable-page">
      <PageHeader
        title="時間割"
        description="授業を毎週の固定予定としてカレンダーに表示します。"
        actions={
          <>
            <Link className="button button-secondary" to="/attendance">
              出席率
            </Link>
            <Link className="button button-secondary" to="/calendar">
              カレンダーへ
            </Link>
          </>
        }
        controls={
          list.status === 'success' && (
            <div className="timetable-years" role="group" aria-label="年度">
              {rows.map((row) => (
                <Button
                  key={row.id}
                  variant={row.id === selected?.id ? 'primary' : 'secondary'}
                  aria-pressed={row.id === selected?.id}
                  onClick={() => choose(String(row.school_year))}
                >
                  {row.name}
                </Button>
              ))}
              <Button
                variant={!selected ? 'primary' : 'secondary'}
                aria-pressed={!selected}
                onClick={() => choose('new')}
              >
                ＋ 新しい年度
              </Button>
            </div>
          )
        }
      />
      <p className="timetable-note" role="note">
        4月〜翌年3月の年度ごとに、授業期間（前期・後期など）・時限の時刻・休み（長期休暇や行事など）を設定してください。授業期間中の毎週、休みの日を除いてカレンダーに表示します。
      </p>
      {list.status === 'error' && (
        <div className="calendar-error" role="alert">
          <p>{timetableError(list.error)}</p>
          <Button onClick={list.retry}>再取得</Button>
        </div>
      )}
      {list.status === 'loading' && <p role="status">読み込んでいます…</p>}
      {list.status === 'success' && (
        <TimetableEditor
          // Remount on a switch or a saved version so the form starts from that row.
          key={
            selected
              ? `${selected.id}/${selected.version}`
              : `new/${nextNewYear}`
          }
          row={selected}
          initialYear={selectedYear ?? nextNewYear}
          onSaved={(saved) => {
            dataChanged()
            choose(String(saved.school_year))
          }}
          onDeleted={() => {
            dataChanged()
            choose('new')
          }}
        />
      )}
    </div>
  )
}

function TimetableEditor({
  row,
  initialYear,
  onSaved,
  onDeleted,
}: {
  row?: Timetable
  initialYear: number
  onSaved: (row: Timetable) => void
  onDeleted: () => void
}) {
  const [form, setForm] = useState<TimetableForm>(() =>
    row ? formFrom(row) : emptyForm(initialYear),
  )
  const [errors, setErrors] = useState<string[]>([])
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const set = (patch: Partial<TimetableForm>) =>
    setForm((previous) => ({ ...previous, ...patch }))
  const setTerm = (key: string, patch: Partial<TermForm>) =>
    setForm((previous) => ({
      ...previous,
      terms: previous.terms.map((t) =>
        t.key === key ? { ...t, ...patch } : t,
      ),
    }))
  const year = Number(form.school_year)
  const range = Number.isInteger(year) ? yearRange(year) : null
  const weekdays = form.showSunday ? [1, 2, 3, 4, 5, 6, 7] : [1, 2, 3, 4, 5, 6]
  const periods = [...form.periods].sort((a, b) => a.number - b.number)

  async function save() {
    const found = validate(form)
    setErrors(found)
    setMessage('')
    if (found.length) return
    setBusy(true)
    try {
      const saved = await saveTimetable(
        toPayload(form),
        row && { id: row.id, version: row.version },
      )
      onSaved(saved)
    } catch (error) {
      setMessage(timetableError(error))
      setBusy(false)
    }
  }
  async function remove() {
    if (!row) return
    setBusy(true)
    try {
      await deleteTimetable(row.id, row.version)
      onDeleted()
    } catch (error) {
      setMessage(timetableError(error))
      setBusy(false)
      setConfirming(false)
    }
  }

  return (
    <form
      className="timetable-editor"
      aria-label={`${form.name || '時間割'}の設定`}
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
    >
      <section className="timetable-section" aria-labelledby="tt-basic">
        <h2 id="tt-basic">年度</h2>
        <div className="timetable-row">
          <InputField
            label="年度（4月始まり）"
            type="number"
            inputMode="numeric"
            min={2000}
            max={2100}
            value={form.school_year}
            hint={range ? `${range.first} 〜 ${range.last}` : undefined}
            onChange={(e) =>
              setForm((previous) => changeYear(previous, e.target.value))
            }
          />
          <InputField
            label="名前"
            value={form.name}
            maxLength={40}
            onChange={(e) => set({ name: e.target.value })}
          />
        </div>
      </section>

      <section className="timetable-section" aria-labelledby="tt-periods">
        <h2 id="tt-periods">時限の時刻</h2>
        <div className="timetable-periods">
          {periods.map((p) => (
            <div
              key={p.number}
              className="timetable-period"
              role="group"
              aria-label={`${p.number}限`}
            >
              <strong>{p.number}限</strong>
              <InputField
                label="開始"
                type="time"
                value={p.start}
                onChange={(e) =>
                  set({
                    periods: form.periods.map((x) =>
                      x.number === p.number
                        ? { ...x, start: e.target.value }
                        : x,
                    ),
                  })
                }
              />
              <InputField
                label="終了"
                type="time"
                value={p.end}
                onChange={(e) =>
                  set({
                    periods: form.periods.map((x) =>
                      x.number === p.number ? { ...x, end: e.target.value } : x,
                    ),
                  })
                }
              />
            </div>
          ))}
        </div>
        <div className="timetable-actions">
          <Button
            disabled={periods.length >= MAX_PERIODS}
            onClick={() => {
              const last = periods.at(-1)
              set({
                periods: [
                  ...form.periods,
                  {
                    number: (last?.number ?? 0) + 1,
                    start: last?.end ?? '09:00',
                    end: last?.end ?? '10:00',
                  },
                ],
              })
            }}
          >
            ＋ 時限を追加
          </Button>
          <Button
            disabled={periods.length <= 1}
            onClick={() =>
              set({
                periods: form.periods.filter(
                  (x) => x.number !== periods.at(-1)?.number,
                ),
              })
            }
          >
            最後の時限を削除
          </Button>
        </div>
      </section>

      <section className="timetable-section" aria-labelledby="tt-terms">
        <h2 id="tt-terms">授業期間と時間割</h2>
        <p className="muted">
          同じ授業名・教室を続けて入力したコマは1つの授業（例：1〜3限）としてまとめて表示します。
        </p>
        <label className="check-field">
          <input
            type="checkbox"
            checked={form.showSunday}
            onChange={(e) => set({ showSunday: e.target.checked })}
          />
          日曜日も表示する
        </label>
        {form.terms.map((term, index) => (
          <fieldset key={term.key} className="timetable-term">
            <legend>{term.name || `授業期間${index + 1}`}</legend>
            <div className="timetable-row">
              <InputField
                label="名前"
                value={term.name}
                maxLength={20}
                onChange={(e) => setTerm(term.key, { name: e.target.value })}
              />
              <InputField
                label="開始日"
                type="date"
                min={range?.first}
                max={range?.last}
                value={term.start_on}
                onChange={(e) =>
                  setTerm(term.key, { start_on: e.target.value })
                }
              />
              <InputField
                label="終了日"
                type="date"
                min={range?.first}
                max={range?.last}
                value={term.end_on}
                onChange={(e) => setTerm(term.key, { end_on: e.target.value })}
              />
            </div>
            <div className="timetable-grid-scroll">
              <table className="timetable-grid">
                <thead>
                  <tr>
                    <th scope="col">時限</th>
                    {weekdays.map((w) => (
                      <th key={w} scope="col">
                        {WEEKDAYS[w - 1]}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {periods.map((p) => (
                    <tr key={p.number}>
                      <th scope="row">
                        {p.number}
                        <span className="muted">
                          {p.start}〜{p.end}
                        </span>
                      </th>
                      {weekdays.map((w) => {
                        const key = cellKey(w, p.number)
                        const cell: Cell = term.cells[key] ?? {
                          name: '',
                          room: '',
                        }
                        const update = (patch: Partial<Cell>) =>
                          setTerm(term.key, {
                            cells: {
                              ...term.cells,
                              [key]: { ...cell, ...patch },
                            },
                          })
                        const label = `${term.name || `授業期間${index + 1}`} ${WEEKDAYS[w - 1]}曜${p.number}限`
                        return (
                          <td
                            key={w}
                            className={
                              cell.name.trim() ? 'has-class' : undefined
                            }
                          >
                            <input
                              aria-label={`${label}の授業名`}
                              placeholder="授業名"
                              maxLength={40}
                              value={cell.name}
                              onChange={(e) => update({ name: e.target.value })}
                            />
                            <input
                              aria-label={`${label}の教室`}
                              placeholder="教室"
                              maxLength={40}
                              className="timetable-room"
                              value={cell.room}
                              onChange={(e) => update({ room: e.target.value })}
                            />
                          </td>
                        )
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Button
              variant="danger"
              disabled={form.terms.length <= 1}
              onClick={() =>
                set({ terms: form.terms.filter((t) => t.key !== term.key) })
              }
            >
              この授業期間を削除
            </Button>
          </fieldset>
        ))}
        <Button
          disabled={form.terms.length >= MAX_TERMS}
          onClick={() =>
            set({
              terms: [
                ...form.terms,
                {
                  key: newKey(),
                  name: '',
                  start_on: range?.first ?? '',
                  end_on: range?.last ?? '',
                  cells: {},
                },
              ],
            })
          }
        >
          ＋ 授業期間を追加
        </Button>
      </section>

      <section className="timetable-section" aria-labelledby="tt-breaks">
        <h2 id="tt-breaks">休み（授業がない日）</h2>
        <p className="muted">
          夏休み・冬休み・春休みなどの長期休暇や、学園祭・試験期間・休講日など。1日だけの休みは開始日と終了日を同じ日にします。
        </p>
        {form.breaks.length === 0 && (
          <p className="muted">休みは未設定です。</p>
        )}
        {form.breaks.map((item, index) => (
          <div
            key={item.key}
            className="timetable-row timetable-break"
            role="group"
            aria-label={`休み${index + 1}`}
          >
            <InputField
              label="名前"
              value={item.name}
              maxLength={40}
              placeholder="夏休み"
              onChange={(e) =>
                set({
                  breaks: form.breaks.map((b) =>
                    b.key === item.key ? { ...b, name: e.target.value } : b,
                  ),
                })
              }
            />
            <InputField
              label="開始日"
              type="date"
              min={range?.first}
              max={range?.last}
              value={item.start_on}
              onChange={(e) =>
                set({
                  breaks: form.breaks.map((b) =>
                    b.key === item.key ? { ...b, start_on: e.target.value } : b,
                  ),
                })
              }
            />
            <InputField
              label="終了日"
              type="date"
              min={range?.first}
              max={range?.last}
              value={item.end_on}
              onChange={(e) =>
                set({
                  breaks: form.breaks.map((b) =>
                    b.key === item.key ? { ...b, end_on: e.target.value } : b,
                  ),
                })
              }
            />
            <Button
              aria-label={`休み${index + 1}を削除`}
              onClick={() =>
                set({ breaks: form.breaks.filter((b) => b.key !== item.key) })
              }
            >
              削除
            </Button>
          </div>
        ))}
        <Button
          disabled={form.breaks.length >= MAX_BREAKS}
          onClick={() =>
            set({
              breaks: [
                ...form.breaks,
                { key: newKey(), name: '', start_on: '', end_on: '' },
              ],
            })
          }
        >
          ＋ 休みを追加
        </Button>
      </section>

      {errors.length > 0 && (
        <div className="calendar-error" role="alert">
          <ul>
            {errors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        </div>
      )}
      {message && (
        <div className="calendar-error" role="alert">
          <p>{message}</p>
        </div>
      )}
      <div className="timetable-actions timetable-submit">
        <Button type="submit" variant="primary" disabled={busy}>
          {row ? '変更を保存' : '時間割を保存'}
        </Button>
        {row && !confirming && (
          <Button
            variant="danger"
            disabled={busy}
            onClick={() => setConfirming(true)}
          >
            この年度の時間割を削除
          </Button>
        )}
        {row && confirming && (
          <span
            className="timetable-confirm"
            role="group"
            aria-label="削除の確認"
          >
            カレンダーからこの年度の授業がすべて消えます。
            <Button
              variant="danger"
              disabled={busy}
              onClick={() => void remove()}
            >
              削除する
            </Button>
            <Button onClick={() => setConfirming(false)}>やめる</Button>
          </span>
        )}
      </div>
    </form>
  )
}
