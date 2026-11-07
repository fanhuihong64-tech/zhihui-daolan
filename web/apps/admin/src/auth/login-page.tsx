import { QueryClientProvider, useQueryClient } from '@tanstack/react-query'
import { AUTH_POLICY, checkPasswordStrength, type Session } from '@zhijing/contract'
import { toUserFacingError } from '@zhijing/sdk'
import { Button, cx, Field, focusRing, Input } from '@zhijing/ui'
import { type FormEvent, type ReactNode, useState } from 'react'
import { api, queryClient } from '../api/client.ts'
import { sessionKey } from './session.tsx'

/** 只允许站内相对路径作为登录后的去处，防止被拿来做开放重定向 */
function safeNext(next: string | undefined): string {
  return next?.startsWith('/') && !next.startsWith('//') ? next : '/_preview'
}

function describe(error: unknown): string {
  const e = toUserFacingError(error)
  if (e.status === 0) return '连不上知径 API，确认服务已启动后重试'
  if (e.key === 'ACCOUNT_LOCKED') {
    const seconds = Number(
      (e.data as { retryAfterSeconds?: number } | undefined)?.retryAfterSeconds,
    )
    const minutes = Number.isFinite(seconds) ? Math.max(1, Math.ceil(seconds / 60)) : null
    return minutes ? `${e.reason}，约 ${minutes} 分钟后可再试` : e.reason
  }
  return `${e.reason}。${e.action}`
}

/** 认证页的版式：左上品牌，表单居中偏上，左下一行说明。三档响应式都只有一列。 */
function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col bg-surface-page">
      <header className="flex h-(--zj-layout-topbar) shrink-0 items-center gap-2 px-6 desktop:px-8">
        <span
          aria-hidden
          className="inline-flex size-6 items-center justify-center rounded-tag bg-surface-inverse text-caption font-medium text-text-inverse"
        >
          径
        </span>
        <span className="text-body-large font-medium text-text-primary">知径</span>
      </header>
      <main className="flex flex-1 justify-center px-6 pt-12 pb-16 tablet:pt-24">
        <div className="flex w-full max-w-(--zj-layout-dialog) flex-col gap-8">{children}</div>
      </main>
      <footer className="px-6 pb-6 text-caption text-text-muted desktop:px-8">
        知径 Zhijing · 导览系统后台
      </footer>
    </div>
  )
}

function FormError({ message }: { message: string | null }) {
  if (!message) return null
  return (
    <p role="alert" className="text-small text-status-danger">
      {message}
    </p>
  )
}

function Heading({ title, description }: { title: string; description: string }) {
  return (
    <div className="flex flex-col gap-2">
      <h1 className="text-headline text-text-primary">{title}</h1>
      <p className="text-body text-text-secondary">{description}</p>
    </div>
  )
}

const textLink = cx(
  focusRing,
  'rounded-tag text-small text-text-secondary underline-offset-4 hover:text-text-primary hover:underline',
)

