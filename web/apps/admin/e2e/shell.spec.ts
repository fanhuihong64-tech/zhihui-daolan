import { expect, type Page, test } from '@playwright/test'

/**
 * 后台外壳冒烟（@shell）：登录 → 导航 → ⌘K 意图面板 → 通知抽屉 → 切换项目，三档宽度各走一遍。
 * 需要真实 API 与数据库（同 @auth）；账号来自 DEV_ADMIN_IDENTIFIER / DEV_ADMIN_PASSWORD。
 * 数据都是真实的：项目来自数据集导入，没有项目时验证空状态；通知来自领域事件（API 需 RUN_WORKERS=true）。
 */
const identifier = process.env.DEV_ADMIN_IDENTIFIER
const password = process.env.DEV_ADMIN_PASSWORD

const WIDTHS = [
  { name: '手机', width: 375, height: 812 },
  { name: '平板', width: 820, height: 1180 },
  { name: '桌面', width: 1440, height: 900 },
] as const

/**
 * 前置：登录后进第一个可进入的项目。系统层账号（平台方或单位管理员）默认落在系统首页，
 * 而本套件要验的是项目工作区的导航；项目管理员登录本来就在项目层。
 * 不改任何断言语义，只把测试环境摆到项目层。
 */
async function enterFirstProject(page: Page): Promise<boolean> {
  const session = await (await page.request.get('/v1/auth/session')).json()
  if (session.tenant.kind === 'platform') {
    const customer = session.tenants.find((t: { kind: string }) => t.kind === 'customer')
    if (!customer) return false
    const switched = await page.request.post('/v1/auth/tenant', {
      data: { tenantId: customer.id },
    })
    if (!switched.ok()) return false
  }
  const projects = await (await page.request.get('/v1/projects?limit=100')).json()
  const projectId = projects.items?.[0]?.id
  if (!projectId) return false
  const entered = await page.request.post('/v1/auth/enter-project', { data: { projectId } })
  return entered.ok()
}

async function signIn(page: Page, path = '/') {
  const r = await page.request.post('/v1/auth/login', { data: { identifier, password } })
  expect(r.ok(), `登录失败：${r.status()}`).toBe(true)
  expect(await enterFirstProject(page), '账号至少能进入一个项目').toBe(true)
  await page.goto(path)
  await expect(page.getByTestId('zj-shell')).toBeVisible()
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible()
}

async function openPalette(page: Page) {
  await page.keyboard.press('ControlOrMeta+k')
  const palette = page.getByTestId('zj-palette')
  await expect(palette).toBeVisible()
  const input = page.getByRole('combobox', { name: '搜索或输入命令' })
  await expect(input).toBeFocused()
  return input
}

