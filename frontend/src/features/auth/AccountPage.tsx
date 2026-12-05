// Account settings for ACCESS_MODE=public (LS-17): the login email and optional two-step
// verification (Q-03). remote mode keeps managing its credentials with the PC's CLI.
import { useCallback, useState, type FormEvent } from 'react'
import { PageHeader } from '../../components/layout/PageHeader'
import { Button, InputField } from '../../components/ui/Form'
import { changeTwoStep, getTwoStep, startTwoStep } from '../../lib/auth'
import type { TwoStepSetup } from '../../types/auth'
import { useResource } from '../../lib/data-resource'

const group = (secret: string) => secret.match(/.{1,4}/g)?.join(' ') ?? secret

export function AccountPage() {
  const [revision, setRevision] = useState(0)
  const load = useCallback((signal: AbortSignal) => getTwoStep(signal), [])
  const status = useResource(load, revision)
  const data = status.status === 'success' ? status.data : undefined
  const [setup, setSetup] = useState<TwoStepSetup | null>(null)
  const [disabling, setDisabling] = useState(false)
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [pending, setPending] = useState(false)

  function reset(message: string | null) {
    setSetup(null)
    setDisabling(false)
    setPassword('')
    setCode('')
    setError(null)
    setNotice(message)
  }

  async function begin() {
    setNotice(null)
    setError(null)
    try {
      setSetup(await startTwoStep())
    } catch {
      setError('キーを作成できませんでした。再試行してください。')
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    const digits = code.replace(/\s/g, '')
    if (!/^[0-9]{6}$/.test(digits) || !password) {
      setError('パスワードと、認証アプリの6桁のコードを入力してください。')
      return
    }
    setPending(true)
    const result = await changeTwoStep(setup ? 'enable' : 'disable', {
      code: digits,
      password,
      ...(setup ? { secret: setup.secret } : {}),
    })
    setPending(false)
    if (result === 'ok') {
      reset(
        setup
          ? '二段階認証を有効にしました。次回からログインに確認コードが必要です。'
          : '二段階認証を無効にしました。',
      )
      setRevision((value) => value + 1)
    } else {
      setCode('')
      setError(
        result === 'invalid'
          ? 'パスワードまたは確認コードが正しくありません（失敗が続くと一時的にロックされます）。'
          : '保存できませんでした。接続を確認して再試行してください。',
      )
    }
  }

  return (
    <>
      <PageHeader
        title="アカウント"
        description="ログインに使うメールアドレスと二段階認証"
      />
      <section className="account-panel" aria-labelledby="account-two-step">
        {status.status === 'loading' && <p role="status">読み込んでいます…</p>}
        {status.status === 'error' && (
          <p role="alert">アカウントの情報を読み込めませんでした。</p>
        )}
        {data && (
          <>
            <dl className="account-facts">
              <dt>メールアドレス</dt>
              <dd>{data.email ?? '未設定'}</dd>
              <dt id="account-two-step">二段階認証</dt>
              <dd>{data.enabled ? '有効' : '無効'}</dd>
            </dl>
            {notice && (
              <p className="login-notice" role="status">
                {notice}
              </p>
            )}
            {!setup && !disabling && (
              <div className="account-actions">
                {data.enabled ? (
                  <Button onClick={() => setDisabling(true)}>
                    二段階認証を無効にする
                  </Button>
                ) : (
                  <Button variant="primary" onClick={() => void begin()}>
                    二段階認証を設定する
                  </Button>
                )}
              </div>
            )}
            {(setup || disabling) && (
              <form
                className="account-form"
                onSubmit={(e) => void submit(e)}
                noValidate
              >
                {setup && (
                  <>
                    <p>
                      認証アプリ（Google Authenticator、Microsoft
                      Authenticatorなど）で「セットアップキーを入力」を選び、次のキーを「時間ベース」で登録してください。キーは他人に見せないでください。
                    </p>
                    <p className="account-secret" aria-label="セットアップキー">
                      {group(setup.secret)}
                    </p>
                    <p>
                      <a href={setup.otpauth_uri}>この端末の認証アプリで開く</a>
                    </p>
                  </>
                )}
                {error && (
                  <p className="login-error" role="alert">
                    {error}
                  </p>
                )}
                <InputField
                  label="認証アプリの確認コード（6桁）"
                  name="code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={7}
                  value={code}
                  required
                  onChange={(event) => setCode(event.target.value)}
                />
                <InputField
                  label="現在のパスワード"
                  type="password"
                  name="password"
                  autoComplete="current-password"
                  maxLength={128}
                  value={password}
                  required
                  onChange={(event) => setPassword(event.target.value)}
                />
                <div className="account-actions">
                  <Button onClick={() => reset(null)}>キャンセル</Button>
                  <Button variant="primary" type="submit" disabled={pending}>
                    {pending ? '保存中…' : setup ? '有効にする' : '無効にする'}
                  </Button>
                </div>
              </form>
            )}
            {!setup && !disabling && error && (
              <p className="login-error" role="alert">
                {error}
              </p>
            )}
          </>
        )}
      </section>
    </>
  )
}
