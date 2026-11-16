import { expect, type Page, test } from '@playwright/test'

/**
 * 万能搜索框（@palette）：对象名直达、动作直达、最近访问、无结果新建、手机全屏、越权项不出现。
 * 需要真实 API 与数据库（同 @shell）；账号来自 DEV_ADMIN_IDENTIFIER / DEV_ADMIN_PASSWORD。
 */
const identifier = process.env.DEV_ADMIN_IDENTIFIER
const password = process.env.DEV_ADMIN_PASSWORD

async function signInProject(page: Page, viewport = { width: 1440, height: 900 }) {
  await page.setViewportSize(viewport)
  const login = await page.request.post('/v1/auth/login', { data: { identifier, password } })
  expect(login.ok(), `登录失败：${login.status()}`).toBe(true)
  const session = await (await page.request.get('/v1/auth/session')).json()
  const customer = session.tenants.find((t: { kind: string }) => t.kind === 'customer')
  expect(customer, '账号需要能进入一个客户单位').toBeTruthy()
  const switched = await page.request.post('/v1/auth/tenant', {
    data: { tenantId: customer.id },
  })
  expect(switched.ok(), `切换单位失败：${switched.status()}`).toBe(true)
  const projects = await (await page.request.get('/v1/projects?limit=100')).json()
  expect(projects.items.length, '客户单位里至少要有真实项目').toBeGreaterThan(0)
  const entered = await page.request.post('/v1/auth/enter-project', {
    data: { projectId: projects.items[0].id },
  })
  expect(entered.ok(), `进入项目失败：${entered.status()}`).toBe(true)
  await page.goto('/')
  await expect(page.getByTestId('zj-shell')).toBeVisible()
  return { projectId: projects.items[0].id as string }
}

async function openPalette(page: Page) {
  await page.keyboard.press('ControlOrMeta+k')
  const palette = page.getByTestId('zj-palette')
  await expect(palette).toBeVisible()
  const input = page.getByRole('combobox', { name: '搜索或输入命令' })
  await expect(input).toBeFocused()
  return input
}

test.describe('万能搜索框 @palette', () => {
  test.skip(!identifier || !password, '未配置 DEV_ADMIN_IDENTIFIER / DEV_ADMIN_PASSWORD')

  test('对象名直达、动作直达、最近访问置顶', async ({ page }) => {
    const { projectId } = await signInProject(page)
    const pois = await (await page.request.get(`/v1/pois?projectId=${projectId}&limit=100`)).json()
    const poi = pois.items.find((p: { name: { zh: string } }) => p.name.zh)
    expect(poi, '项目里至少要有一个点位').toBeTruthy()

    const input = await openPalette(page)
    await input.fill(poi.name.zh)
    const palette = page.getByTestId('zj-palette')
    await expect(palette.getByRole('group', { name: '点位' })).toBeVisible()
    await input.press('Enter')
    await expect(palette).toBeHidden()
    await expect(page).toHaveURL(/\/space\?.*poi=/)

    // 刚选的点位排在最前
    await openPalette(page)
    const recent = palette.getByRole('group', { name: '最近访问' })
    await expect(
      recent.getByRole('option', { name: new RegExp(poi.name.zh) }).first(),
    ).toBeVisible()

    // 动作直达：点「发布新版本」进发布页并打开发布框
    await page.getByRole('combobox', { name: '搜索或输入命令' }).fill('发布')
    await palette.getByRole('option', { name: /发布新版本/ }).click()
    await expect(palette).toBeHidden()
    await expect(page).toHaveURL(/\/release\?.*publish=/)
    await expect(page.getByRole('dialog', { name: /发布 v/ })).toBeVisible()
  })

  test('无结果时就地给新建', async ({ page }) => {
    await signInProject(page)
    const input = await openPalette(page)
    await input.fill('青云阁')
    const palette = page.getByTestId('zj-palette')
    await expect(palette.getByRole('group', { name: '新建' })).toBeVisible()
    await expect(
      palette.getByRole('option', { name: /新建(项目|点位)「青云阁」/ }).first(),
    ).toBeVisible()
  })

  test('越权与平台专属项不出现', async ({ page }) => {
    await signInProject(page)
    const preview = await page.request.post('/v1/auth/preview', {
      data: { roleKey: 'project.admin' },
    })
    test.skip(!preview.ok(), '当前数据里没有可预览的项目管理员角色')
    await page.goto('/')
    await expect(page.getByTestId('zj-shell')).toBeVisible()

    const input = await openPalette(page)
    const palette = page.getByTestId('zj-palette')
    await input.fill('开通客户')
    await expect(palette.getByRole('option', { name: /^开通客户/ })).toHaveCount(0)
    await input.fill('成员')
    await expect(palette.getByRole('option', { name: /^(成员|邀请成员|角色与权限)$/ })).toHaveCount(
      0,
    )
    await input.fill('平台')
    await expect(palette.getByRole('option', { name: /平台总览|客户与项目/ })).toHaveCount(0)
  })

  test('手机档全屏抽屉，关闭按钮可用', async ({ page }) => {
    await signInProject(page, { width: 390, height: 844 })
    await page.getByRole('button', { name: '搜索与命令' }).click()
    const palette = page.getByTestId('zj-palette')
    await expect(palette).toBeVisible()
    await expect(palette).toHaveAttribute('data-variant', 'sheet')
    const box = await palette.boundingBox()
    expect(box?.width).toBe(390)
    expect(box?.height).toBeGreaterThanOrEqual(800)
    await page.getByRole('button', { name: '关闭搜索' }).click()
    await expect(palette).toBeHidden()
  })
})
