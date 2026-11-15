import { useSearch } from '@tanstack/react-router'
import { useEffect } from 'react'
import { LoginPage, ResetPasswordPage } from './login-page.tsx'
import { scheduleShellPrefetch } from './prefetch-shell.ts'

/** 登录与找回密码的路由入口：查询参数走类型化路由树 */
export function LoginRoute() {
  const { next } = useSearch({ from: '/login' })
  // 表单出现后空闲预取外壳/概览/契约客户端（R10-2），登录后进概览不再现下分包
  useEffect(() => scheduleShellPrefetch(), [])
  return <LoginPage next={next} />
}

export function ResetRoute() {
  const { token } = useSearch({ from: '/reset-password' })
  return <ResetPasswordPage token={token} />
}
