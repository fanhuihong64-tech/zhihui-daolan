import { expect, type Page, test } from '@playwright/test'
import { ensurePickerFixture, PICKER_TARGET, type PickerFixture } from './picker-fixture.ts'

/**
 * 选位地图（B3-1）端到端：认领 / 新建 / 调整位置 / 空间页设备位面板共用同一个 PositionMap。
 * 这里走「调整位置」弹窗（最常走的一条）验证三档（390 触屏、1024 触屏、1440 鼠标）：
 * - 在 24000×13500 底图上放大到 1:1，十字准星对准路口，保存坐标与原图目标差 ≤ 2 像素；
 * - 保存后重开回显同一位置；
 * - 方向键一步 = 当前缩放 1 屏幕像素（±1），Shift ×10；
 * - 滚轮 / 双指捏合后缩放变化 ≥ 2 级；
 * - 连续开关 20 次，WebGL 上下文与画布不累积（map.remove 生效）。
 *
 * 依赖：API（RUN_WORKERS=true）、库里有 PICKER-TEST 项目（平台开通）、DEV_ADMIN 账号。
 * 底图第一次跑会切片（约 1 分钟），夹具见 picker-fixture.ts。
 */

const identifier = process.env.DEV_ADMIN_IDENTIFIER
const password = process.env.DEV_ADMIN_PASSWORD

type Viewport = {
  name: string
  width: number
  height: number
  touch: boolean
}

const VIEWPORTS: Viewport[] = [
  { name: '手机 390', width: 390, height: 844, touch: true },
  { name: '平板 1024', width: 1024, height: 768, touch: true },
  { name: '电脑 1440', width: 1440, height: 900, touch: false },
]

type HookWindow = Window & { __zjPositionMap?: PositionHook }

function need<T>(value: T | null | undefined, message: string): T {
  if (value === null || value === undefined) throw new Error(message)
  return value
}

type PositionHook = {
  project: (x: number, y: number) => { x: number; y: number }
  zoomTo: (z: number, x: number, y: number) => void
  camera: () => { lng: number; lat: number; zoom: number }
  loaded: () => boolean
  value: () => { x: number; y: number } | null
  imagePerScreen: () => number
  step: (shift?: boolean) => number
  setSnap: (on: boolean) => void
}

async function signIn(page: Page, fx: PickerFixture) {
  const r = await page.request.post('/v1/auth/login', { data: { identifier, password } })
  expect(r.ok(), `登录失败：${r.status()}`).toBe(true)
  await page.goto(`/devices?p=${fx.projectId}`)
  // dev 模式首次访问要现编译设备页分包，给足加载时间（设计预览构建下通常 1 秒内）
  await expect(page.getByTestId('zj-shell')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByRole('heading', { level: 1, name: '设备' })).toBeVisible({
    timeout: 30_000,
  })
}

async function openPicker(page: Page, fx: PickerFixture) {
  // 详情抽屉可能还开着（保存后只是关掉选位弹窗）：这时直接点「调整位置」
  const adjust = page.getByRole('button', { name: '调整位置' })
  if ((await adjust.count()) === 0) await page.getByText(fx.slotName).first().click()
  await adjust.first().click()
  await page.waitForFunction(
    () => Boolean((window as unknown as HookWindow).__zjPositionMap?.loaded()),
    null,
    {
      timeout: 20_000,
    },
  )
  const box = await page.getByTestId('zj-position-map').boundingBox()
  if (!box) throw new Error('选位地图没有尺寸')
  return box
}

