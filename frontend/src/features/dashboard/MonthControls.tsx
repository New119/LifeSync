import { Button, InputField } from '../../components/ui/Form'
import { isMonth, todayInTokyo, useUrlState } from '../../lib/url-state'
import { day } from '../calendar/calendarDate'
export function MonthControls() {
  const { month, update } = useUrlState()
  const move = (delta: number) =>
    day(`${month}-01`).plus({ months: delta }).toFormat('yyyy-MM')
  return (
    <>
      <InputField
        label="対象月"
        type="month"
        min="0001-01"
        max="9999-12"
        value={month}
        onChange={(e) => {
          if (isMonth(e.target.value)) update({ month: e.target.value })
        }}
      />
      <div className="month-actions">
        <Button
          disabled={!isMonth(move(-1))}
          onClick={() => update({ month: move(-1) })}
        >
          前月
        </Button>
        <Button onClick={() => update({ month: todayInTokyo().slice(0, 7) })}>
          当月
        </Button>
        <Button
          disabled={!isMonth(move(1))}
          onClick={() => update({ month: move(1) })}
        >
          翌月
        </Button>
      </div>
    </>
  )
}
