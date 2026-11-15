import { join } from 'node:path'
import { expect, type Page, test } from '@playwright/test'

/**
 * 新建项目向导（@new-project）：单位管理员从项目一览「新建项目」进向导 →
 * 起名 → 传平面图（真实切片）→ 放第一个点位 → 建设备位 → 发布第一版 → 落到项目首页，
 * 首页「下一步」亮「写介绍」；中途离开再进能续上；跳过一步后首页下一步指回那一步。
 * 需要 API（RUN_WORKERS=true，切片与版本生成在 worker 里跑）与真实测试库。
 * 每个用例现建自己的项目，不依赖数据集里的数据。
 */
const identifier = process.env.DEV_ADMIN_IDENTIFIER
const password = process.env.DEV_ADMIN_PASSWORD
const BASEMAP = join(import.meta.dirname, 'fixtures', 'space-basemap.png')
/** 演示租户：测试账号可能上次落在平台总控，登录后先切回演示租户再建项目 */
const DEMO_TENANT = '019a5d00-0000-7000-8000-000000000001'

async function signIn(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.addInitScript(() => localStorage.setItem('zj.motion', 'reduce'))
  const r = await page.request.post('/v1/auth/login', { data: { identifier, password } })
  expect(r.ok(), `登录失败：${r.status()}`).toBe(true)
  const session = await (await page.request.get('/v1/auth/session')).json()
  if (session.tenant?.id !== DEMO_TENANT) {
    const switched = await page.request.post('/v1/auth/tenant', { data: { tenantId: DEMO_TENANT } })
    expect(switched.ok(), `切回演示租户失败：${switched.status()}`).toBe(true)
  }
}

async function openProjects(page: Page) {
  await page.goto('/projects')
  // 首屏冷加载 + 会话确认在慢机器上可能超过默认 5 秒
  await expect(page.getByRole('heading', { level: 1, name: '项目一览' })).toBeVisible({
    timeout: 20_000,
  })
}

/** 起名并建好项目，返回项目 ID */
async function createProject(page: Page): Promise<string> {
  await page.getByRole('link', { name: '新建项目' }).click()
  await expect(page.getByRole('heading', { level: 1, name: '新建项目' })).toBeVisible()
  await page.getByPlaceholder('项目名称').fill(`E2E 向导 ${Date.now()}`)
  await page.getByRole('button', { name: '建好这个项目' }).click()
  await page.waitForURL(/project=/)
  const id = new URL(page.url()).searchParams.get('project')
  expect(id).toBeTruthy()
  await expect(page.getByRole('heading', { name: '传一张平面图' })).toBeVisible()
  return id as string
}

/** 传平面图并等到继续到放点位那一步 */
async function uploadBasemap(page: Page) {
  await page.locator('input[type="file"]').setInputFiles(BASEMAP)
  await page.getByRole('button', { name: '用这张平面图' }).click()
  await expect(page.getByRole('heading', { name: '在平面图上点一下，放第一个点位' })).toBeVisible({
    timeout: 90_000,
  })
}

