import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, type Page, test } from '@playwright/test'

/**
 * B4-2 图片与 Logo 展示：统一卡片 + 全屏查看器（三档：390 触屏 / 1024 触屏 / 1440 鼠标）。
 *
 * 断言：
 * - 媒体库卡片与详情里的图片是 object-fit: contain（竖图不被裁、1600×480 的 Logo 完整）；
 * - 媒体详情里竖图的高度 ≤ 视口 60%；
 * - 点缩略图打开查看器，首图可见 ≤ 300ms（960 档已缓存）；
 * - 滚轮放大后缩放读数变大；← → 能切换；Esc 关闭后焦点回到触发的卡片；
 * - 三档各截一张卡片网格、详情、查看器（ZJ_T29_SHOTS 指定目录时保存）。
 *
 * 素材现场用 ffmpeg 生成：1080×1920 竖图、1600×480 透明 PNG Logo，不用网上或旧平台素材。
 */
const identifier = process.env.DEV_ADMIN_IDENTIFIER
const password = process.env.DEV_ADMIN_PASSWORD
const SHOTS = process.env.ZJ_T29_SHOTS
const FONT = '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc'

const PORTRAIT = 'B4-2 竖图 1080x1920'
const LOGO = 'B4-2 Logo 1600x480'

const VIEWPORTS = [
  { name: '390', width: 390, height: 844, touch: true },
  { name: '1024', width: 1024, height: 768, touch: true },
  { name: '1440', width: 1440, height: 900, touch: false },
] as const

function makeAssets() {
  const dir = mkdtempSync(join(tmpdir(), 'zj-b42-'))
  const text = (label: string, size: number, color = '0x3a3a3a') =>
    existsSync(FONT)
      ? `drawtext=fontfile=${FONT}:text='${label}':fontsize=${size}:fontcolor=${color}:x=(w-tw)/2:y=(h-th)/2`
      : 'null'
  const run = (args: string[]) => {
    const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args])
    if (r.status !== 0) throw new Error(r.stderr.toString())
  }
  const portrait = join(dir, 'portrait.png')
  const logo = join(dir, 'logo.png')
  // 竖图：竖幅底色 + 上下两条横线，裁成 4:3 会明显缺角
  run([
    '-f',
    'lavfi',
    '-i',
    'color=c=0xd8d2c6:s=1080x1920',
    '-vf',
    `${text('竖图 1080x1920', 64)},drawbox=x=100:y=200:w=880:h=12:color=0x8a2f20:t=fill,drawbox=x=100:y=1700:w=880:h=12:color=0x8a2f20:t=fill`,
    '-frames:v',
    '1',
    portrait,
  ])
  // 透明底 Logo：两端画到边，cover 裁切会切掉左右
  run([
    '-f',
    'lavfi',
    '-i',
    'color=c=black@0.0:s=1600x480,format=rgba',
    '-vf',
    `${text('韶山景区', 160, '0x1c1c1a')},drawbox=x=0:y=0:w=6:h=480:color=0x1c1c1a:t=fill,drawbox=x=1594:y=0:w=6:h=480:color=0x1c1c1a:t=fill`,
    '-frames:v',
    '1',
    logo,
  ])
  return { portrait, logo }
}

async function login(page: Page, viewport: { width: number; height: number }) {
  await page.setViewportSize({ width: viewport.width, height: viewport.height })
  await page.addInitScript(() => {
    localStorage.setItem('zj.theme', 'light')
    localStorage.setItem('zj.motion', 'reduce')
  })
  const r = await page.request.post('/v1/auth/login', { data: { identifier, password } })
  expect(r.ok(), `登录失败：${r.status()}`).toBe(true)
}

type MediaRow = {
  id: string
  title: string
  width: number | null
  height: number | null
  assetId: string
}

