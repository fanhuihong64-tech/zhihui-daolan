import { QueryClientProvider, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import type { Session } from '@zhijing/contract'
import { AUTH_POLICY, checkPasswordStrength } from '@zhijing/contract/auth'
import { type FormEvent, type ReactNode, useState } from 'react'
import { authApi, toFacingError } from '../api/auth-client.ts'
import { queryClient } from '../api/query-client.ts'
import { Field, objButtonAttrs } from '../objects/components.tsx'
import { LogoMark } from '../objects/logo-mark.tsx'
import { loginTarget } from './access.ts'
import { applySession } from './apply-session.ts'
import { warmRouteChunks } from './route-warm.ts'
import './auth.css'

/** 只允许站内相对路径作为登录后的去处，防止被拿来做开放重定向 */
function safeNext(next: string | undefined): string {
  return next?.startsWith('/') && !next.startsWith('//') ? next : '/projects'
}

/**
 * 登录后该去哪：平台账号先落平台总控系统层（不先闪项目页）；其他账号带了站内 next
 * （分享链接、深链）就去那里，否则按会话的访问视图落地——系统账号进系统首页，
 * 项目管理员直接进自己的项目，没有可进入的项目时停在根页，由外壳给出空状态。
 */
function landingRoute(session: Session, next: string | undefined) {
  return loginTarget(session, next)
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

/**
 * 认证页的版式（登录 / 动态验证码 / 找回 / 重设共用）：
 * 电脑档左右分栏——左边深色品牌区（新「径」主标、一句话、一条走到终点圆环的路），右边表单；
 * 平板与手机收成一列，品牌区退成表单上方的一行主标。手机上表单贴着顶部，键盘弹起不遮主按钮。
 * 同一个 LogoMark 在各档都在 DOM 里（只是换位置），渐变定义不会落进 display:none 的 SVG。
 */
function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="zj-auth">
      <aside className="zj-auth__brand">
        <svg
          className="zj-auth__route"
          viewBox="0 0 600 800"
          preserveAspectRatio="xMidYMin slice"
          aria-hidden="true"
          focusable="false"
        >
          {/* 电脑档：路沿深色区右侧爬上来；手机 / 平板：从左下绕上来，铺在表单下方的空处 */}
          <path
            className="zj-auth__route-line zj-auth__route-line--wide"
            d="M560 830C600 700 470 640 520 520 570 400 600 330 520 230 460 150 450 110 470 64"
          />
          <path
            className="zj-auth__route-line zj-auth__route-line--narrow"
            d="M-20 800C100 700 260 760 300 620 330 520 260 420 400 330 520 250 500 160 470 64"
          />
          <circle className="zj-auth__route-ring" cx="470" cy="64" r="15" />
          <circle className="zj-auth__route-dot" cx="470" cy="64" r="6" />
        </svg>
        <div className="zj-auth__mark">
          <LogoMark className="zj-auth__logo" />
          <span className="zj-auth__name">知径</span>
        </div>
        <p className="zj-auth__line">把导览地图、讲解内容和每一块导览屏，管在一处</p>
        <p className="zj-auth__foot">知径 Zhijing · 导览系统后台</p>
      </aside>
      <main className="zj-auth__main">
        <div className="zj-auth__panel">{children}</div>
      </main>
    </div>
  )
}

function FormError({ message }: { message: string | null }) {
  if (!message) return null
  return (
    <p role="alert" className="zj-auth__error">
      {message}
    </p>
  )
}

function Heading({ title, description }: { title: string; description?: string }) {
  return (
    <div className="zj-auth__heading">
      <h1 className="zj-auth__title">{title}</h1>
      {description && <p className="zj-auth__desc">{description}</p>}
    </div>
  )
}

/** 一屏唯一的主按钮：晨光渐变胶囊（同空间页「保存这个点位」），原生 submit 才能回车提交 */
function SubmitButton({
  busy,
  disabled,
  children,
}: {
  busy: boolean
  disabled?: boolean
  children: ReactNode
}) {
  const off = busy || disabled
  return (
    <button
      type="submit"
      {...objButtonAttrs('primary', 'zj-auth__submit')}
      data-state={off ? 'disabled' : undefined}
      disabled={off}
      aria-busy={busy || undefined}
    >
      {children}
    </button>
  )
}

