import { useEffect, useState } from 'react'
import { getHealth } from './lib/api'

export default function App() {
  const [status, setStatus] = useState('API接続を確認しています…')

  useEffect(() => {
    const controller = new AbortController()
    void getHealth(controller.signal).then(
      () => { if (!controller.signal.aborted) setStatus('API接続：正常') },
      () => { if (!controller.signal.aborted) setStatus('APIに接続できません。バックエンドの起動を確認してください。') },
    )
    return () => controller.abort()
  }, [])

  return (
    <main className="mx-auto max-w-2xl px-6 py-16 text-slate-900">
      <h1 className="text-3xl font-bold text-blue-600">LifeSync</h1>
      <p className="mt-4">カレンダーと家計管理をひとつに。</p>
      <p className="mt-8 rounded-lg border border-slate-200 bg-white p-4" role="status">{status}</p>
    </main>
  )
}
