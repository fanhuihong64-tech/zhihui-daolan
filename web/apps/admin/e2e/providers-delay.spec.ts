import { expect, test } from '@playwright/test'

/**
 * React 520 回归：完整版 ZjProvider 是懒分包，把它人为延迟 2 秒后再打开概览/设备页。
 * 兜底期间只能出骨架，不能渲染会调 useToast 的页面；控制台与 pageerror 都必须是 0。
 */

const identifier = process.env.DEV_ADMIN_IDENTIFIER
const password = process.env.DEV_ADMIN_PASSWORD
const DELAY_MS = 2_000
/** 懒分包：@zhijing/ui/provider 里的 motion/react（设计预览与生产包都叫 motion-<hash>.js） */
const PROVIDER_CHUNK = /\/motion-[^/]+\.js(?:\?.*)?$/

test.describe('完整 Provider 懒加载延迟 @providers', () => {
  test.skip(!identifier || !password, '未配置 DEV_ADMIN_IDENTIFIER / DEV_ADMIN_PASSWORD')

  test('延迟 2 秒打开概览和设备页：控制台 0 error、无 pageerror', async ({ browser, request }) => {
    test.setTimeout(120_000)
    const login = await request.post('/v1/auth/login', { data: { identifier, password } })
    expect(login.ok(), `登录失败：${login.status()}`).toBe(true)
    const projects = (await (await request.get('/v1/projects?limit=100')).json()) as {
      items: { id: string }[]
    }
    const projectId = projects.items[0]?.id
    expect(projectId, '没有可打开的项目').toBeTruthy()

    const openDelayed = async (path: string) => {
      const context = await browser.newContext({
        viewport: { width: 1440, height: 900 },
        locale: 'zh-CN',
      })
      const page = await context.newPage()
      const errors: string[] = []
      let delayed = 0
      page.on('console', (m) => {
        if (m.type() === 'error') errors.push(`console: ${m.text()}`)
      })
      page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`))
      await page.route(PROVIDER_CHUNK, async (route) => {
        delayed += 1
        await new Promise((resolve) => setTimeout(resolve, DELAY_MS))
        await route.continue()
      })
      // 先登录拿会话（request 与 page 共享 context 的 cookie），再打开页面
      await page.request.post('/v1/auth/login', { data: { identifier, password } })
      await page.goto(path)
      // 延迟期间是骨架；完整 Provider 到位后外壳与页面都出来
      await expect(page.getByTestId('zj-shell')).toBeVisible({ timeout: 30_000 })
      await page.waitForTimeout(500)
      expect(delayed, `${path} 应当命中被延迟的 Provider 分包`).toBeGreaterThan(0)
      expect(errors, `${path} 控制台不应有 error`).toEqual([])
      await context.close()
    }

    await openDelayed(`/?p=${projectId}`)
    await openDelayed(`/devices?p=${projectId}`)
  })
})
