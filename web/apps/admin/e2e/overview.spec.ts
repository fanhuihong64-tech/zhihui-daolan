import { expect, type Locator, type Page, test } from '@playwright/test'

/**
 * 项目一览与项目概览冒烟（@overview）：项目卡上的数字与 /v1/project-summaries 一致 → 点卡片进入项目概览 →
 * 开局引导收起后刷新仍收起 → 设备状态里点一台进入设备完整配置页。
 * 需要真实 API 与数据库（同 @shell），账号来自 DEV_ADMIN_IDENTIFIER / DEV_ADMIN_PASSWORD；项目来自数据集导入。
 * 「点设备」一步要求项目里至少有一台激活过的终端（device-sim 激活即可，不需要网关），没有时跳过这一步。
 */
const identifier = process.env.DEV_ADMIN_IDENTIFIER
const password = process.env.DEV_ADMIN_PASSWORD

interface Summary {
  id: string
  name: string
  pois: number
  slots: number
  devices: number
  devicesOnline: number
  devicesOffline: number
}

async function signIn(page: Page): Promise<Summary[]> {
  const r = await page.request.post('/v1/auth/login', { data: { identifier, password } })
  expect(r.ok(), `登录失败：${r.status()}`).toBe(true)
  const s = await page.request.get('/v1/project-summaries')
  expect(s.ok(), `项目一览：${s.status()}`).toBe(true)
  const items = (await s.json()).items as Summary[]
  test.skip(items.length === 0, '库里没有项目：先导入数据集')
  return items
}

/** 卡片里某一格数字：读屏读的最终值（sr-only），不受补间动画影响 */
function figure(card: Locator, label: string): Locator {
  return card
    .locator('dl > div')
    .filter({ has: card.page().locator('dt', { hasText: new RegExp(`^${label}$`) }) })
    .locator('dd .sr-only')
}

test.describe('项目一览与概览 @overview', () => {
  test.skip(!identifier || !password, '未配置 DEV_ADMIN_IDENTIFIER / DEV_ADMIN_PASSWORD')

  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('zj.motion', 'reduce'))
  })

  test('项目卡数字与接口一致，点卡片进入概览', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    const items = await signIn(page)
    const first = items[0] as Summary

    await page.goto('/projects')
    await expect(page.getByRole('heading', { level: 1, name: '项目一览' })).toBeVisible()
    await expect(page.getByTestId('zj-project-card')).toHaveCount(items.length)

    const card = page.getByRole('article', { name: first.name })
    await expect(figure(card, '点位')).toHaveText(String(first.pois))
    await expect(figure(card, '设备位')).toHaveText(String(first.slots))
    await expect(figure(card, '在线')).toHaveText(String(first.devicesOnline))
    await expect(figure(card, '离线')).toHaveText(String(first.devicesOffline))
    // 底图缩略：真实底图的 WebP 缩略加载出来，不是原图
    const thumb = card.locator('[data-thumb-state]')
    await expect(thumb).toHaveAttribute('data-thumb-state', 'loaded', { timeout: 20_000 })
    await expect(thumb.locator('img')).toHaveAttribute('src', /\/thumb\?w=\d+/)

    await card.getByRole('link', { name: `打开项目「${first.name}」` }).click()
    await expect(page).toHaveURL(new RegExp(`[?&]p=${first.id}`))
    await expect(page.getByRole('heading', { level: 1, name: '概览' })).toBeVisible()
    await expect(page.getByRole('region', { name: '关键数字' })).toBeVisible()
    // 概览里的点位、设备位与项目卡一致
    const key = page.getByRole('region', { name: '关键数字' })
    await expect(figure(key, '点位')).toHaveText(String(first.pois))
    await expect(figure(key, '设备位')).toHaveText(String(first.slots))
  })

  test('开局引导可收起，刷新后仍收起', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    const items = await signIn(page)
    await page.goto(`/?p=${(items[0] as Summary).id}`)
    await expect(page.getByRole('heading', { level: 1, name: '概览' })).toBeVisible()

    // 进度加载完（关键数字里出现点位数）再判断引导在不在：六步全做完时引导自动隐藏
    await expect(figure(page.getByRole('region', { name: '关键数字' }), '点位')).toBeAttached()
    const guide = page.getByRole('region', { name: '开局引导' })
    test.skip((await guide.count()) === 0, '六步都做完了，引导已自动隐藏')
    const toggle = guide.getByRole('button', { name: /开局引导/ })
    await expect(toggle).toHaveAttribute('aria-expanded', 'true')
    await expect(guide.locator('li[data-step]')).toHaveCount(6)
    await expect(guide.locator('li[aria-current="step"]')).toHaveCount(1)

    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await expect(guide.locator('li[data-step]')).toHaveCount(0)
    // 收起后仍能直接去做下一步
    await expect(guide.getByRole('link').first()).toBeVisible()

    await page.reload()
    const again = page.getByRole('region', { name: '开局引导' }).getByRole('button', {
      name: /开局引导/,
    })
    await expect(again).toHaveAttribute('aria-expanded', 'false')
    await again.click()
    await expect(again).toHaveAttribute('aria-expanded', 'true')
  })

  for (const vp of [
    { name: '桌面', width: 1440, height: 900 },
    { name: '手机', width: 375, height: 812 },
  ] as const) {
    test(`${vp.name} ${vp.width}：设备状态里点一台进入完整配置页`, async ({ page }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height })
      const items = await signIn(page)
      const project = items.find((p) => p.devices > 0)
      test.skip(!project, '没有激活过的终端：先用 tools/device-sim 激活一台')
      await page.goto(`/?p=${(project as Summary).id}`)
      await expect(page.getByRole('heading', { level: 1, name: '概览' })).toBeVisible()

      const list = page.getByRole('region', { name: '设备状态' })
      const row = list.getByRole('link').filter({ hasNotText: '全部设备' }).first()
      const name = (await row.locator('p').first().textContent())?.trim() ?? ''
      expect(name).not.toBe('')
      await row.click()

      await expect(page).toHaveURL(/\/devices\/[0-9a-f-]{36}/)
      await expect(page.getByRole('heading', { level: 1, name: new RegExp(name) })).toBeVisible()
      for (const block of ['设备位配置', '硬件信息', '健康', '内容版本'])
        await expect(page.getByRole('region', { name: block })).toBeVisible()
      // 没有横向溢出
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      )
      expect(overflow).toBeLessThanOrEqual(0)

      await page.getByRole('link', { name: '全部设备' }).first().click()
      await expect(page).toHaveURL(/\/devices(\?|$)/)
    })
  }
})
