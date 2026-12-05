import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type MouseEvent,
} from 'react'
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
  mode = 'remote',
  onNavigate,
}: {
  notice?: string
  onSuccess: () => Promise<void>
  // public (LS-17): email + password, code only when two-step verification is enabled.
  mode?: 'remote' | 'public'
  onNavigate?: (path: string) => void
}) {
  const isPublic = mode === 'public'
  const [email, setEmail] = useState('')
  const [emailError, setEmailError] = useState<string | undefined>()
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

  function go(event: MouseEvent, path: string) {
    if (!onNavigate) return
    event.preventDefault()
    onNavigate(path)
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (inFlight.current) return
    const digits = code.replace(/\s/g, '')
    const address = email.trim()
    const badEmail = isPublic && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(address)
    const badCode = (!isPublic || digits !== '') && !/^[0-9]{6}$/.test(digits)
    setEmailError(badEmail ? 'メールアドレスを入力してください。' : undefined)
    setCodeError(
      badCode
        ? '認証アプリに表示された6桁の数字を入力してください。'
        : undefined,
    )
    if (badEmail || badCode) return
    inFlight.current = true
    setPending(true)
    setError(null)
    try {
      const result = await login(
        password,
        digits === '' ? null : digits,
        isPublic ? address : undefined,
      )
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
            ? isPublic
              ? 'メールアドレス・パスワード・確認コードのいずれかが正しくないか、メールアドレスの確認が済んでいません。'
              : 'パスワードまたは確認コードが正しくありません。'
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
          {isPublic
            ? 'メールアドレスとパスワードを入力してください。'
            : 'パスワードと、認証アプリに表示される6桁の確認コードを入力してください。'}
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
        {isPublic && (
          <InputField
            label="メールアドレス"
            type="email"
            name="email"
            autoComplete="username"
            value={email}
            maxLength={254}
            error={emailError}
            required
            onChange={(event) => setEmail(event.target.value)}
          />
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
          label={
            isPublic
              ? '確認コード（6桁・二段階認証を設定した場合）'
              : '確認コード（6桁）'
          }
          name="code"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]*"
          maxLength={7}
          value={code}
          error={codeError}
          required={!isPublic}
          onChange={(event) => setCode(event.target.value)}
        />
        <Button variant="primary" type="submit" disabled={pending || !password}>
          {pending ? 'ログイン中…' : 'ログイン'}
        </Button>
        {isPublic ? (
          <nav className="login-links" aria-label="アカウント">
            <a href="/register" onClick={(event) => go(event, '/register')}>
              新しく登録する
            </a>
            <a
              href="/forgot-password"
              onClick={(event) => go(event, '/forgot-password')}
            >
              パスワードを忘れた場合
            </a>
          </nav>
        ) : (
          <p className="login-help">
            スマホや認証アプリを紛失した場合は、PCで
            <code>uv run python -m app.auth_admin setup --reset</code>
            を実行して再設定してください。
          </p>
        )}
      </form>
    </main>
  )
}
