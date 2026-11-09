import { RouterProvider } from '@tanstack/react-router'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { installErrorReporter, reportClientError } from './api/error-reporter.ts'
import { router } from './router.tsx'
import { applySettings } from './settings.ts'
import { installStaleBuildReload } from './shell/stale-build.ts'
import { installTranslateGuard } from './shell/translate-guard.ts'
import './styles.css'

applySettings()
installErrorReporter()
// 发版后旧标签页要的页面包已不存在：自动刷新一次载入新版本
installStaleBuildReload()
// 浏览器「翻译此页」改动了文字节点时不再整页崩到「这一页出错了」
installTranslateGuard()

const reportReact = (error: unknown, componentStack?: string) =>
  reportClientError('react', error, componentStack)

const root = document.getElementById('root')
if (!root) throw new Error('缺少 #root')
createRoot(root, {
  // React 渲染错误（含组件栈）也上报
  onUncaughtError: (error, info) => reportReact(error, info.componentStack),
  onCaughtError: (error, info) => reportReact(error, info.componentStack),
}).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
)
