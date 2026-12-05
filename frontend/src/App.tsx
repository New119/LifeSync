import { TransactionsPage } from './features/transactions/TransactionsPage'
import { CalendarPage } from './features/calendar/CalendarPage'
import { Route, Routes } from 'react-router'
import { AppLayout } from './components/layout/AppLayout'
import { NotFoundPage } from './pages/WorkspacePages'
import { HomePage } from './features/dashboard/HomePage'
import { BudgetPage } from './features/dashboard/BudgetPage'
import { WorkPage } from './features/work/WorkPage'
import { CardsPage } from './features/cards/CardsPage'
import { RecurringPage } from './features/recurring/RecurringPage'
import { AccountPage } from './features/auth/AccountPage'
import { TimetablePage } from './features/timetable/TimetablePage'
import { AttendancePage } from './features/timetable/AttendancePage'

export default function App() {
  return (
    <Routes>
      <Route element={<AppLayout />}>
        <Route index element={<HomePage />} />
        <Route path="calendar" element={<CalendarPage />} />
        <Route path="work" element={<WorkPage />} />
        <Route path="transactions" element={<TransactionsPage />} />
        <Route path="budget" element={<BudgetPage />} />
        <Route path="cards" element={<CardsPage />} />
        <Route path="recurring" element={<RecurringPage />} />
        <Route path="account" element={<AccountPage />} />
        <Route path="timetable" element={<TimetablePage />} />
        <Route path="attendance" element={<AttendancePage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  )
}
