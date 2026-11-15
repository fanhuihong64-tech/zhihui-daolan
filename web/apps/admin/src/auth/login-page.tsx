import { QueryClientProvider, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import type { Session } from '@zhijing/contract'
import { AUTH_POLICY, checkPasswordStrength } from '@zhijing/contract/auth'
import { Logo } from '@zhijing/icons'
import { Button, cx, Field, Input, textLink as uiTextLink } from '@zhijing/ui'
import { type FormEvent, type ReactNode, useState } from 'react'
import { authApi, toFacingError } from '../api/auth-client.ts'
import { queryClient } from '../api/query-client.ts'
import { landingTarget } from './access.ts'
import { applySession } from './apply-session.ts'
import { warmRouteChunks } from './route-warm.ts'

/** 只允许站内相对路径作为登录后的去处，防止被拿来做开放重定向 */
function safeNext(next: string | undefined): string {
  return next?.startsWith('/') && !next.startsWith('//') ? next : '/projects'
}

/**
 * 登录后该去哪：带了站内 next（分享链接、深链）就去那里；
 * 否则按会话的访问视图落地——系统账号进系统首页，项目管理员直接进自己的项目，
 * 没有可进入的项目时停在根页，由外壳给出空状态。
 */
function landingRoute(session: Session, next: string | undefined) {
  if (next?.startsWith('/') && !next.startsWith('//')) return { to: next }
  const target = landingTarget(session)
  if (target.kind === 'empty') return { to: '/' }
  return { to: target.to, search: target.search }
}

function describe(error: unknown): string {
  const e = toFacingError(error)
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
      <header className="flex shrink-0 items-center px-6 pt-6 desktop:px-8 desktop:pt-8">
        <Logo variant="lockup" title="知径 Zhijing" className="h-12 w-auto" />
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

/** 文字链接：石青（组件层 link.*），正文里的跳转 */
const textLink = cx(uiTextLink, 'text-small')

function Login({ next }: { next: string | undefined }) {
  const client = useQueryClient()
  const navigate = useNavigate()
  const [step, setStep] = useState<'password' | 'code'>('password')
  const [identifier, setIdentifier] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [recovery, setRecovery] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  // Q2-2 返工三：用户一开始输入账号（或提交的那一刻），就把登录成功后要去的
  // 路由分包并行下起来，分包下载与打字/登录请求往返重叠。此前只有登录页的
  // 空闲预取（约 2.4s 才轮到）与点击后路由门/外壳的串行两波，立即登录时
  // 全都挤在点击之后。import 本身有缓存，重复触发只是空转，无需去重状态。
  const warmTarget = () => warmRouteChunks(safeNext(next))

  function done(session: Session) {
    // Q1 返工三：先清掉上一个账号留下的数据缓存（只留 auth 键），再写新会话。
    // P2 收口改站内跳转后页面不再整页刷新，react-query 缓存跨账号保留：
    // applySession 只把旧查询标失效，数据在新账号的请求回来之前一直渲染，
    // 换人登录会短暂看到上一个客户的项目与设备（共用电脑的展厅/前台场景
    // 是真串扰）；整页刷新时代缓存随页面自然清掉，所以这是收口引入的回退。
    // 清的只是数据缓存，已下载的 JS 分包不受影响，性能收益保留。
    client.removeQueries({ predicate: (q) => q.queryKey[0] !== 'auth' })
    // 返工二 P2 收口：登录后走路由内跳转，不再整页 assign。旧写法先
    // setQueryData 又整页刷新——缓存随页面一起扔掉、几百 KB 分包在新页面
    // 里全量重下重解析（概览窗口实测多约百个请求），概览永远追不平旧版。
    // applySession 一并把会话写进缓存＋同步路由门结论与登录痕迹，
    // 目标页的 beforeLoad 直接命中，不再多问一次会话。
    void applySession(client, session)
    void navigate({ ...landingRoute(session, next), replace: true } as never)
  }

  async function submitPassword(event: FormEvent) {
    event.preventDefault()
    warmTarget() // 提交瞬间先发起预热，与下面的登录请求并行（不等它返回）
    if (!identifier.trim() || !password) {
      setError('请输入手机号或邮箱，以及密码')
      return
    }
    setBusy(true)
    setError(null)
    try {
      const result = await authApi.login({ identifier, password })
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
    warmTarget()
    setBusy(true)
    setError(null)
    try {
      const result = await authApi.verifyTwoFactor(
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
              onChange={(e) => {
                warmTarget()
                setIdentifier(e.target.value)
              }}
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
        await authApi.resetPassword({ token, newPassword: password })
        setState('done')
      } else {
        await authApi.requestPasswordReset({ identifier })
        setState('sent')
      }
    } catch (e) {
      const err = toFacingError(e)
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
