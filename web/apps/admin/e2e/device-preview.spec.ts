import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, type Page, test } from '@playwright/test'

/**
 * 终端预览冒烟（@device-preview）：经接口准备 3 个点位、1 个设备位（竖屏 1080×1920、43 寸）与连通的路网 →
 * 打开这台设备的预览（草稿）→ 等底图 → 点分类 → 开点位详情 → 到这去（有步骤与耗时）→ 切英文 → 切横屏 →
 * 别的地方改了点位名，预览不重载就刷新。设了 SCREENS_DIR 时竖屏、横屏各截一张。
 * 底图：项目空间还没切片时上传 ZJ_BASEMAP_FILE（本地用韶山底图），没设时用 fixtures/space-basemap.png。
 * 点位名与介绍是「测试文本：……」中性占位，可重复执行（按名字找，已有就复用）。
 */
const identifier = process.env.DEV_ADMIN_IDENTIFIER
const password = process.env.DEV_ADMIN_PASSWORD
const SCREENS = process.env.SCREENS_DIR
const SLOT = 'E2E 预览机'
const POIS = [
  { name: '测试文本：预览入口', icon: 'ic_poi_entrance', fx: 0.42, fy: 0.62 },
  { name: '测试文本：预览展馆', icon: 'ic_poi_exhibition', fx: 0.56, fy: 0.48 },
  { name: '测试文本：预览洗手间', icon: 'ic_poi_toilet', fx: 0.36, fy: 0.44 },
] as const

type Space = {
  id: string
  version: number
  basemap: { width: number; height: number } | null
  tiles: unknown
}
type Poi = { id: string; version: number; name: { zh?: string }; pixel: { x: number; y: number } }

function client(page: Page) {
  return async <T>(method: 'GET' | 'POST' | 'PUT' | 'PATCH', path: string, data?: unknown) => {
    const r = await page.request.fetch(path, {
      method,
      data,
      headers: { 'idempotency-key': crypto.randomUUID() },
    })
    expect(r.ok(), `${method} ${path} → ${r.status()} ${await r.text()}`).toBe(true)
    return (await r.json()) as T
  }
}

/** 路网节点与路段 ID 要 UUIDv7（编辑器本地生成的格式） */
let seq = 0
function uuidv7(): string {
  const ts = (Date.now() + seq++).toString(16).padStart(12, '0')
  const r = crypto.getRandomValues(new Uint8Array(10))
  const hex = [...r].map((b) => b.toString(16).padStart(2, '0')).join('')
  const variant = ((Number.parseInt(hex.slice(3, 4), 16) & 0x3) | 0x8).toString(16)
  return `${ts.slice(0, 8)}-${ts.slice(8, 12)}-7${hex.slice(0, 3)}-${variant}${hex.slice(4, 7)}-${hex.slice(7, 19)}`
}

async function shot(page: Page, name: string) {
  if (!SCREENS) return
  await page.evaluate(async () => {
    await document.fonts.ready
  })
  await page.screenshot({ path: join(SCREENS, name), fullPage: false })
}

