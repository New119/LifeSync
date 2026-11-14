import { Component, type ReactNode } from 'react'
import { Button } from '../../components/ui/Form'

export class CalendarRenderBoundary extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    if (this.state.failed)
      return (
        <div className="calendar-error" role="alert">
          <p>
            カレンダーを読み込めませんでした。ページを再読み込みしてください。
          </p>
          <Button onClick={() => window.location.reload()}>
            カレンダー画面を再読み込み
          </Button>
        </div>
      )
    return this.props.children
  }
}
