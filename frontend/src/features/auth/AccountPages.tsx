// ACCESS_MODE=public account pages (LS-17): sign-up, email verification and password reset.
// They live outside the router (shown by AuthGate before login), so navigation uses history.
import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type MouseEvent,
  type ReactNode,
} from 'react'
import { Button, InputField } from '../../components/ui/Form'
import {
  confirmPasswordReset,
  register,
  requestPasswordReset,
  verifyEmail,
  type AccountResult,
} from '../../lib/auth'

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/
const NETWORK = '送信できませんでした。接続を確認して再試行してください。'

function passwordProblem(value: string) {
  if (value.length < 12 || value.length > 128)
    return 'パスワードは12〜128文字にしてください。'
  if (value.trim() !== value)
    return 'パスワードの先頭・末尾に空白は使えません。'
  return undefined
}

function Card({
  title,
  lead,
  children,
  onSubmit,
}: {
  title: string
  lead?: string
  children: ReactNode
  onSubmit?: (event: FormEvent) => void
}) {
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    document.title = `${title} | LifeSync`
    heading.current?.focus()
  }, [title])
  const body = (
    <>
      <p className="login-brand">LifeSync</p>
      <h1 ref={heading} tabIndex={-1}>
        {title}
      </h1>
      {lead && <p className="login-lead">{lead}</p>}
      {children}
    </>
  )
  return (
    <main className="login-page" id="main">
      {onSubmit ? (
        <form className="login-card" onSubmit={onSubmit} noValidate>
          {body}
        </form>
      ) : (
        <div className="login-card">{body}</div>
      )}
    </main>
  )
}

function BackToLogin({ onNavigate }: { onNavigate: (path: string) => void }) {
  return (
    <nav className="login-links" aria-label="アカウント">
      <a
        href="/"
        onClick={(event: MouseEvent) => {
          event.preventDefault()
          onNavigate('/')
        }}
      >
        ログイン画面へ
      </a>
    </nav>
  )
}

function useSubmit() {
  const [pending, setPending] = useState(false)
  const inFlight = useRef(false)
  async function run(action: () => Promise<void>) {
    if (inFlight.current) return
    inFlight.current = true
    setPending(true)
    try {
      await action()
    } finally {
      inFlight.current = false
      setPending(false)
    }
  }
  return { pending, run }
}

function Done({
  title,
  message,
  onNavigate,
}: {
  title: string
  message: string
  onNavigate: (path: string) => void
}) {
  return (
    <Card title={title}>
      <p className="login-notice" role="status">
        {message}
      </p>
      <BackToLogin onNavigate={onNavigate} />
    </Card>
  )
}

export function RegisterPage({
  onNavigate,
}: {
  onNavigate: (path: string) => void
}) {
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [errors, setErrors] = useState<Record<string, string | undefined>>({})
  const [failure, setFailure] = useState<string | null>(null)
  const [sent, setSent] = useState(false)
  const { pending, run } = useSubmit()

  function submit(event: FormEvent) {
    event.preventDefault()
    const found = {
      display_name: name.trim() ? undefined : '表示名を入力してください。',
      email: EMAIL.test(email.trim())
        ? undefined
        : 'メールアドレスの形式を確認してください。',
      password: passwordProblem(password),
    }
    setErrors(found)
    if (Object.values(found).some(Boolean)) return
    void run(async () => {
      setFailure(null)
      const result: AccountResult = await register({
        email: email.trim(),
        password,
        display_name: name.trim(),
      })
      if (result.ok) {
        setPassword('')
        setSent(true)
      } else if (result.reason === 'invalid' && result.field) {
        setErrors({ [result.field]: '入力内容を確認してください。' })
      } else setFailure(NETWORK)
    })
  }

  if (sent)
    return (
      <Done
        title="確認メールを送りました"
        message="入力したメールアドレスに確認のメールを送りました。メールのリンクを開くと登録が完了します（24時間有効）。届かない場合は迷惑メールのフォルダも確認してください。"
        onNavigate={onNavigate}
      />
    )
  return (
    <Card
      title="新しく登録する"
      lead="メールアドレスで登録します。登録後に確認メールが届きます。"
      onSubmit={submit}
    >
      {failure && (
        <p className="login-error" role="alert">
          {failure}
        </p>
      )}
      <InputField
        label="表示名"
        name="display_name"
        autoComplete="nickname"
        value={name}
        maxLength={80}
        error={errors.display_name}
        required
        onChange={(event) => setName(event.target.value)}
      />
      <InputField
        label="メールアドレス"
        type="email"
        name="email"
        autoComplete="email"
        value={email}
        maxLength={254}
        error={errors.email}
        required
        onChange={(event) => setEmail(event.target.value)}
      />
      <InputField
        label="パスワード（12〜128文字）"
        type="password"
        name="new-password"
        autoComplete="new-password"
        value={password}
        maxLength={128}
        error={errors.password}
        required
        onChange={(event) => setPassword(event.target.value)}
      />
      <Button variant="primary" type="submit" disabled={pending}>
        {pending ? '送信中…' : '登録する'}
      </Button>
      <BackToLogin onNavigate={onNavigate} />
    </Card>
  )
}

