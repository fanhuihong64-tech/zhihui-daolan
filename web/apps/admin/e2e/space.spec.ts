import { join } from 'node:path'
import { expect, type Page, test } from '@playwright/test'

/**
 * 空间编辑器冒烟（@space）：上传底图（真实切片：sharp → 512 WebP → PMTiles）→ 在底图上落 3 个点位
 * （名字只用底图上印着的字）→ 拖动一个再撤销 → 选中看属性面板 → 820 / 375 下地图有高度、点位列表齐全。
 * 需要 API（RUN_WORKERS=true，切片在 worker 里跑）、库里至少一个项目（CI 导入 e2e/fixtures/dataset）。
 * 底图像素 → 屏幕坐标靠 window.__zjEditorMap（只在非生产构建挂载，preview:design 有）。
 */
const identifier = process.env.DEV_ADMIN_IDENTIFIER
const password = process.env.DEV_ADMIN_PASSWORD
const BASEMAP = join(import.meta.dirname, 'fixtures', 'space-basemap.png')

// fixtures/space-basemap.png（1600×900）上印着的地名与方块的像素位置
const PLACES = [
  { name: 'GATE A', x: 300, y: 640, icon: '出入口' },
  { name: 'HALL B', x: 820, y: 300, icon: '展馆' },
  { name: 'VIEW C', x: 1260, y: 560, icon: '观景台' },
] as const

type EditorHook = {
  project: (x: number, y: number) => { x: number; y: number }
  loaded: () => boolean
}

async function open(page: Page, width: number, height: number) {
  await page.setViewportSize({ width, height })
  await page.addInitScript(() => {
    localStorage.setItem('zj.theme', 'light')
    localStorage.setItem('zj.motion', 'reduce')
  })
  const r = await page.request.post('/v1/auth/login', { data: { identifier, password } })
  expect(r.ok(), `登录失败：${r.status()}`).toBe(true)
  const projects = await page.request.get('/v1/projects?limit=1')
  const first = (await projects.json()).items[0]
  test.skip(!first, '库里没有项目：先导入数据集')
  await page.goto(`/space?p=${first.id}`)
  await expect(page.getByTestId('zj-shell')).toBeVisible()
  await expect(page.getByRole('heading', { level: 1, name: '空间与点位' })).toBeVisible()
}

async function mapReady(page: Page) {
  await page.waitForFunction(
    () => (window as unknown as { __zjEditorMap?: EditorHook }).__zjEditorMap?.loaded(),
    null,
    { timeout: 20_000 },
  )
}

/** 底图像素 → 页面坐标 */
function at(page: Page, x: number, y: number) {
  return page.evaluate(
    ([x, y]) => {
      const p = (window as unknown as { __zjEditorMap: EditorHook }).__zjEditorMap.project(x, y)
      const r = document.querySelector('[data-testid="space-map"]')?.getBoundingClientRect()
      if (!r) throw new Error('找不到地图')
      return { x: r.left + p.x, y: r.top + p.y }
    },
    [x, y] as const,
  )
}

/** 属性面板会把焦点放进名称输入框，快捷键在输入框里不触发：先让出焦点 */
const blur = (page: Page) =>
  page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())

async function mapHeight(page: Page) {
  const box = await page.getByTestId('space-map').boundingBox()
  return box?.height ?? 0
}

test.describe('空间编辑器 @space', () => {
  test.skip(!identifier || !password, '未配置 DEV_ADMIN_IDENTIFIER / DEV_ADMIN_PASSWORD')
  // 同一个库里串行：先在桌面上传底图、落点，再看平板和手机
  test.describe.configure({ mode: 'serial' })

  test('桌面：上传底图 → 落点 → 拖动再撤销 → 属性面板', async ({ page }) => {
    test.setTimeout(150_000)
    await open(page, 1440, 900)

    await page.getByRole('tab', { name: '底图' }).click()
    await page.getByTestId('basemap-file').setInputFiles(BASEMAP)
    await expect(page.getByTestId('tile-progress')).toBeVisible({ timeout: 15_000 })
    await expect(page.getByText('切片完成')).toBeVisible({ timeout: 90_000 })

    await page.getByRole('tab', { name: '点位' }).click()
    await mapReady(page)
    expect(await mapHeight(page)).toBeGreaterThan(300)

    for (const p of PLACES) {
      await blur(page)
      await page.keyboard.press('n')
      const s = await at(page, p.x, p.y)
      await page.mouse.click(s.x, s.y)
      const form = page.getByRole('form', { name: '新点位' })
      await expect(form).toBeVisible()
      await form.getByLabel('名称').fill(p.name)
      const radio = form.getByRole('radio', { name: p.icon, exact: true })
      await radio.evaluate((el) => (el as HTMLInputElement).click())
      await expect(radio).toBeChecked()
      await form.getByRole('button', { name: '放下点位' }).click()
      await expect(page.getByRole('form', { name: '点位属性' })).toBeVisible({ timeout: 10_000 })
    }
    await expect(page.getByRole('tab', { name: /点位\s*3/ })).toBeVisible()

    // 拖动 HALL B，再撤销
    const from = await at(page, PLACES[1].x, PLACES[1].y)
    await blur(page)
    await page.keyboard.press('Escape')
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(from.x + 60, from.y + 30, { steps: 8 })
    await page.mouse.up()
    await page.waitForTimeout(800)
    await blur(page)
    await page.keyboard.press('Escape')
    await page.keyboard.press('Control+z')
    await expect(page.getByText(/已撤销/).first()).toBeVisible({ timeout: 10_000 })

    // 撤销后在原位置能选中它，属性面板显示它的名字
    await page.waitForTimeout(600)
    const back = await at(page, PLACES[1].x, PLACES[1].y)
    await page.mouse.click(back.x, back.y)
    const props = page.getByRole('form', { name: '点位属性' })
    await expect(props).toBeVisible()
    await expect(props.getByLabel('名称')).toHaveValue('HALL B')
  })

  for (const vp of [
    { name: '平板', width: 820, height: 1180 },
    { name: '手机', width: 375, height: 812 },
  ]) {
    test(`${vp.name}：地图有高度、点位列表齐全`, async ({ page }) => {
      await open(page, vp.width, vp.height)
      await mapReady(page)
      expect(await mapHeight(page)).toBeGreaterThan(200)
      for (const p of PLACES) await expect(page.getByRole('button', { name: p.name })).toBeVisible()
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      )
      expect(overflow).toBe(0)
    })
  }
})
