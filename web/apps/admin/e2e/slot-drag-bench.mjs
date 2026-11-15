/**
 * 200 台设备位同时拖动的帧率基准（B3-2）。
 *
 * 直接跑 node（在 web/apps/admin 下）：
 *   ZJ_API_URL=http://127.0.0.1:3200 node e2e/slot-drag-bench.mjs
 *
 * 依赖正在运行的 API 与后台（PW_URL，默认 http://127.0.0.1:4180）以及 PICKER-TEST 项目；
 * 会把「压力屏01…200」摆成 20×10 网格后框选全部，在页面内按 rAF 计数并派发拖动事件，
 * 分别记录 CPU 4× 与不降速的帧率，最后把位置还原。
 */
import { chromium } from '@playwright/test'

const BASE = process.env.PW_URL ?? 'http://127.0.0.1:4180'
const identifier = process.env.DEV_ADMIN_IDENTIFIER
const password = process.env.DEV_ADMIN_PASSWORD
if (!identifier || !password) {
  console.error('缺 DEV_ADMIN_IDENTIFIER / DEV_ADMIN_PASSWORD')
  process.exit(1)
}

const browser = await chromium.launch({
  executablePath: process.env.PW_CHROMIUM_PATH || undefined,
})
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
const page = await context.newPage()
const api = async (path, init) => {
  const res = await page.request.fetch(`${BASE}${path}`, init)
  if (!res.ok()) throw new Error(`${path} → HTTP ${res.status()}`)
  return res.json()
}

await page.request.post(`${BASE}/v1/auth/login`, { data: { identifier, password } })
const projects = await api('/v1/projects?limit=100')
const project = projects.items.find((p) => p.code === 'PICKER-TEST')
if (!project) throw new Error('没有 PICKER-TEST 项目')
const spaces = await api(`/v1/spaces?projectId=${project.id}`)
const space = spaces.items.find((s) => s.name.zh === '选位大底图')
if (!space) throw new Error('没有「选位大底图」空间')

const all = []
let cursor = null
while (true) {
  const q = `projectId=${project.id}&limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`
  const pageData = await api(`/v1/device-slots?${q}`)
  all.push(...pageData.items)
  cursor = pageData.nextCursor
  if (!cursor) break
}
const stress = all.filter((s) => s.name.startsWith('压力屏') && s.position)
if (stress.length < 200) throw new Error(`压力屏只有 ${stress.length} 台，先跑一次 @perf 用例造数`)
const xs = stress.map((s) => s.position.pixel.x)
const ys = stress.map((s) => s.position.pixel.y)
const cx = (Math.min(...xs) + Math.max(...xs)) / 2
const cy = (Math.min(...ys) + Math.max(...ys)) / 2

await page.goto(`${BASE}/space?p=${project.id}&space=${space.id}`)
await page.waitForFunction(() => (window.__zjEditorMap?.featureCount('slots') ?? 0) >= 205, null, {
  timeout: 60_000,
})
await page.evaluate(([x, y]) => window.__zjEditorMap.zoomTo(14.2, x, y), [cx, cy])
await page.waitForTimeout(500)
await page.getByRole('button', { name: /移动设备/ }).click()
const box = await page.getByTestId('space-map').boundingBox()
const project_ = async (x, y) => {
  const p = await page.evaluate(([x, y]) => window.__zjEditorMap.project(x, y), [x, y])
  return { x: box.x + p.x, y: box.y + p.y }
}
const p1 = await project_(Math.min(...xs) - 300, Math.min(...ys) - 300)
const p2 = await project_(Math.max(...xs) + 300, Math.max(...ys) + 300)
await page.keyboard.down('Shift')
await page.mouse.move(p1.x, p1.y)
await page.mouse.down()
await page.mouse.move(p2.x, p2.y, { steps: 8 })
await page.mouse.up()
await page.keyboard.up('Shift')
console.log('selected:', await page.getByTestId('move-selected-count').textContent())

const client = await context.newCDPSession(page)
const grab = await project_(stress[0].position.pixel.x, stress[0].position.pixel.y)
const measure = async (rate) => {
  await client.send('Emulation.setCPUThrottlingRate', { rate })
  await page.mouse.move(grab.x, grab.y)
  await page.waitForTimeout(150)
  await page.mouse.down()
  await page.evaluate(() => {
    window.__fps = { frames: 0, stop: false }
    const tick = () => {
      if (window.__fps.stop) return
      window.__fps.frames++
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })
  const started = performance.now()
  for (let i = 1; i <= 40; i++) {
    await page.mouse.move(grab.x + i * 4, grab.y + i * 2)
    await page.waitForTimeout(15)
  }
  const elapsed = (performance.now() - started) / 1000
  await page.mouse.up()
  const frames = await page.evaluate(() => {
    window.__fps.stop = true
    return window.__fps.frames
  })
  await page.waitForTimeout(1200)
  console.log(
    `CPU ${rate}×：${frames} 帧 / ${elapsed.toFixed(2)}s ≈ ${(frames / elapsed).toFixed(1)} fps`,
  )
  await page.keyboard.press('Control+z')
  await page.waitForTimeout(1500)
  return frames / elapsed
}

const throttled = await measure(4)
const normal = await measure(1)
await client.send('Emulation.setCPUThrottlingRate', { rate: 1 })
console.log(`200 台拖动：4× ${throttled.toFixed(1)} fps，不降速 ${normal.toFixed(1)} fps`)
await browser.close()