test.describe('终端预览 @device-preview', () => {
  test.skip(!identifier || !password, '未配置 DEV_ADMIN_IDENTIFIER / DEV_ADMIN_PASSWORD')
  test.describe.configure({ mode: 'serial' })

  test('打开设备预览 → 分类 → 详情 → 到这去 → 切语言 → 横屏 → 草稿改动自动刷新', async ({
    page,
  }) => {
    test.setTimeout(240_000)
    await page.setViewportSize({ width: 1600, height: 1000 })
    await page.addInitScript(() => {
      localStorage.setItem('zj.theme', 'light')
      localStorage.setItem('zj.motion', 'reduce')
    })
    const call = client(page)
    const login = await page.request.post('/v1/auth/login', { data: { identifier, password } })
    expect(login.ok(), `登录失败：${login.status()}`).toBe(true)
    const project = (await call<{ items: { id: string }[] }>('GET', '/v1/projects?limit=1'))
      .items[0]
    test.skip(!project, '库里没有项目：先导入数据集')
    if (!project) return

    // 底图：没切片就上传一张，等切片完成
    let space = (await call<{ items: Space[] }>('GET', `/v1/spaces?projectId=${project.id}`))
      .items[0]
    if (!space) throw new Error('项目没有空间')
    if (!space.tiles) {
      const file =
        process.env.ZJ_BASEMAP_FILE ?? join(import.meta.dirname, 'fixtures', 'space-basemap.png')
      const upload = await page.request.post(`/v1/spaces/${space.id}/basemaps`, {
        headers: { 'idempotency-key': crypto.randomUUID() },
        multipart: {
          file: {
            name: file.split('/').pop() as string,
            mimeType: file.endsWith('.png') ? 'image/png' : 'image/jpeg',
            buffer: readFileSync(file),
          },
        },
      })
      expect(upload.ok(), `上传底图 ${upload.status()} ${await upload.text()}`).toBe(true)
      await expect
        .poll(
          async () => {
            space = (await call<{ items: Space[] }>('GET', `/v1/spaces?projectId=${project.id}`))
              .items[0]
            return Boolean(space?.tiles)
          },
          { timeout: 120_000, message: '底图一直没切片完成' },
        )
        .toBe(true)
    }
    if (!space?.basemap) throw new Error('空间没有底图')
    const W = space.basemap.width
    const H = space.basemap.height

    // 点位
    const existing = (
      await call<{ items: Poi[] }>('GET', `/v1/pois?projectId=${project.id}&limit=100`)
    ).items
    const pois: Poi[] = []
    for (const p of POIS) {
      const found = existing.find((x) => x.name.zh === p.name || x.name.zh?.startsWith(p.name))
      pois.push(
        found ??
          (await call<Poi>('POST', '/v1/pois', {
            spaceId: space.id,
            name: { zh: p.name, en: `Test text: ${p.icon.slice(7)}` },
            pixel: { x: Math.round(W * p.fx), y: Math.round(H * p.fy) },
            iconKey: p.icon,
            intro: { zh: '测试文本：这是一段中性占位介绍，用来查看详情排版。' },
          })),
      )
    }
    const [gate, hall, toilet] = pois as [Poi, Poi, Poi]

    // 设备位：竖屏 43 寸，放在入口旁边
    const slots = (
      await call<{ items: { id: string; name: string }[] }>(
        'GET',
        `/v1/device-slots?projectId=${project.id}&limit=100`,
      )
    ).items
    let slotId = slots.find((s) => s.name === SLOT)?.id
    const here = { x: Math.round(W * 0.46), y: Math.round(H * 0.66) }
    if (!slotId) {
      const made = await call<{ slot: { id: string } }>('POST', '/v1/device-slots', {
        projectId: project.id,
        name: SLOT,
        spaceId: space.id,
        position: { pixel: here, floor: 0 },
        heading: 0,
        orientation: 'portrait',
        screen: { widthPx: 1080, heightPx: 1920, densityDpi: 160, diagonalInches: 43 },
      })
      slotId = made.slot.id
    }

    // 路网：设备位 → 路口 → 三个点位（整张替换，可重复执行）
    const net = await call<{ version: number }>('GET', `/v1/spaces/${space.id}/route-network`)
    const id = uuidv7
    const n = {
      slot: id(),
      cross: id(),
      gate: id(),
      hall: id(),
      toilet: id(),
    }
    const node = (nid: string, x: number, y: number, extra: object = {}) => ({
      id: nid,
      x,
      y,
      poiId: null,
      slotId: null,
      ...extra,
    })
    const cross = { x: Math.round(W * 0.45), y: Math.round(H * 0.55) }
    const edge = (from: string, to: string) => ({
      id: id(),
      from,
      to,
      kind: 'walkway',
      accessible: true,
      oneway: false,
      openHours: null,
    })
    await call('PUT', `/v1/spaces/${space.id}/route-network`, {
      expectedVersion: net.version,
      nodes: [
        node(n.slot, here.x, here.y, { slotId }),
        node(n.cross, cross.x, cross.y),
        node(n.gate, gate.pixel.x, gate.pixel.y, { poiId: gate.id }),
        node(n.hall, hall.pixel.x, hall.pixel.y, { poiId: hall.id }),
        node(n.toilet, toilet.pixel.x, toilet.pixel.y, { poiId: toilet.id }),
      ],
      edges: [
        edge(n.slot, n.gate),
        edge(n.slot, n.cross),
        edge(n.cross, n.hall),
        edge(n.cross, n.toilet),
      ],
      settings: { metersPerPixel: 0.5 },
    })

    // 1. 打开预览（草稿，竖屏）
    await page.goto(`/devices/preview?p=${project.id}&slot=${slotId}&source=draft`)
    await expect(page.getByRole('heading', { level: 1, name: '终端预览' })).toBeVisible()
    const screen = page.getByTestId('term-screen')
    await expect(screen).toBeVisible({ timeout: 60_000 })
    await expect(screen).toHaveAttribute('data-term-orient', 'portrait')
    await page.waitForFunction(
      () =>
        (window as unknown as { __zjPreviewMap?: { loaded(): boolean } }).__zjPreviewMap?.loaded(),
      null,
      { timeout: 30_000 },
    )
    await expect(page.getByTestId('debug-version')).toHaveText('草稿')
    await expect(screen.getByTestId('term-here')).toBeVisible()
    await expect(screen.getByTestId('term-nearby-item').first()).toBeVisible()
    await shot(page, 'r3-device-preview-portrait.png')

    // 2. 点分类：只剩这一类的点位；再点取消
    const cat = screen.locator('[data-testid^="term-cat-"]:not([disabled])').first()
    await cat.click()
    await expect(cat).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByTestId('debug-hit')).toContainText('分类')
    await cat.click()
    await expect(cat).toHaveAttribute('aria-pressed', 'false')

    // 3. 点位详情：从附近列表点开
    await screen.getByTestId('term-nearby-item').filter({ hasText: '预览展馆' }).click()
    const detail = screen.getByTestId('term-detail')
    await expect(detail).toBeVisible()
    await expect(detail.getByRole('heading', { name: '测试文本：预览展馆' })).toBeVisible()
    await expect(detail.getByText('测试文本：这是一段中性占位介绍')).toBeVisible()
    await expect(page.getByTestId('debug-hit')).toContainText('预览展馆')

    // 4. 到这去：步骤、分钟、调试面板显示计算耗时
    await detail.getByTestId('term-go').click()
    const nav = screen.getByTestId('term-nav')
    await expect(nav).toBeVisible()
    await expect(nav.getByText('前往 测试文本：预览展馆')).toBeVisible()
    await expect(nav.getByTestId('term-minutes')).toBeVisible()
    await expect(nav.getByText('到达 测试文本：预览展馆')).toBeVisible()
    await expect(page.getByTestId('debug-route-ms')).toContainText('毫秒')
    await nav.getByRole('button', { name: '结束导航' }).click()
    await expect(detail).toBeVisible()
    await detail.getByRole('button', { name: '返回' }).click()

    // 5. 切语言（终端顶栏）
    await screen.getByTestId('term-lang-en').click()
    await expect(screen.getByText('Nearby')).toBeVisible()
    await screen.getByTestId('term-lang-zh-Hans').click()
    await expect(screen.getByText('附近', { exact: true })).toBeVisible()

    // 6. 搜索：首字母 / 拼音
    await screen.getByTestId('term-search-entry').click()
    await expect(screen.getByTestId('term-search')).toBeVisible()
    await page.keyboard.type('ylzg')
    await expect(screen.getByTestId('term-search-hit').first()).toContainText('预览展馆')
    await screen.getByRole('button', { name: '完成' }).click()

    // 7. 横屏
    await page.getByTestId('preview-orient').getByRole('radio', { name: '横屏' }).click()
    await expect(screen).toHaveAttribute('data-term-orient', 'landscape')
    await page.waitForFunction(
      () =>
        (window as unknown as { __zjPreviewMap?: { loaded(): boolean } }).__zjPreviewMap?.loaded(),
      null,
      { timeout: 30_000 },
    )
    await shot(page, 'r3-device-preview-landscape.png')

    // 8. 草稿改动：别处改点位名，预览 2 秒左右原地刷新（不整页重载）
    await page.evaluate(() => {
      ;(window as unknown as { __zjNoReload?: boolean }).__zjNoReload = true
    })
    const fresh = await call<Poi>('GET', `/v1/pois/${toilet.id}`)
    const renamed = `测试文本：预览洗手间 ${Date.now().toString(36).slice(-4)}`
    await call('PATCH', `/v1/pois/${toilet.id}`, {
      expectedVersion: fresh.version,
      name: { zh: renamed },
    })
    await expect(screen.getByText(renamed)).toBeVisible({ timeout: 8_000 })
    expect(
      await page.evaluate(() => (window as unknown as { __zjNoReload?: boolean }).__zjNoReload),
    ).toBe(true)
    await expect(page.getByTestId('debug-refresh')).not.toHaveText('还没有改动')

    // 9. 模拟无人待机：屏保，第一下只唤醒
    await page.getByRole('button', { name: '模拟无人待机' }).click()
    await expect(screen).toHaveAttribute('data-mode', 'attract')
    await screen.click({ position: { x: 40, y: 40 } })
    await expect(screen).toHaveAttribute('data-mode', 'home')
    await expect(page.getByTestId('debug-hit')).toContainText('只唤醒')
  })
})
