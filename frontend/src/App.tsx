import { TransactionsPage } from './features/transactions/TransactionsPage'
import { CalendarPage } from './features/calendar/CalendarPage'
import { Route, Routes } from 'react-router'
import { AppLayout } from './components/layout/AppLayout'
import { BudgetPage, HomePage, NotFoundPage } from './pages/WorkspacePages'

export default function App() {
  return (
    <Routes>
      <Route element={<AppLayout />}>
        <Route index element={<HomePage />} />
        <Route path="calendar" element={<CalendarPage />} />
        <Route path="transactions" element={<TransactionsPage />} />
        <Route path="budget" element={<BudgetPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  )
}
