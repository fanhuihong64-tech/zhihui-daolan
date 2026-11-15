import { expect, type Page, test } from '@playwright/test'

/**
 * 平台层冒烟（@platform）：平台超级管理员登录落到平台总控 → 客户与项目 → 只填名称开通客户 →
 * 落到这个客户的页面 → 新建项目（只填名称）→ 直接进入该项目工作区 → 返回系统回到总控。
 * 需要 API 与数据库，以及一个平台超级管理员账号：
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

  test('登录落地项目一览 → 只填名称开通客户 → 客户页建项目 → 进入项目 → 返回系统', async ({
    page,
  }) => {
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

    const rejected: string[] = []
    page.on('response', (r) => {
      const path = new URL(r.url()).pathname
      // 没有底图的项目本来就没有封面，404 是预期；这里只盯别的 4xx
      if (
        r.status() >= 400 &&
        r.status() < 500 &&
        path.startsWith('/v1/') &&
        !path.endsWith('/cover')
      )
        rejected.push(`${r.status()} ${r.request().method()} ${path}`)
    })

    const nav = page.getByRole('navigation').first()
    await nav.getByRole('link', { name: '客户与项目' }).click()
    await expect(page.getByRole('heading', { level: 1, name: '客户与项目' })).toBeVisible()

    // 开通客户：只有名称必填，管理员与项目都不强迫
    const stamp = Date.now().toString(36)
    const customer = `测试客户 ${stamp}`
    const project = `测试项目 ${stamp}`
    await page.getByRole('button', { name: '开通客户' }).first().click()
    const sheet = page.getByRole('dialog', { name: '开通客户' })
    await sheet.getByLabel('客户名称').fill(customer)
    await sheet.getByRole('button', { name: '开通这个客户' }).click()
    await expect(sheet).toHaveCount(0)

    // 落到这个客户的页面：还没有项目、没有管理员，主按钮是「新建项目」
    await expect(page).toHaveURL(/\/platform\/customers\/[0-9a-f-]+$/)
    await expect(page.getByRole('heading', { level: 1, name: customer })).toBeVisible()
    await expect(page.getByText('这个客户还没有项目')).toBeVisible()
    await expect(page.getByText('还没有管理员')).toBeVisible()

    // 新建项目：只填名称，默认是客户名
    await page.getByRole('button', { name: '新建项目' }).click()
    const projectSheet = page.getByRole('dialog', { name: '新建项目' })
    await expect(projectSheet.getByLabel('项目名称')).toHaveValue(customer)
    await projectSheet.getByLabel('项目名称').fill(project)
    await projectSheet.getByRole('button', { name: '建好这个项目' }).click()
    await expect(projectSheet).toHaveCount(0)

    // 建完直接进这个项目：顶栏显示正在管理的单位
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

    // 客户页仍能打开，项目行在
    await nav.getByRole('link', { name: '客户与项目' }).click()
    await page.getByRole('link', { name: customer }).click()
    await expect(page.getByRole('heading', { level: 1, name: customer })).toBeVisible()
    await expect(page.getByRole('button', { name: new RegExp(project) })).toBeVisible()
  })
})
