import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

/**
 * React 520：完整版 ZjProvider 是懒分包，它到位前 Suspense 兜底不能渲染页面。
 * 这里把 Outlet 换成「一挂载就调 useToast」的页面：只要兜底期渲染它，
 * 轻量版 ZjLightProvider 没有 Toast 上下文，渲染就会抛
 * 「useToast 需要在 <ZjProvider> 内使用」。
 */
vi.mock('@tanstack/react-router', async () => {
  const { createElement } = await import('react')
  const { useToast } = await import('@zhijing/ui')
  return {
    useLocation: () => ({ pathname: '/overview' }),
    Outlet: () => {
      useToast()
      return createElement('div', null, 'PAGE')
    },
  }
})

vi.mock('../src/settings.ts', () => ({
  useSettings: () => ({ motion: 'system', theme: 'system' }),
}))

const { Providers } = await import('../src/providers.tsx')

describe('Providers 懒加载兜底（React 520）', () => {
  it('完整版 Provider 未到位时只出骨架，不渲染会调 useToast 的页面', () => {
    const html = renderToStaticMarkup(createElement(Providers))
    expect(html).toContain('知径 Zhijing · 导览系统后台')
    expect(html).not.toContain('PAGE')
  })
})
