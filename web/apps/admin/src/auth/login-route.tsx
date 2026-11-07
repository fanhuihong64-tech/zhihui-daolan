import { useSearch } from '@tanstack/react-router'
import { LoginPage, ResetPasswordPage } from './login-page.tsx'

/** 登录与找回密码的路由入口：查询参数走类型化路由树 */
export function LoginRoute() {
  const { next } = useSearch({ from: '/login' })
  return <LoginPage next={next} />
}

export function ResetRoute() {
  const { token } = useSearch({ from: '/reset-password' })
  return <ResetPasswordPage token={token} />
}