export function VerifyEmailPage({
  token,
  onNavigate,
}: {
  token: string
  onNavigate: (path: string) => void
}) {
  const [state, setState] = useState<'checking' | 'done' | 'invalid' | 'error'>(
    token ? 'checking' : 'invalid',
  )
  const started = useRef(false)
  useEffect(() => {
    if (!token || started.current) return
    started.current = true
    void verifyEmail(token).then((result) =>
      setState(
        result.ok ? 'done' : result.reason === 'invalid' ? 'invalid' : 'error',
      ),
    )
  }, [token])
  if (state === 'checking')
    return (
      <Card title="メールアドレスの確認">
        <p role="status">確認しています…</p>
      </Card>
    )
  if (state === 'done')
    return (
      <Done
        title="登録が完了しました"
        message="メールアドレスを確認しました。ログインしてください。"
        onNavigate={onNavigate}
      />
    )
  return (
    <Done
      title="確認できませんでした"
      message={
        state === 'invalid'
          ? 'リンクが正しくないか、有効期限が切れているか、既に使われています。もう一度登録の操作をすると新しいリンクが届きます。'
          : NETWORK
      }
      onNavigate={onNavigate}
    />
  )
}

export function ForgotPasswordPage({
  onNavigate,
}: {
  onNavigate: (path: string) => void
}) {
  const [email, setEmail] = useState('')
  const [error, setError] = useState<string | undefined>()
  const [failure, setFailure] = useState<string | null>(null)
  const [sent, setSent] = useState(false)
  const { pending, run } = useSubmit()

  function submit(event: FormEvent) {
    event.preventDefault()
    if (!EMAIL.test(email.trim())) {
      setError('メールアドレスの形式を確認してください。')
      return
    }
    setError(undefined)
    void run(async () => {
      setFailure(null)
      const result = await requestPasswordReset(email.trim())
      if (result.ok) setSent(true)
      else if (result.reason === 'invalid')
        setError('メールアドレスの形式を確認してください。')
      else setFailure(NETWORK)
    })
  }

  if (sent)
    return (
      <Done
        title="メールを確認してください"
        message="登録済みのメールアドレスであれば、パスワード再設定のリンクを送りました（1時間有効）。"
        onNavigate={onNavigate}
      />
    )
  return (
    <Card
      title="パスワードの再設定"
      lead="登録したメールアドレスに、再設定のリンクを送ります。"
      onSubmit={submit}
    >
      {failure && (
        <p className="login-error" role="alert">
          {failure}
        </p>
      )}
      <InputField
        label="メールアドレス"
        type="email"
        name="email"
        autoComplete="email"
        value={email}
        maxLength={254}
        error={error}
        required
        onChange={(event) => setEmail(event.target.value)}
      />
      <Button variant="primary" type="submit" disabled={pending}>
        {pending ? '送信中…' : '再設定のメールを送る'}
      </Button>
      <BackToLogin onNavigate={onNavigate} />
    </Card>
  )
}

export function ResetPasswordPage({
  token,
  onNavigate,
}: {
  token: string
  onNavigate: (path: string) => void
}) {
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [errors, setErrors] = useState<Record<string, string | undefined>>({})
  const [failure, setFailure] = useState<string | null>(null)
  const [state, setState] = useState<'form' | 'done' | 'invalid'>(
    token ? 'form' : 'invalid',
  )
  const { pending, run } = useSubmit()

  function submit(event: FormEvent) {
    event.preventDefault()
    const digits = code.replace(/\s/g, '')
    const found = {
      password: passwordProblem(password),
      code:
        digits === '' || /^[0-9]{6}$/.test(digits)
          ? undefined
          : '認証アプリに表示された6桁の数字を入力してください。',
    }
    setErrors(found)
    if (Object.values(found).some(Boolean)) return
    void run(async () => {
      setFailure(null)
      const result = await confirmPasswordReset({
        token,
        password,
        ...(digits ? { code: digits } : {}),
      })
      if (result.ok) {
        setPassword('')
        setState('done')
      } else if (result.reason === 'invalid' && result.field === 'password')
        setErrors({
          password: passwordProblem(password) ?? '入力内容を確認してください。',
        })
      else if (result.reason === 'invalid') {
        // A wrong code also spends the link (server side): ask for a new email.
        setPassword('')
        setState('invalid')
      } else setFailure(NETWORK)
    })
  }

  if (state === 'done')
    return (
      <Done
        title="パスワードを変更しました"
        message="新しいパスワードでログインしてください。他の端末のログインはすべて終了しました。"
        onNavigate={onNavigate}
      />
    )
  if (state === 'invalid')
    return (
      <Card title="再設定できませんでした">
        <p className="login-error" role="alert">
          リンクが正しくないか、有効期限が切れているか、既に使われています。二段階認証を設定している場合は、確認コードが正しくないときもリンクが使えなくなります。
        </p>
        <nav className="login-links" aria-label="アカウント">
          <a
            href="/forgot-password"
            onClick={(event) => {
              event.preventDefault()
              onNavigate('/forgot-password')
            }}
          >
            再設定のメールをもう一度送る
          </a>
        </nav>
      </Card>
    )
  return (
    <Card title="新しいパスワード" onSubmit={submit}>
      {failure && (
        <p className="login-error" role="alert">
          {failure}
        </p>
      )}
      <InputField
        label="新しいパスワード（12〜128文字）"
        type="password"
        name="new-password"
        autoComplete="new-password"
        value={password}
        maxLength={128}
        error={errors.password}
        required
        onChange={(event) => setPassword(event.target.value)}
      />
      <InputField
        label="確認コード（6桁・二段階認証を設定した場合）"
        name="code"
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]*"
        maxLength={7}
        value={code}
        error={errors.code}
        onChange={(event) => setCode(event.target.value)}
      />
      <Button variant="primary" type="submit" disabled={pending}>
        {pending ? '変更中…' : 'パスワードを変更する'}
      </Button>
    </Card>
  )
}
