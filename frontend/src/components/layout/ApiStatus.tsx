import { useEffect, useState } from 'react'
import { getHealth } from '../../lib/api'

export function ApiStatus() {
  const [status, setStatus] = useState('API接続を確認しています…')
  useEffect(() => {
    const controller = new AbortController()
    void getHealth(controller.signal).then(
      () => {
        if (!controller.signal.aborted) setStatus('API接続：正常')
      },
      () => {
        if (!controller.signal.aborted)
          setStatus(
            'APIに接続できません。バックエンドの起動を確認してください。',
          )
      },
    )
    return () => controller.abort()
  }, [])
  return (
    <p className="api-status" role="status">
      <span
        className={
          status === 'API接続：正常' ? 'status-dot connected' : 'status-dot'
        }
        aria-hidden="true"
      />
      {status}
    </p>
  )
}
