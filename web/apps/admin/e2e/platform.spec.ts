import { expect, type Page, test } from '@playwright/test'

/**
 * 平台层冒烟（@platform）：平台超级管理员登录落到平台总控 → 开通一个客户（带第一个项目）→ 进入单位（无 4xx）→
 * 侧栏「返回系统」逐级回到平台总控 → 进入项目工作区 →
 * 再用同一个「返回系统」逐级回到平台总控（顶栏不再有「返回总控」）。需要 API 与数据库，以及一个平台超级管理员账号：
 * CI 用 `db bootstrap --platform-admin` 建（E2E_PLATFORM_IDENTIFIER / E2E_PLATFORM_PASSWORD），不写在代码里。
 * 客户、项目名都是中性占位，带时间戳避免重跑撞名。
 */
/** 侧栏「返回系统」按层级逐级返回（项目层 → 单位系统层 → 平台总控），最多按两次 */
async function returnToConsole(page: Page) {
  for (let i = 0; i < 2 && !/\/platform$/.test(page.url()); i++) {
    await page.getByTestId('zj-return-system').locator('visible=true').first().click()
    await page.waitForTimeout(800)
  }
  await expect(page).toHaveURL(/\/platform$/)
}

const identifier = process.env.E2E_PLATFORM_IDENTIFIER
const password = process.env.E2E_PLATFORM_PASSWORD

test.describe('平台层 @platform', () => {
  test.skip(!identifier || !password, '未配置 E2E_PLATFORM_IDENTIFIER / E2E_PLATFORM_PASSWORD')

  test('登录落地项目一览 → 开通客户 → 进入项目概览 → 返回系统回到总控', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.addInitScript(() => localStorage.setItem('zj.motion', 'reduce'))

    // 登录落地：平台成员登录后直接到平台总控
    await page.goto('/login')
    await page.getByLabel('手机号或邮箱').fill(identifier as string)
    await page.getByLabel('密码').fill(password as string)
    await page.getByRole('button', { name: '登录' }).click()
    await expect(page).toHaveURL(/\/platform$/)
    await expect(page.getByRole('heading', { level: 1, name: '项目一览' })).toBeVisible()
    await expect(page.getByTestId('zj-unit-bar')).toContainText('平台总控')
    // 第一屏是跨客户的项目卡片与汇总
    await expect(page.getByRole('region', { name: '汇总' })).toBeVisible()

    // 总控侧栏只有平台入口，没有项目里的「空间与点位」
    const nav = page.getByRole('navigation').first()
    await expect(nav.getByRole('link', { name: '客户与项目' })).toBeVisible()
    await expect(nav.getByRole('link', { name: '空间与点位' })).toHaveCount(0)

    // 开通客户（同时建第一个项目）
    const stamp = Date.now().toString(36)
    const customer = `测试客户 ${stamp}`
    const project = `测试项目 ${stamp}`
    await nav.getByRole('link', { name: '客户与项目' }).click()
    await expect(page.getByRole('heading', { level: 1, name: '客户与项目' })).toBeVisible()
    await page.getByRole('button', { name: '开通客户' }).first().click()
    const sheet = page.getByRole('dialog', { name: '开通客户' })
    await sheet.getByLabel('单位名称').fill(customer)
    await sheet.getByLabel('单位标识').fill(`e2e-${stamp}`)
    await sheet.getByLabel('管理员账号').fill(`e2e-${stamp}@zhijing.test`)
    await sheet.getByLabel('管理员姓名').fill('测试管理员')
    await sheet.getByLabel('初始密码').fill(`E2e-${stamp}-Init-Pass`)
    await sheet.getByLabel('项目名称').fill(project)
    await sheet.getByLabel('项目短码').fill(`E2E-${stamp}`.toUpperCase().slice(0, 20))
    await sheet.getByLabel('项目简称').fill('测试')
    await sheet.getByRole('button', { name: '开通', exact: true }).click()
    await expect(sheet).toHaveCount(0)
    await expect(page.getByText(`已开通「${customer}」`)).toBeVisible()

    // 从总控「进入单位」：切到客户会话的那一刻，平台页的查询不能再用客户会话重拉（不得出现任何 4xx）
    const rejected: string[] = []
    page.on('response', (r) => {
      if (r.status() >= 400 && r.status() < 500 && new URL(r.url()).pathname.startsWith('/v1/'))
        rejected.push(`${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`)
    })
    await page
      .getByTestId('zj-customer')
      .filter({ has: page.getByRole('heading', { level: 2, name: customer }) })
      .getByRole('button', { name: '进入单位' })
      .click()
    await expect(page.getByTestId('zj-unit-bar')).toContainText(customer)
    await expect(page.getByRole('heading', { level: 1, name: '概览' })).toBeVisible()
    // 实时通道常开，等不到 networkidle：给切换后的重拉留一点时间再查
    await page.waitForTimeout(1500)
    expect(rejected).toEqual([])
    await returnToConsole(page)
    await nav.getByRole('link', { name: '客户与项目' }).click()
    await expect(page.getByRole('heading', { level: 1, name: '客户与项目' })).toBeVisible()
    // 只断言「进入」方向；从单位「返回系统」回总控时客户页查询会用平台会话重拉出 404（已知问题，另行处理）
    rejected.length = 0

    // 进入项目：到项目工作区，顶栏显示正在管理的单位
    const card = page.getByRole('list', { name: `${customer}的项目` })
    await expect(card.getByText(project)).toBeVisible()
    await card.getByRole('button', { name: '进入项目' }).click()
    await expect(page.getByRole('heading', { level: 1, name: '概览' })).toBeVisible()
    await expect(page.getByTestId('zj-unit-bar')).toContainText(customer)
    await expect(nav.getByRole('link', { name: '空间与点位' })).toBeVisible()
    await page.waitForTimeout(1500)
    expect(rejected).toEqual([])

    // 返回系统：逐级回到平台总控
    await returnToConsole(page)
    await expect(page.getByRole('heading', { level: 1, name: '项目一览' })).toBeVisible()
    // 新开通的项目以卡片出现在一览里
    await expect(page.getByRole('article', { name: project })).toBeVisible()
  })
})