/** 次要跳转：墨色细字，不抢主按钮 */
const textLink = 'zj-auth__link'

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
  /** 本页连续输错几次（只用来就地提示「最多还能试几次」；锁定以服务端为准） */
  const [misses, setMisses] = useState(0)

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
      const wrong = toFacingError(e).key === 'INVALID_CREDENTIALS'
      const count = wrong ? misses + 1 : 0
      setMisses(count)
      setError(wrong ? missMessage(count) : describe(e))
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
          title={recovery ? '输入恢复码' : '输入动态验证码'}
          description={recovery ? '恢复码用一次就作废' : '验证器 App 里知径账号的 6 位数字'}
        />
        <form onSubmit={submitCode} className="zj-auth__form" noValidate>
          <Field
            label={recovery ? '恢复码' : '动态验证码'}
            className="zj-auth__field zj-auth__field--code"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            inputMode={recovery ? 'text' : 'numeric'}
            autoComplete="one-time-code"
            maxLength={recovery ? 11 : 6}
            placeholder={recovery ? 'xxxxx-xxxxx' : '6 位数字'}
            autoFocus
          />
          <FormError message={error} />
          <SubmitButton busy={busy}>{busy ? '正在验证' : '验证并登录'}</SubmitButton>
        </form>
        <div className="zj-auth__links">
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
      <Heading title="登录知径后台" />
      <form onSubmit={submitPassword} className="zj-auth__form" noValidate>
        <Field
          label="手机号或邮箱"
          placeholder="手机号或邮箱"
          className="zj-auth__field"
          value={identifier}
          onChange={(e) => {
            warmTarget()
            setIdentifier(e.target.value)
          }}
          autoComplete="username"
          autoFocus
        />
        <Field
          label="密码"
          placeholder="密码"
          className="zj-auth__field"
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="current-password"
        />
        <FormError message={error} />
        <SubmitButton busy={busy}>{busy ? '正在登录' : '登录'}</SubmitButton>
      </form>
      <div className="zj-auth__links">
        <a href="/reset-password" className={textLink}>
          忘记密码
        </a>
      </div>
    </AuthLayout>
  )
}

/** 输错后就地说清还剩几次：服务端可能另记了别处的失败，所以说「最多」 */
function missMessage(count: number): string {
  const left = AUTH_POLICY.maxFailedAttempts - count
  const lock = `锁定 ${AUTH_POLICY.lockSeconds / 60} 分钟`
  if (left <= 0) return `账号或密码不正确，再错一次可能会${lock}`
  return `账号或密码不正确，最多还能试 ${left} 次，之后${lock}`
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
              ? '账号存在的话，链接已发出，30 分钟内有效'
              : '各设备上的登录已退出，用新密码重新登录'
          }
        />
        <a href="/login" {...objButtonAttrs('primary', 'zj-auth__submit')}>
          返回登录
        </a>
      </AuthLayout>
    )
  }

  // 新密码的规则只在输入时就地出现（还差哪几类），不常驻一段说明
  const ruleHint =
    token && password ? (rules.length ? `还需要：${rules.join('、')}` : '强度足够') : null

  return (
    <AuthLayout>
      <Heading title={token ? '设置新密码' : '找回密码'} />
      <form onSubmit={submit} className="zj-auth__form" noValidate>
        {token ? (
          <>
            <Field
              label="新密码"
              placeholder={`新密码，至少 ${AUTH_POLICY.passwordMinLength} 位`}
              className="zj-auth__field"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="new-password"
              autoFocus
            />
            {ruleHint && (
              <p
                className="zj-auth__hint"
                data-ok={rules.length ? undefined : ''}
                aria-live="polite"
              >
                {ruleHint}
              </p>
            )}
          </>
        ) : (
          <Field
            label="手机号或邮箱"
            placeholder="登录用的手机号或邮箱"
            className="zj-auth__field"
            value={identifier}
            onChange={(e) => setIdentifier(e.target.value)}
            autoComplete="username"
            autoFocus
          />
        )}
        <FormError message={error} />
        <SubmitButton busy={busy} disabled={token ? rules.length > 0 || !password : !identifier}>
          {token ? '保存新密码' : '发送重设链接'}
        </SubmitButton>
      </form>
      <div className="zj-auth__links">
        <a href="/login" className={textLink}>
          返回登录
        </a>
      </div>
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