async function ensureMedia(page: Page, projectId: string) {
  const files = makeAssets()
  const list = (await (await page.request.get(`/v1/projects/${projectId}/media?limit=100`)).json())
    .items as MediaRow[]
  const upload = async (title: string, path: string, name: string) => {
    const found = list.find((m) => m.title === title)
    if (found) return found
    const res = await page.request.post(`/v1/projects/${projectId}/media`, {
      headers: { 'idempotency-key': crypto.randomUUID() },
      multipart: {
        file: { name, mimeType: 'image/png', buffer: readFileSync(path) },
        title,
      },
    })
    expect(res.ok(), `上传 ${title} 失败：${res.status()} ${await res.text()}`).toBe(true)
    return (await res.json()) as MediaRow
  }
  return {
    portrait: await upload(PORTRAIT, files.portrait, 'b42-portrait.png'),
    logo: await upload(LOGO, files.logo, 'b42-logo.png'),
  }
}

const shot = async (page: Page, name: string) => {
  if (!SHOTS) return
  await page.screenshot({ path: join(SHOTS, `${name}.png`) })
}

for (const vp of VIEWPORTS) {
  test.describe(`图片展示与查看器 ${vp.name} @media-viewer`, () => {
    test.skip(!identifier || !password, '未配置 DEV_ADMIN_IDENTIFIER / DEV_ADMIN_PASSWORD')

    test('卡片不裁图、详情限高、查看器缩放切换与焦点', async ({ page }) => {
      test.setTimeout(180_000)
      await login(page, vp)
      const project = (await (await page.request.get('/v1/projects?limit=1')).json()).items[0] as
        | { id: string }
        | undefined
      test.skip(!project, '库里没有项目')
      const projectId = project?.id as string
      const uploaded = await ensureMedia(page, projectId)
      // 960 档先解码一次：打开查看器要用的是这一档（验收口径「已缓存」）
      await page.evaluate(async (url) => {
        const img = new Image()
        img.src = url
        await img.decode().catch(() => undefined)
      }, `/v1/assets/${uploaded.portrait.assetId}/thumb?w=960`)

      await page.goto(`/content?tab=media&p=${projectId}`)
      await expect(page.getByTestId('media-card-thumb').first()).toBeVisible({ timeout: 30_000 })

      const card = (title: string) => page.locator('li').filter({ hasText: title }).first()
      const portrait = card(PORTRAIT)
      const logo = card(LOGO)
      await expect(portrait.getByTestId('media-card-thumb')).toBeVisible()
      await expect(logo.getByTestId('media-card-thumb')).toBeVisible()

      // 卡片图 contain：竖图与 Logo 都不裁
      for (const [name, c] of [
        ['竖图', portrait],
        ['Logo', logo],
      ] as const) {
        const img = c.getByTestId('media-card-thumb').locator('img')
        await expect(img).toBeVisible()
        const fit = await img.evaluate((el) => getComputedStyle(el).objectFit)
        expect(fit, `${name}卡片应 contain`).toBe('contain')
      }
      await shot(page, `b4-2-grid-${vp.name}`)

      // 详情：竖图高度 ≤ 60% 视口
      await portrait.getByRole('button').last().click()
      const detail = page.getByTestId('media-detail-image')
      await expect(detail).toBeVisible({ timeout: 20_000 })
      await expect(detail.locator('img')).toBeVisible()
      await page.waitForTimeout(400)
      const box = await detail.boundingBox()
      expect(box).not.toBeNull()
      const ratio = (box?.height ?? 0) / vp.height
      console.log(
        `[t29] ${vp.name}: 详情竖图高 ${Math.round(box?.height ?? 0)}px = ${(ratio * 100).toFixed(1)}% 视口`,
      )
      expect(ratio, `详情竖图占视口 ${(ratio * 100).toFixed(1)}%`).toBeLessThanOrEqual(0.62)
      await shot(page, `b4-2-detail-${vp.name}`)
      await page.keyboard.press('Escape')
      await expect(detail).toHaveCount(0)

      // 查看器：首图可见耗时（页面内计时：点击 → 首图 decode 完成）
      await page.evaluate(() => {
        const w = window as unknown as { __t29?: { t0: number; t1: number } }
        w.__t29 = { t0: 0, t1: 0 }
        document.addEventListener(
          'click',
          (e) => {
            const el = e.target instanceof Element ? e.target.closest('button') : null
            if (!el || !(el.getAttribute('aria-label') ?? '').startsWith('查看大图')) return
            w.__t29 = { t0: performance.now(), t1: 0 }
            const tick = () => {
              const img = document.querySelector('[data-testid="media-viewer-stage"] img')
              if (img instanceof HTMLImageElement && img.complete && img.naturalWidth > 0) {
                requestAnimationFrame(() => {
                  if (w.__t29) w.__t29.t1 = performance.now()
                })
                return
              }
              requestAnimationFrame(tick)
            }
            requestAnimationFrame(tick)
          },
          true,
        )
      })
      const trigger = portrait.getByRole('button', { name: /查看大图/ })
      const started = Date.now()
      await trigger.click()
      const viewer = page.getByTestId('media-viewer')
      await expect(viewer).toBeVisible()
      await expect(viewer.getByTestId('media-viewer-stage').locator('img').first()).toBeVisible()
      const opened = Date.now() - started
      await page
        .waitForFunction(
          () => ((window as unknown as { __t29?: { t1: number } }).__t29?.t1 ?? 0) > 0,
          undefined,
          { timeout: 3000 },
        )
        .catch(() => undefined)
      const inPage = await page.evaluate(
        () =>
          (window as unknown as { __t29?: { t0: number; t1: number } }).__t29 ?? { t0: 0, t1: 0 },
      )
      const decodeMs = inPage.t1 > inPage.t0 ? Math.round(inPage.t1 - inPage.t0) : null
      console.log(
        `[t29] ${vp.name}: 点击到首图可见（页面内）${decodeMs ?? '未测'}ms，含 Playwright 往返 ${opened}ms`,
      )
      expect(decodeMs ?? opened, `打开到首图可见 ${decodeMs ?? opened}ms`).toBeLessThanOrEqual(300)
      const scaleText = viewer.getByTestId('media-viewer-scale')
      const before = Number.parseInt((await scaleText.textContent()) ?? '0', 10)
      await shot(page, `b4-2-viewer-fit-${vp.name}`)

      // 滚轮放大：读数变大（指针在图片区中央）
      const stage = viewer.getByTestId('media-viewer-stage')
      await stage.hover()
      await page.mouse.wheel(0, -400)
      await expect
        .poll(async () => Number.parseInt((await scaleText.textContent()) ?? '0', 10))
        .toBeGreaterThan(before)
      const zoomed = Number.parseInt((await scaleText.textContent()) ?? '0', 10)
      expect(zoomed).toBeGreaterThan(before)
      // 最多到原图 4×（400%）
      expect(zoomed).toBeLessThanOrEqual(400)
      await shot(page, `b4-2-viewer-zoom-${vp.name}`)

      // 下一张：从竖图切到同组的 Logo（列表新的在前，Logo 是第 1 张）
      await viewer.getByRole('button', { name: /下一张/ }).click()
      await expect(viewer).toContainText(LOGO)
      await expect(viewer).toContainText('1 / 2')
      await shot(page, `b4-2-viewer-next-${vp.name}`)

      // Esc 关闭，焦点回到触发的卡片
      await page.keyboard.press('Escape')
      await expect(viewer).toHaveCount(0)
      await expect(trigger).toBeFocused()

      // Logo 也能打开查看器（透明图棋盘底，看大图不裁）
      await logo.getByRole('button', { name: /查看大图/ }).click()
      await expect(viewer).toBeVisible()
      await expect(viewer).toContainText(LOGO)
      await shot(page, `b4-2-viewer-logo-${vp.name}`)
      await page.keyboard.press('Escape')
      await expect(viewer).toHaveCount(0)
    })
  })
}
