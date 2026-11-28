import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Button, InputField } from '../../components/ui/Form'
import { login } from '../../lib/auth'

function lockedMessage(seconds?: number) {
  if (!seconds)
    return 'ログインの試行回数が上限に達しました。しばらく待ってから再試行してください。'
  const minutes = Math.ceil(seconds / 60)
  return `ログインの試行回数が上限に達しました。約${minutes}分後に再試行してください。`
}

export function LoginPage({
  notice,
  onSuccess,
}: {
  notice?: string
  onSuccess: () => Promise<void>
}) {
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [codeError, setCodeError] = useState<string | undefined>()
  const [pending, setPending] = useState(false)
  const inFlight = useRef(false)
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    document.title = 'ログイン | LifeSync'
    heading.current?.focus()
  }, [])

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (inFlight.current) return
    const digits = code.replace(/\s/g, '')
    if (!/^[0-9]{6}$/.test(digits)) {
      setCodeError('認証アプリに表示された6桁の数字を入力してください。')
      return
    }
    setCodeError(undefined)
    inFlight.current = true
    setPending(true)
    setError(null)
    try {
      const result = await login(password, digits)
      if (result.ok) {
        setPassword('')
        await onSuccess()
        return
      }
      setCode('')
      setError(
        result.reason === 'locked'
          ? lockedMessage(result.retryAfter)
          : result.reason === 'invalid'
            ? 'パスワードまたは確認コードが正しくありません。'
            : 'ログインできませんでした。接続を確認して再試行してください。',
      )
    } finally {
      inFlight.current = false
      setPending(false)
    }
  }

  return (
    <main className="login-page" id="main">
      <form
        className="login-card"
        onSubmit={(event) => void submit(event)}
        noValidate
      >
        <p className="login-brand">LifeSync</p>
        <h1 ref={heading} tabIndex={-1}>
          ログイン
        </h1>
        <p className="login-lead">
          パスワードと、認証アプリに表示される6桁の確認コードを入力してください。
        </p>
        {notice && !error && (
          <p className="login-notice" role="status">
            {notice}
          </p>
        )}
        {error && (
          <p className="login-error" role="alert">
            {error}
          </p>
        )}
        <InputField
          label="パスワード"
          type="password"
          name="password"
          autoComplete="current-password"
          value={password}
          maxLength={128}
          required
          onChange={(event) => setPassword(event.target.value)}
        />
        <InputField
          label="確認コード（6桁）"
          name="code"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]*"
          maxLength={7}
          value={code}
          error={codeError}
          required
          onChange={(event) => setCode(event.target.value)}
        />
        <Button variant="primary" type="submit" disabled={pending || !password}>
          {pending ? 'ログイン中…' : 'ログイン'}
        </Button>
        <p className="login-help">
          スマホや認証アプリを紛失した場合は、PCで
          <code>uv run python -m app.auth_admin setup --reset</code>
          を実行して再設定してください。
        </p>
      </form>
    </main>
  )
}
