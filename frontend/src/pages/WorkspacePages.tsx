import { Link } from 'react-router'
import { PageHeader } from '../components/layout/PageHeader'
import { destinations } from '../lib/navigation'
import { InputField, SelectField } from '../components/ui/Form'
import { Icon, type IconName } from '../components/ui/Icon'
import {
  useUrlState,
  type CalendarView,
  type TransactionFilter,
} from '../lib/url-state'

function MonthControl() {
  const { month, update } = useUrlState()
  return (
    <InputField
      label="対象月"
      type="month"
      min="0001-01"
      max="9999-12"
      value={month}
      onChange={(event) => update({ month: event.target.value })}
    />
  )
}

function Foundation({
  icon,
  title,
  children,
}: {
  icon: IconName
  title: string
  children: string
}) {
  return (
    <section className="foundation-panel" aria-label={title}>
      <div className="foundation-icon">
        <Icon name={icon} width={32} height={32} />
      </div>
      <span className="development-label">準備中</span>
      <h2>{title}</h2>
      <p>{children}</p>
    </section>
  )
}

export function HomePage() {
  return (
    <>
      <PageHeader
        title="ホーム"
        description="予定も、お金も。ここから見渡せる毎日へ。"
        controls={<MonthControl />}
      />
      <section className="welcome-panel">
        <div>
          <p className="eyebrow">WELCOME TO LIFESYNC</p>
          <h2>
            暮らしの記録を、
            <br className="mobile-break" />
            ひとつに。
          </h2>
          <p>
            予定を立てる。日々の支出を振り返る。
            <br />
            LifeSyncは、そのつながりを大切にするワークスペースです。
          </p>
        </div>
        <div className="welcome-art" aria-hidden="true">
          <Icon name="calendar" width={76} height={76} />
          <span>
            <Icon name="budget" width={36} height={36} />
          </span>
        </div>
      </section>
      <div className="section-heading">
        <h2>ワークスペース</h2>
        <span className="muted">目的の画面へ移動</span>
      </div>
      <div className="destination-grid">
        {destinations.slice(1).map(({ to, label, icon, description }) => (
          <Link key={to} to={to} className="destination-card">
            <span className="destination-icon">
              <Icon name={icon} />
            </span>
            <h3>{label}</h3>
            <p>{description}</p>
            <span className="card-link">
              画面を開く
              <Icon name="arrow" width={18} height={18} />
            </span>
          </Link>
        ))}
      </div>
      <p className="development-note">
        <Icon name="info" />
        <span>
          現在は共通UIの整備段階です。月次集計や直近の予定は、後続の開発で表示します。
        </span>
      </p>
    </>
  )
}

export function CalendarPage() {
  const { date, view, update } = useUrlState()
  return (
    <>
      <PageHeader
        title="カレンダー"
        description="日々の予定を見渡す場所。"
        controls={
          <>
            <InputField
              label="選択日"
              type="date"
              min="0001-01-01"
              max="9999-12-31"
              value={date}
              onChange={(event) => update({ date: event.target.value })}
            />
            <div className="calendar-view-control">
              <SelectField
                label="表示"
                value={view}
                onChange={(event) =>
                  update({ view: event.target.value as CalendarView })
                }
              >
                <option value="month">月</option>
                <option value="week">週</option>
                <option value="day">日</option>
              </SelectField>
            </div>
          </>
        }
      />
      <Foundation icon="calendar" title="予定を見渡せるカレンダーへ">
        選択した日付をURLに保持しています。予定の表示・登録は、後続の開発で利用できるようになります。
      </Foundation>
    </>
  )
}

export function TransactionsPage() {
  const { type, update } = useUrlState()
  return (
    <>
      <PageHeader
        title="家計簿"
        description="毎日の収入と支出を整理。"
        controls={
          <>
            <MonthControl />
            <SelectField
              label="種別"
              value={type}
              onChange={(event) =>
                update({ type: event.target.value as TransactionFilter })
              }
            >
              <option value="all">すべて</option>
              <option value="expense">支出</option>
              <option value="income">収入</option>
            </SelectField>
          </>
        }
      />
      <Foundation icon="transactions" title="日々のお金を、ていねいに記録">
        対象月と種別をURLに保持しています。収支の一覧・登録・絞り込みは、後続の開発で利用できるようになります。
      </Foundation>
    </>
  )
}

export function BudgetPage() {
  return (
    <>
      <PageHeader
        title="予算"
        description="ひと月のお金の見通しを。"
        controls={<MonthControl />}
      />
      <Foundation icon="budget" title="ひと月の見通しを立てる">
        対象月をURLに保持しています。予算の設定や実績・残額の表示は、後続の開発で利用できるようになります。
      </Foundation>
    </>
  )
}

export function NotFoundPage() {
  return (
    <>
      <PageHeader
        title="ページが見つかりません"
        description="URLを確認するか、ホームから移動してください。"
      />
      <section className="not-found">
        <span>404</span>
        <h2>お探しのページはありません</h2>
        <Link className="button button-primary" to="/">
          ホームに戻る
        </Link>
      </section>
    </>
  )
}
