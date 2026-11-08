import { type ChildProcess, spawn } from 'node:child_process'
import { join } from 'node:path'
import { expect, type Page, test } from '@playwright/test'

/**
 * 现场求助冒烟（@assist）：API 建一个标了底图位置的设备位 → 协议测试客户端（tools/device-sim）用激活码激活，
 * 带视频能力上线并发「问路」求助 → 后台任何页面弹出告警（项目、设备、位置、原因、已等多久）→ 回文字（即接单）
 * → 终端收到文字 → 标为已解决 → 弹窗消失，求助记录里是「已解决」并有响应时长。390 / 820 / 1440 各走一遍。
 * 需要 API（RUN_WORKERS=true）、设备网关（GATEWAY_URL，默认 :8080，同一对令牌密钥）、数据库里至少一个项目。
 * 测试数据一律用「测试文本：」开头；开跑前把上次没走完留下的测试求助单标为误报，免得弹窗里排在前面。
 */
const identifier = process.env.DEV_ADMIN_IDENTIFIER
const password = process.env.DEV_ADMIN_PASSWORD
const WEB = join(import.meta.dirname, '..', '..', '..')
const GATEWAY_URL = process.env.GATEWAY_URL ?? 'ws://127.0.0.1:8080/v1/device/connect'

const WIDTHS = [
  { name: '手机', width: 390, height: 844 },
  { name: '平板', width: 820, height: 1180 },
  { name: '桌面', width: 1440, height: 900 },
] as const

async function gatewayUp(): Promise<boolean> {
  try {
    return (await fetch(GATEWAY_URL.replace(/^ws/, 'http').replace(/\/v1\/.*$/, '/healthz'))).ok
  } catch {
    return false
  }
}

const key = () => ({ 'idempotency-key': crypto.randomUUID() })

/** 上次中断留下的测试求助单（设备位名以「测试文本：」或「协议测试 」开头）标为误报 */
async function closeLeftovers(page: Page) {
  const r = await page.request.get('/v1/assist/active')
  for (const req of (await r.json()) as Array<{
    id: string
    slotName: string | null
    deviceName: string
  }>) {
    const name = req.slotName ?? req.deviceName
    if (!name.startsWith('测试文本：') && !name.startsWith('协议测试 ')) continue
    await page.request.post(`/v1/assist/requests/${req.id}/false-alarm`, {
      headers: key(),
      data: { note: '测试文本：上次 e2e 中断留下的单' },
    })
  }
}

test.describe('现场求助 @assist', () => {
  test.skip(!identifier || !password, '未配置 DEV_ADMIN_IDENTIFIER / DEV_ADMIN_PASSWORD')
  test.describe.configure({ mode: 'serial' })

  let sim: ChildProcess | undefined
  test.afterEach(() => {
    sim?.kill('SIGTERM')
    sim = undefined
  })

  for (const vp of WIDTHS) {
    test(`${vp.name} ${vp.width}：终端求助 → 弹窗 → 回文字接单 → 解决`, async ({ page }) => {
      test.setTimeout(90_000)
      test.skip(!(await gatewayUp()), '设备网关没起')
      await page.setViewportSize({ width: vp.width, height: vp.height })
      await page.addInitScript(() => localStorage.setItem('zj.motion', 'reduce'))
      const login = await page.request.post('/v1/auth/login', { data: { identifier, password } })
      expect(login.ok(), `登录失败：${login.status()}`).toBe(true)
      const project = (await (await page.request.get('/v1/projects?limit=1')).json()).items[0] as
        | { id: string; name: string }
        | undefined
      test.skip(!project, '库里没有项目：先导入数据集')
      if (!project) return
      await closeLeftovers(page)

      // 设备位标在第一个有底图的空间中央（弹窗里的位置图要有东西可看）
      const spaces = (await (await page.request.get(`/v1/spaces?projectId=${project.id}`)).json())
        .items as Array<{ id: string; basemap: { width: number; height: number } | null }>
      const space = spaces.find((s) => s.basemap)
      const name = `测试文本：求助终端 ${vp.width}-${Date.now().toString(36)}`
      const created = await page.request.post('/v1/device-slots', {
        headers: key(),
        data: {
          projectId: project.id,
          name,
          ...(space?.basemap
            ? {
                spaceId: space.id,
                position: {
                  pixel: { x: space.basemap.width / 2, y: space.basemap.height / 2 },
                  floor: 0,
                },
              }
            : {}),
        },
      })
      expect(created.ok(), `建设备位失败：${created.status()}`).toBe(true)
      const code = (await created.json()).activationCode.code as string

      // 先开着任意一页（设备页），求助进来时弹窗应在这一页弹出
      await page.goto(`/devices?p=${project.id}`)
      await expect(page.getByTestId('zj-shell')).toBeVisible()

      let out = ''
      sim = spawn(
        process.execPath,
        [
          'tools/device-sim/main.ts',
          '--code',
          code,
          '--serve',
          '--capabilities',
          'video',
          '--assist',
          'directions',
        ],
        { cwd: WEB, env: process.env, stdio: ['ignore', 'pipe', 'pipe'] },
      )
      sim.stdout?.on('data', (d) => {
        out += String(d)
      })
      sim.stderr?.on('data', (d) => {
        out += String(d)
      })

      const alert = page.getByRole('alertdialog', { name: '现场求助' })
      await expect(alert).toBeVisible({ timeout: 20_000 })
      await expect(alert.getByText('问路')).toBeVisible()
      await expect(alert.getByText(name).first()).toBeVisible()
      await expect(alert.getByText(project.name)).toBeVisible()
      await expect(alert.getByTestId('assist-waited')).toContainText('已等')
      await expect(alert.getByRole('button', { name: '接听视频' })).toBeDisabled()
      await expect(alert.getByText(/通话下一阶段接入/)).toBeVisible()
      if (space?.basemap)
        await expect(alert.getByRole('img', { name: /求助设备在底图上的位置/ })).toBeVisible()

      // 回文字：待接时回文字即接单；终端收到
      const text = '测试文本：请在原地稍候，工作人员马上到'
      await alert.getByRole('button', { name: '回文字' }).click()
      await alert.getByLabel('回给终端屏幕的文字').fill(text)
      await alert.getByRole('button', { name: '发到终端' }).click()
      await expect(alert.getByText('处理中')).toBeVisible()
      await expect(alert.getByText(text)).toBeVisible()
      await expect(alert.getByText(/已送达终端/)).toBeVisible()
      await expect.poll(() => out, { timeout: 10_000 }).toContain(`管理员回复：${text}`)

      await alert.getByRole('button', { name: '标为已解决' }).click()
      await expect(alert).toHaveCount(0)
      await expect.poll(() => out, { timeout: 10_000 }).toMatch(/状态 resolved/)

      // 求助记录：筛已解决，能看到这张单与响应时长
      await page.goto(`/assist?p=${project.id}&status=resolved`)
      await expect(page.getByRole('heading', { level: 1, name: '求助记录' })).toBeVisible()
      await expect(page.getByLabel('求助统计')).toBeVisible()
      await expect(page.getByText(name).first()).toBeVisible()
    })
  }
})