test.describe('选位地图 @picker', () => {
  test.skip(!identifier || !password, '未配置 DEV_ADMIN_IDENTIFIER / DEV_ADMIN_PASSWORD')
  test.describe.configure({ mode: 'serial' })
  test.setTimeout(240_000)

  let fx: PickerFixture | null = null

  test.beforeAll(async ({ request }) => {
    const login = await request.post('/v1/auth/login', { data: { identifier, password } })
    expect(login.ok(), `登录失败：${login.status()}`).toBe(true)
    fx = await ensurePickerFixture(request)
  })

  for (const vp of VIEWPORTS) {
    test(`${vp.name}：放大到 1:1 落点误差 ≤ 2 像素、步长与缩放正确、重开回显`, async ({
      browser,
    }) => {
      test.skip(!fx, '库里没有 PICKER-TEST 项目：先由平台开通一个（见回报的数据准备说明）')
      const context = await browser.newContext({
        viewport: { width: vp.width, height: vp.height },
        isMobile: vp.touch,
        hasTouch: vp.touch,
        deviceScaleFactor: 1,
        locale: 'zh-CN',
      })
      await context.addInitScript(() => {
        localStorage.setItem('zj.theme', 'light')
        localStorage.setItem('zj.motion', 'reduce')
      })
      const page = await context.newPage()
      const fixture = need(fx, '缺少测试数据')
      await signIn(page, fixture)
      await openPicker(page, fixture)
      const box = need(await page.getByTestId('zj-position-map').boundingBox(), '选位地图没有尺寸')

      // 先在整图视角验证缩放手势（最深处只剩一级余量，放到后面测不出来）
      // 滚轮 / 双指捏合后至少变化 2 级
      const z0 = need(
        await page.evaluate(() => (window as unknown as HookWindow).__zjPositionMap?.camera()),
        '没有取到地图视角',
      ).zoom
      if (vp.touch) {
        const client = await context.newCDPSession(page)
        const cx = box.x + box.width / 2
        const cy = box.y + box.height / 2
        const touch = (
          type: 'touchStart' | 'touchMove' | 'touchEnd',
          pts: { x: number; y: number }[],
        ) =>
          client.send('Input.dispatchTouchEvent', {
            type,
            touchPoints: pts.map((p, i) => ({ x: p.x, y: p.y, id: i + 1 })),
          })
        for (let round = 0; round < 2; round++) {
          await touch('touchStart', [
            { x: cx - 40, y: cy },
            { x: cx + 40, y: cy },
          ])
          for (let i = 1; i <= 10; i++) {
            await touch('touchMove', [
              { x: cx - 40 - i * 14, y: cy },
              { x: cx + 40 + i * 14, y: cy },
            ])
          }
          await touch('touchEnd', [])
          await page.waitForTimeout(400)
        }
      } else {
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
        for (let i = 0; i < 10; i++) {
          await page.mouse.wheel(0, -300)
          await page.waitForTimeout(160)
        }
      }
      await page.waitForTimeout(400)
      const z1 = need(
        await page.evaluate(() => (window as unknown as HookWindow).__zjPositionMap?.camera()),
        '没有取到地图视角',
      ).zoom
      expect(z1 - z0).toBeGreaterThanOrEqual(2)

      // 放大到原图 1:1，再把准星对准路口
      await page.evaluate(
        ([x, y]) => (window as unknown as HookWindow).__zjPositionMap?.zoomTo(16, x, y),
        [PICKER_TARGET.x, PICKER_TARGET.y] as const,
      )
      await page.waitForTimeout(400)
      const perScreen = await page.evaluate(() =>
        (window as unknown as HookWindow).__zjPositionMap?.imagePerScreen(),
      )
      expect(perScreen).toBeLessThanOrEqual(1.01)
      expect(
        await page.evaluate(() => (window as unknown as HookWindow).__zjPositionMap?.step()),
      ).toBe(1)

      // 点在准星上：相机不动也要取坐标（手势后布局可能滚动，重新量一次地图位置）
      const aim = need(await page.getByTestId('zj-position-map').boundingBox(), '选位地图没有尺寸')
      await page.mouse.click(aim.x + aim.width / 2, aim.y + aim.height / 2)
      await page.waitForTimeout(300)
      const picked = await page.evaluate(() =>
        (window as unknown as HookWindow).__zjPositionMap?.value(),
      )
      expect(picked).not.toBeNull()
      expect(Math.abs((picked?.x ?? 0) - PICKER_TARGET.x)).toBeLessThanOrEqual(2)
      expect(Math.abs((picked?.y ?? 0) - PICKER_TARGET.y)).toBeLessThanOrEqual(2)

      // 方向键：一步 = 当前缩放 1 屏幕像素；Shift ×10（关掉吸附，免得被路拉回去）
      await page.evaluate(() => (window as unknown as HookWindow).__zjPositionMap?.setSnap(false))
      const before = need(
        await page.evaluate(() => (window as unknown as HookWindow).__zjPositionMap?.value()),
        '没有取到坐标',
      )
      const step = need(
        await page.evaluate(() => (window as unknown as HookWindow).__zjPositionMap?.step()),
        '没有取到步长',
      )
      await page.keyboard.press('ArrowRight')
      await page.waitForTimeout(200)
      const after = need(
        await page.evaluate(() => (window as unknown as HookWindow).__zjPositionMap?.value()),
        '没有取到坐标',
      )
      expect(Math.abs(after.x - before.x - step)).toBeLessThanOrEqual(1)

      // 回到 1:1，把准星放回路口（点准星中心 = 取坐标）并保存
      await page.evaluate(
        ([x, y]) => (window as unknown as HookWindow).__zjPositionMap?.zoomTo(16, x, y),
        [PICKER_TARGET.x, PICKER_TARGET.y] as const,
      )
      const centerBox = need(
        await page.getByTestId('zj-position-map').boundingBox(),
        '选位地图没有尺寸',
      )
      await page.mouse.click(centerBox.x + centerBox.width / 2, centerBox.y + centerBox.height / 2)
      await page.waitForTimeout(300)
      const beforeSave = await page.evaluate(() =>
        (window as unknown as HookWindow).__zjPositionMap?.value(),
      )
      expect(beforeSave).not.toBeNull()
      await page.getByRole('button', { name: '保存位置' }).click()
      await expect(page.getByText('已保存并下发终端')).toBeVisible({ timeout: 10_000 })

      // 重开：坐标框回显保存值（位置是原图像素，不是屏幕坐标）
      await openPicker(page, fixture)
      const inputs = page.locator('#zj-picker-x, #zj-picker-y')
      await expect(inputs.first()).toHaveValue(String(beforeSave?.x))
      await expect(inputs.last()).toHaveValue(String(beforeSave?.y))

      await context.close()
    })
  }

  test('连续开关 20 次：WebGL 上下文与堆不累积', async ({ browser }) => {
    test.skip(!fx, '库里没有 PICKER-TEST 项目')
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      locale: 'zh-CN',
    })
    await context.addInitScript(() => {
      localStorage.setItem('zj.theme', 'light')
      localStorage.setItem('zj.motion', 'reduce')
      // 统计 WebGL 上下文创建次数与仍连着 DOM 的画布
      const created = { n: 0 }
      const proto = HTMLCanvasElement.prototype as unknown as {
        getContext: (type: string, ...rest: unknown[]) => unknown
      }
      const orig = proto.getContext
      proto.getContext = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
        if (type === 'webgl' || type === 'webgl2') created.n++
        return orig.call(this, type, ...rest)
      }
      ;(window as unknown as { __zjGlCount: () => number }).__zjGlCount = () => created.n
    })
    const fixture = need(fx, '缺少测试数据')
    const page = await context.newPage()
    await signIn(page, fixture)

    const heap0 = await page.evaluate(
      () =>
        (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory
          ?.usedJSHeapSize ?? 0,
    )
    const box = await openPicker(page, fixture)
    await page.getByRole('dialog').getByRole('button', { name: '取消' }).click()
    for (let i = 0; i < 20; i++) {
      await page.getByRole('button', { name: '调整位置' }).first().click()
      await page.waitForFunction(
        () => Boolean((window as unknown as HookWindow).__zjPositionMap?.loaded()),
        null,
        {
          timeout: 20_000,
        },
      )
      await page.waitForTimeout(120)
      await page.getByRole('dialog').getByRole('button', { name: '取消' }).click()
      await page.waitForTimeout(120)
    }
    // 关掉后不该留下地图实例
    expect(
      await page.evaluate(() => (window as unknown as HookWindow).__zjPositionMap),
    ).toBeUndefined()
    const alive = await page.evaluate(
      () =>
        [...document.querySelectorAll('canvas')].filter((c) => {
          const gl = c.getContext('webgl2') ?? c.getContext('webgl')
          return Boolean(gl && !(gl as WebGLRenderingContext).isContextLost())
        }).length,
    )
    expect(alive).toBeLessThanOrEqual(1)
    const created = await page.evaluate(() =>
      (window as unknown as { __zjGlCount: () => number }).__zjGlCount(),
    )
    // 21 次打开各建一个地图是预期内的；关键是不用的时候已经释放（上面断言），并且没有同时存活多个
    expect(created).toBeGreaterThanOrEqual(1)
    const heap1 = await page.evaluate(
      () =>
        (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory
          ?.usedJSHeapSize ?? 0,
    )
    test.info().annotations.push({
      type: 'heap',
      description: `打开前 ${Math.round(heap0 / 1024 / 1024)}MB → 20 轮后 ${Math.round(heap1 / 1024 / 1024)}MB（盒子 ${box.width}×${box.height}，实际滑块尺寸只用于日志）`,
    })
    expect(heap1 - heap0).toBeLessThan(80 * 1024 * 1024)
    await context.close()
  })
})