function Login({ next }: { next: string | undefined }) {
  const client = useQueryClient()
  const [step, setStep] = useState<'password' | 'code'>('password')
  const [identifier, setIdentifier] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [recovery, setRecovery] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  function done(session: Session) {
    client.setQueryData(sessionKey, session)
    window.location.assign(safeNext(next))
  }

  async function submitPassword(event: FormEvent) {
    event.preventDefault()
    if (!identifier.trim() || !password) {
      setError('请输入手机号或邮箱，以及密码')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const result = await api.auth.login({ identifier, password })
      if (result.status === 'signed_in') done(result.session)
      else {
        setPassword('')
        setStep('code')
      }
    } catch (e) {
      setError(describe(e))
    } finally {
      setBusy(false)
    }
  }

  async function submitCode(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const result = await api.auth.verifyTwoFactor(
        recovery ? { recoveryCode: code.trim() } : { code: code.trim() },
      )
      if (result.status === 'signed_in') done(result.session)
    } catch (e) {
      setError(describe(e))
    } finally {
      setBusy(false)
    }
  }

  if (step === 'code') {
    return (
      <AuthLayout>
        <Heading
          title="输入动态验证码"
          description={
            recovery
              ? '输入一个未用过的恢复码，用后即作废'
              : '打开验证器 App，输入知径账号当前的 6 位数字'
          }
        />
        <form onSubmit={submitCode} className="flex flex-col gap-6" noValidate>
          <Field label={recovery ? '恢复码' : '动态验证码'}>
            <Input
              size="lg"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              inputMode={recovery ? 'text' : 'numeric'}
              autoComplete="one-time-code"
              maxLength={recovery ? 11 : 6}
              placeholder={recovery ? 'xxxxx-xxxxx' : '6 位数字'}
              className="font-mono tabular-nums"
              autoFocus
            />
          </Field>
          <FormError message={error} />
          <Button type="submit" variant="primary" size="lg" loading={busy}>
            验证并登录
          </Button>
        </form>
        <div className="flex items-center justify-between gap-4">
          <button
            type="button"
            className={textLink}
            onClick={() => {
              setRecovery((r) => !r)
              setCode('')
              setError(null)
            }}
          >
            {recovery ? '改用动态验证码' : '手机不在身边，用恢复码'}
          </button>
          <button
            type="button"
            className={textLink}
            onClick={() => {
              setStep('password')
              setCode('')
              setError(null)
            }}
          >
            换个账号
          </button>
        </div>
      </AuthLayout>
    )
  }

  return (
    <AuthLayout>
      <Heading title="登录知径后台" description="账号由所在单位的管理员开通" />
      <form onSubmit={submitPassword} className="flex flex-col gap-6" noValidate>
        <div className="flex flex-col gap-4">
          <Field label="手机号或邮箱">
            <Input
              size="lg"
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              autoComplete="username"
              autoFocus
            />
          </Field>
          <Field label="密码">
            <Input
              size="lg"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
            />
          </Field>
        </div>
        <FormError message={error} />
        <Button type="submit" variant="primary" size="lg" loading={busy}>
          登录
        </Button>
      </form>
      <div className="flex items-center justify-between gap-4">
        <a href="/reset-password" className={textLink}>
          忘记密码
        </a>
        <span className="text-small text-text-muted">
          连续输错 {AUTH_POLICY.maxFailedAttempts} 次将锁定 {AUTH_POLICY.lockSeconds / 60} 分钟
        </span>
      </div>
    </AuthLayout>
  )
}

function ResetPassword({ token }: { token: string | undefined }) {
  const [identifier, setIdentifier] = useState('')
  const [password, setPassword] = useState('')
  const [state, setState] = useState<'idle' | 'sent' | 'done'>('idle')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const rules = password ? checkPasswordStrength(password) : []

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError(null)
    try {
      if (token) {
        await api.auth.resetPassword({ token, newPassword: password })
        setState('done')
      } else {
        await api.auth.requestPasswordReset({ identifier })
        setState('sent')
      }
    } catch (e) {
      const err = toUserFacingError(e)
      const detail = (err.data as { rules?: string[] } | undefined)?.rules
      setError(detail?.length ? `密码需要：${detail.join('、')}` : describe(e))
    } finally {
      setBusy(false)
    }
  }

  if (state !== 'idle') {
    return (
      <AuthLayout>
        <Heading
          title={state === 'sent' ? '请查收重设链接' : '密码已更新'}
          description={
            state === 'sent'
              ? '如果这个账号存在，重设链接已经发出，30 分钟内有效'
              : '所有设备上的登录都已退出，用新密码重新登录'
          }
        />
        <a href="/login" className={textLink}>
          返回登录
        </a>
      </AuthLayout>
    )
  }

  return (
    <AuthLayout>
      <Heading
        title={token ? '设置新密码' : '找回密码'}
        description={
          token
            ? `至少 ${AUTH_POLICY.passwordMinLength} 位，包含大写字母、小写字母、数字、符号中的三类`
            : '输入登录用的手机号或邮箱，我们会发送一次性重设链接'
        }
      />
      <form onSubmit={submit} className="flex flex-col gap-6" noValidate>
        {token ? (
          <Field
            label="新密码"
            hint={rules.length ? `还需要：${rules.join('、')}` : password ? '强度足够' : undefined}
          >
            <Input
              size="lg"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="new-password"
              autoFocus
            />
          </Field>
        ) : (
          <Field label="手机号或邮箱">
            <Input
              size="lg"
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              autoComplete="username"
              autoFocus
            />
          </Field>
        )}
        <FormError message={error} />
        <Button
          type="submit"
          size="lg"
          loading={busy}
          disabled={token ? rules.length > 0 || !password : !identifier}
        >
          {token ? '保存新密码' : '发送重设链接'}
        </Button>
      </form>
      <a href="/login" className={textLink}>
        返回登录
      </a>
    </AuthLayout>
  )
}

export function LoginPage({ next }: { next: string | undefined }) {
  return (
    <QueryClientProvider client={queryClient}>
      <Login next={next} />
    </QueryClientProvider>
  )
}

export function ResetPasswordPage({ token }: { token: string | undefined }) {
  return <ResetPassword token={token} />
}
