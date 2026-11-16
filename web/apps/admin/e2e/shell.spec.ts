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
    // 侧栏：最上面「全部项目」，接着「概览」（不再叫工作台）
    const nav = page.getByRole('navigation', { name: '主导航' })
    await expect(nav.getByRole('link', { name: '全部项目' })).toBeVisible()
    await expect(nav.getByRole('link', { name: '概览' })).toBeVisible()
    await expect(nav.getByRole('link', { name: '工作台' })).toHaveCount(0)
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
        await page.getByRole('button', { name: '更多' }).click()
        await page.getByRole('dialog', { name: '更多' }).getByRole('link', { name: '成员' }).click()
      } else {
        const nav = page.getByRole('navigation', { name: '主导航' })
        await nav.getByRole('link', { name: '设备' }).click()
        await expect(page).toHaveURL(/\/devices/)
        await nav.getByRole('link', { name: '设置' }).click()
      }
      await expect(page).toHaveURL(/\/settings\/members/)
      await expect(page.getByRole('heading', { level: 1, name: '成员' })).toBeVisible()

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

      // 切换项目：有项目就切过去，没有就显示空状态
      await page.getByTestId('zj-project-switcher').click()
      const menu = page.getByRole('menu')
      await expect(menu).toBeVisible()
      const items = menu.getByRole('menuitem')
      const empty = menu.getByText('这个单位还没有项目')
      // 两种情况都至少有一个菜单项（没有项目时是「去项目页」）
      await expect(items.first()).toBeVisible()
      if ((await empty.count()) > 0) {
        await expect(items.filter({ hasText: '去项目页' })).toBeVisible()
        await page.keyboard.press('Escape')
        return
      }
      const target = items.filter({ hasNotText: '去项目页' }).first()
      const name = (await target.textContent())?.trim() ?? ''
      await target.click()
      await expect(menu).toBeHidden()
      await expect(page.getByTestId('zj-project-switcher')).toContainText(name)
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
