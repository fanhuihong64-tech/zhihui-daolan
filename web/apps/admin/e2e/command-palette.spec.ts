import { expect, type Page, test } from '@playwright/test'

/**
 * 万能搜索框（@palette）：对象名直达、动作直达、最近访问、无结果新建、手机全屏、越权项不出现。
 * 需要真实 API 与数据库（同 @shell）；账号来自 DEV_ADMIN_IDENTIFIER / DEV_ADMIN_PASSWORD。
 */
const identifier = process.env.DEV_ADMIN_IDENTIFIER
const password = process.env.DEV_ADMIN_PASSWORD

async function signInProject(
  page: Page,
  viewport = { width: 1440, height: 900 },
  { basemap = false }: { basemap?: boolean } = {},
) {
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
  let project = projects.items[0]
  if (basemap) {
    // 落点要真的点到底图上：挑一个有底图的项目，别拿还没传底图的空项目
    for (const candidate of projects.items) {
      const spaces = await (
        await page.request.get(`/v1/spaces?projectId=${candidate.id}&limit=10`)
      ).json()
      if (spaces.items?.some((s: { basemap?: unknown }) => s.basemap)) {
        project = candidate
        break
      }
    }
    const spaces = await (
      await page.request.get(`/v1/spaces?projectId=${project.id}&limit=10`)
    ).json()
    test.skip(
      !spaces.items?.some((s: { basemap?: unknown }) => s.basemap),
      '这个单位还没有带底图的项目',
    )
  }
  const entered = await page.request.post('/v1/auth/enter-project', {
    data: { projectId: project.id },
  })
  expect(entered.ok(), `进入项目失败：${entered.status()}`).toBe(true)
  await page.goto('/')
  await expect(page.getByTestId('zj-shell')).toBeVisible()
  return { projectId: project.id as string }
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

  test('无结果时新建点位：进落点模式并预填名称', async ({ page }) => {
    await signInProject(page, { width: 1440, height: 900 }, { basemap: true })
    const input = await openPalette(page)
    await input.fill('青云阁')
    const palette = page.getByTestId('zj-palette')
    await expect(palette.getByRole('group', { name: '新建' })).toBeVisible()
    const row = palette.getByRole('option', { name: '新建点位「青云阁」' })
    await expect(row).toBeVisible()
    await row.click()

    // 数字 create 才会序列化成 create=1；字符串会被加上引号，空间页认不出来
    await expect(page).toHaveURL(/\/space\?/)
    const params = new URL(page.url()).searchParams
    expect(params.get('create')).toBe('1')
    expect(params.get('name')).toBe('青云阁')

    // 点一下底图，新建面板的名称已经预填
    const map = page.getByTestId('space-map')
    await expect(map).toBeVisible()
    await expect(page.getByRole('button', { name: '落点：点一下底图放下点位' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await page.waitForFunction(
      () =>
        (
          window as unknown as { __zjEditorMap?: { loaded: () => boolean } }
        ).__zjEditorMap?.loaded(),
      null,
      { timeout: 20_000 },
    )
    const box = await map.boundingBox()
    if (!box) throw new Error('地图没有尺寸')
    const form = page.getByRole('form', { name: '新点位' })
    // 底图上可能有已有的点位/设备位，点到它们只会选中；换几个空白角落到图上
    for (const [px, py] of [
      [700, 780],
      [60, 60],
      [1540, 840],
      [800, 450],
    ] as const) {
      const pos = await page.evaluate(
        ([x, y]) =>
          (
            window as unknown as {
              __zjEditorMap?: { project: (x: number, y: number) => { x: number; y: number } }
            }
          ).__zjEditorMap?.project(x, y),
        [px, py] as const,
      )
      if (!pos) continue
      await page.mouse.click(box.x + pos.x, box.y + pos.y)
      if (await form.isVisible()) break
    }
    await expect(form).toBeVisible()
    await expect(form.getByLabel('名称')).toHaveValue('青云阁')
  })

  test('无结果时新建项目：落到向导第一步并预填名称', async ({ page }) => {
    await signInProject(page)
    // 新建项目是系统层动作：先用切换块里的「返回系统」回到系统层
    await page.getByTestId('zj-return-system').click()
    await expect(page).toHaveURL(/\/projects/)

    const bad: string[] = []
    page.on('response', (r) => {
      if (r.status() >= 400 && r.url().includes('/v1/')) bad.push(`${r.status()} ${r.url()}`)
    })

    const input = await openPalette(page)
    await input.fill('青云阁')
    const palette = page.getByTestId('zj-palette')
    const row = palette.getByRole('option', { name: '新建项目「青云阁」' })
    await expect(row).toBeVisible()
    await row.click()

    await expect(page).toHaveURL(/\/projects\/new/)
    // ?project= 是草稿项目 id；名字只能走 ?name=
    expect(page.url()).not.toContain('project=')
    await expect(page.getByRole('heading', { name: '给这个项目起个名字' })).toBeVisible()
    await expect(page.getByLabel('项目名称')).toHaveValue('青云阁')
    // 本机 dev 库缺几张历史媒体缩略图（/v1/assets/*/thumb），与本流程无关；其余 4xx 一律不许有
    expect(bad.filter((u) => !/\/v1\/assets\/[^/]+\/thumb/.test(u))).toEqual([])
    expect(bad.filter((u) => u.includes('/v1/projects/'))).toEqual([])
  })

  test('设备位在「设备」组，回车打开那一行详情', async ({ page }) => {
    const { projectId } = await signInProject(page)
    const slots = await (
      await page.request.get(`/v1/device-slots?projectId=${projectId}&limit=100`)
    ).json()
    const slot = slots.items.find((s: { name: string }) => s.name)
    test.skip(!slot, '这个项目没有设备位')

    const input = await openPalette(page)
    await input.fill(slot.name)
    const palette = page.getByTestId('zj-palette')
    const row = palette
      .getByRole('group', { name: '设备' })
      .getByRole('option', { name: new RegExp(slot.name) })
      .first()
    await expect(row).toBeVisible()
    await row.click()

    await expect(page).toHaveURL(new RegExp(`/devices\\?.*device=${slot.id}`))
    const detail = page.getByRole('complementary', { name: '设备详情' })
    await expect(detail.getByRole('heading', { level: 2, name: slot.name })).toBeVisible()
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
    // 空输入「常用」里也不能出现系统层入口（侧栏本来就没有）
    await expect(palette.getByRole('option', { name: '全部项目' })).toHaveCount(0)
    await expect(palette.getByRole('option', { name: '新建项目' })).toHaveCount(0)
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