test.describe('后台外壳 @shell', () => {
  test.skip(!identifier || !password, '未配置 DEV_ADMIN_IDENTIFIER / DEV_ADMIN_PASSWORD')

  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('zj.motion', 'reduce'))
  })

  test('登录页登录后进入项目概览', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/')
    await expect(page).toHaveURL(/\/login/)
    await page.getByLabel('手机号或邮箱').fill(identifier as string)
    await page.getByLabel('密码').fill(password as string)
    await page.getByRole('button', { name: '登录' }).click()
    await expect(page.getByTestId('zj-shell')).toBeVisible()
    // 登录成功后进入第一个项目，落在项目概览（系统层账号默认先到项目一览）
    expect(await enterFirstProject(page), '账号至少能进入一个项目').toBe(true)
    await page.goto('/')
    await expect(page).toHaveURL(/\/(\?.*)?$/)
    await expect(page.getByRole('heading', { level: 1, name: '概览' })).toBeVisible()
    // 2B 分层：项目层侧栏只有项目菜单；「全部项目」与设置不在侧栏，切项目/返回系统在切换块里
    const nav = page.getByRole('navigation', { name: '主导航' })
    await expect(nav.getByRole('link', { name: '概览' })).toBeVisible()
    await expect(nav.getByRole('link', { name: '全部项目' })).toHaveCount(0)
    await expect(nav.getByRole('link', { name: '设置' })).toHaveCount(0)
    await expect(nav.getByRole('link', { name: '工作台' })).toHaveCount(0)
    await expect(page.getByTestId('zj-layer-switch')).toBeVisible()
  })

  for (const vp of WIDTHS) {
    test(`${vp.name} ${vp.width}：导航、⌘K、通知、切项目`, async ({ page }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height })
      await signIn(page)

      // 没有横向溢出
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      )
      expect(overflow).toBeLessThanOrEqual(0)

      // 导航：手机走底部导航，其余走侧栏
      if (vp.width < 768) {
        const bottom = page.getByTestId('zj-bottom-nav')
        await expect(bottom).toBeVisible()
        await bottom.getByRole('link', { name: '设备' }).click()
        await expect(page).toHaveURL(/\/devices/)
        // 项目层「更多」里没有系统设置（成员/角色/审计）
        await page.getByRole('button', { name: '更多' }).click()
        const more = page.getByRole('dialog', { name: '更多' })
        await expect(more).toBeVisible()
        await expect(more.getByRole('link', { name: '成员' })).toHaveCount(0)
        await page.keyboard.press('Escape')
      } else {
        const nav = page.getByRole('navigation', { name: '主导航' })
        await nav.getByRole('link', { name: '设备' }).click()
        await expect(page).toHaveURL(/\/devices/)
        // 2B：项目层侧栏没有「全部项目」与「设置」，系统入口走切换块
        await expect(nav.getByRole('link', { name: '全部项目' })).toHaveCount(0)
        await expect(nav.getByRole('link', { name: '设置' })).toHaveCount(0)
        await expect(page.getByTestId('zj-layer-switch')).toBeVisible()
        // 返回系统也在切换块里（桌面是切换器旁的同列按钮）
        await expect(page.getByTestId('zj-return-system')).toBeVisible()
      }

      // ⌘K：一句话理解并执行
      const input = await openPalette(page)
      await input.fill('列出离线设备')
      await expect(page.getByTestId('zj-understood')).toBeVisible()
      await input.press('Enter')
      await expect(page.getByTestId('zj-palette')).toBeHidden()
      await expect(page).toHaveURL(/\/devices\?.*status=offline/)

      // 通知抽屉
      await page.getByTestId('zj-bell').click()
      const drawer = page.getByRole('dialog', { name: '通知' })
      await expect(drawer).toBeVisible()
      await expect(drawer.getByRole('tablist', { name: '通知类别' })).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(drawer).toBeHidden()

      // 切换项目：2B 里走层切换块（不是侧栏「全部项目」）；没有项目时显示空状态
      await page.getByTestId('zj-layer-switch').click()
      const switcher = page.getByRole('dialog', { name: '切换项目' })
      await expect(switcher).toBeVisible()
      if (vp.width < 768) await expect(switcher.getByTestId('zj-return-system')).toBeVisible()
      const projectButtons = switcher.locator('ul button')
      if ((await projectButtons.count()) === 0) {
        await expect(switcher.getByText('还没有可进入的项目')).toBeVisible()
        await page.keyboard.press('Escape')
        return
      }
      const target = projectButtons.nth((await projectButtons.count()) > 1 ? 1 : 0)
      const name = (await target.textContent())?.trim() ?? ''
      await target.click()
      await expect(switcher).toBeHidden()
      await expect(page.getByTestId('zj-layer-switch')).toContainText(name)
    })
  }
})

test.describe('后台外壳键盘可达 @shell @a11y', () => {
  test.skip(!identifier || !password, '未配置 DEV_ADMIN_IDENTIFIER / DEV_ADMIN_PASSWORD')

  test('⌘K 开合焦点归还；方向键选候选；通知按钮有可读名称', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await signIn(page)

    const trigger = page.getByTestId('zj-palette-trigger')
    await trigger.focus()
    await page.keyboard.press('Enter')
    const input = page.getByRole('combobox', { name: '搜索或输入命令' })
    await expect(input).toBeFocused()
    // 空输入时列出常用动作，至少两条
    await expect(page.getByTestId('zj-palette').getByRole('option').nth(1)).toBeVisible()
    const before = await input.getAttribute('aria-activedescendant')
    expect(before).toBeTruthy()
    await page.keyboard.press('ArrowDown')
    await expect(input).not.toHaveAttribute('aria-activedescendant', before as string)
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('zj-palette')).toBeHidden()
    await expect(trigger).toBeFocused()

    await expect(page.getByTestId('zj-bell')).toHaveAccessibleName(/^通知/)
    await page.getByTestId('zj-bell').focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('dialog', { name: '通知' })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('zj-bell')).toBeFocused()
  })
})