test.describe('新建项目向导 @new-project', () => {
  test.skip(!identifier || !password, '未配置 DEV_ADMIN_IDENTIFIER / DEV_ADMIN_PASSWORD')

  test('五步走完落到首页，下一步亮「写介绍」', async ({ page }) => {
    test.setTimeout(240_000)
    await signIn(page)
    await openProjects(page)
    await createProject(page)
    await uploadBasemap(page)

    // 放第一个点位：在底图上点一下，就地填名字
    await page.locator('.zj-wizard__map').click({ position: { x: 240, y: 160 } })
    await page.getByPlaceholder('点位名称').fill('游客中心')
    await page.getByRole('button', { name: '放好这个点位' }).click()

    // 设备位：默认「1 号屏」
    await expect(page.getByRole('heading', { name: '给第一块屏留个位置' })).toBeVisible()
    await page.getByRole('button', { name: '建好这个设备位' }).click()

    // 发布第一版：还没有激活的屏时说明屏激活后回发布页下发一次
    await expect(page.getByText('屏激活后回发布页把这一版下发一次')).toBeVisible()
    await page.getByRole('button', { name: '发布第一版' }).click()
    await page.waitForURL(/^[^?]*\/\?p=/, { timeout: 180_000 })

    // 首页「下一步」：只剩写介绍与生成讲解
    await expect(page.getByRole('heading', { level: 1, name: '概览' })).toBeVisible()
    const next = page.getByRole('region', { name: '下一步' })
    await expect(next).toBeVisible()
    await expect(next.getByText('还差一段介绍')).toBeVisible()
    await expect(next.getByRole('link', { name: /写介绍/ })).toBeVisible()
  })

  test('中途离开再进，从第一个没做完的步继续', async ({ page }) => {
    test.setTimeout(180_000)
    await signIn(page)
    await openProjects(page)
    const id = await createProject(page)
    await uploadBasemap(page)

    // 离开向导，再带着 project 回来：平面图已传好，直接到放点位
    await page.goto('/projects')
    await page.goto(`/projects/new?project=${id}`)
    await expect(page.getByRole('heading', { name: '在平面图上点一下，放第一个点位' })).toBeVisible(
      {
        timeout: 30_000,
      },
    )
    // 已完成的步（传平面图）在轨道上可点回去
    await expect(page.getByRole('button', { name: '传平面图：已完成' })).toBeVisible()
  })

  test('平台总控层没有新建项目入口，直开给去客户与项目', async ({ page }) => {
    test.setTimeout(120_000)
    await signIn(page)
    const session = await (await page.request.get('/v1/auth/session')).json()
    const platformTenant = session.platform?.tenantId as string | undefined
    test.skip(!platformTenant, '测试账号不是平台成员')
    const switched = await page.request.post('/v1/auth/tenant', {
      data: { tenantId: platformTenant },
    })
    expect(switched.ok(), `切到平台总控失败：${switched.status()}`).toBe(true)

    await page.goto('/projects')
    await expect(page.getByRole('heading', { level: 1, name: '项目一览' })).toBeVisible({
      timeout: 20_000,
    })
    await expect(page.getByRole('link', { name: '新建项目' })).toHaveCount(0)

    await page.goto('/projects/new')
    await expect(page.getByText('平台总控里不建项目')).toBeVisible({ timeout: 20_000 })
    await expect(page.getByRole('link', { name: '去客户与项目' })).toBeVisible()
    await expect(page.getByRole('heading', { name: '给这个项目起个名字' })).toHaveCount(0)

    // 别把「上次所在单位」留在平台，后面跑别的用例还要落演示租户
    await page.request.post('/v1/auth/tenant', { data: { tenantId: DEMO_TENANT } })
  })

  test('跳过平面图后，首页下一步指回传平面图', async ({ page }) => {
    test.setTimeout(180_000)
    await signIn(page)
    await openProjects(page)
    const id = await createProject(page)

    await page.getByRole('button', { name: '以后再说' }).click()
    await expect(
      page.getByRole('heading', { name: '在平面图上点一下，放第一个点位' }),
    ).toBeVisible()
    await page.getByRole('button', { name: '以后再说' }).click()
    await expect(page.getByRole('heading', { name: '给第一块屏留个位置' })).toBeVisible()
    await page.getByRole('button', { name: '建好这个设备位' }).click()
    await expect(page.getByRole('heading', { name: '把这一版发到屏上' })).toBeVisible()
    await page.getByRole('button', { name: '以后再说' }).click()
    await page.waitForURL((url) => url.pathname === '/' && url.searchParams.get('p') === id, {
      timeout: 30_000,
    })

    const next = page.getByRole('region', { name: '下一步' })
    await expect(next.getByText('还差一张平面图')).toBeVisible()
    await expect(next.getByRole('link', { name: /传平面图/ })).toHaveAttribute(
      'href',
      /\/projects\/new\?.*project=/,
    )
  })
})
