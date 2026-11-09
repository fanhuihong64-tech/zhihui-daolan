import { type ChildProcess, spawn } from 'node:child_process'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import {
  attachTerminalPeer,
  closeLeftovers,
  createSlot,
  FAKE_MEDIA_ARGS,
  gatewayUp,
} from './assist-peer.ts'

/**
 * 现场求助通话（@assist）：协议测试客户端带能力上线并求助 → 后台弹窗「接听视频」→ 接单（api 给终端响铃）
 * → 后台发 offer → 终端一端（同浏览器另一页，见 assist-peer.ts）回 answer、互发候选 → 通话中（真实 WebRTC，
 * Chromium 假摄像头 / 麦克风）→ 终端弱网降语音（桌面）/ 终端没摄像头单向视频（手机）→ 静音 → 挂断 → 标为已解决。
 * 假设备启动参数要整个文件用（launchOptions 会换 worker），所以和 assist.spec.ts 分开。
 */
const identifier = process.env.DEV_ADMIN_IDENTIFIER
const password = process.env.DEV_ADMIN_PASSWORD
const WEB = join(import.meta.dirname, '..', '..', '..')

test.use({
  launchOptions: {
    executablePath: process.env.PW_CHROMIUM_PATH || undefined,
    args: FAKE_MEDIA_ARGS,
  },
  permissions: ['camera', 'microphone'],
})

test.describe('现场求助通话 @assist', () => {
  test.skip(!identifier || !password, '未配置 DEV_ADMIN_IDENTIFIER / DEV_ADMIN_PASSWORD')
  test.describe.configure({ mode: 'serial' })

  let sim: ChildProcess | undefined
  test.afterEach(() => {
    sim?.kill('SIGTERM')
    sim = undefined
  })

  const CASES = [
    { name: '桌面', width: 1440, height: 900, caps: 'video', oneWay: false },
    { name: '手机', width: 390, height: 844, caps: 'voice', oneWay: true },
  ] as const

  for (const c of CASES) {
    test(`${c.name} ${c.width}：${c.oneWay ? '终端没摄像头，单向视频' : '双向视频，终端弱网降语音'} → 静音 → 挂断 → 标为已解决`, async ({
      page,
      context,
    }) => {
      test.setTimeout(120_000)
      test.skip(!(await gatewayUp()), '设备网关没起')
      await page.setViewportSize({ width: c.width, height: c.height })
      await page.addInitScript(() => localStorage.setItem('zj.motion', 'reduce'))
      const login = await page.request.post('/v1/auth/login', { data: { identifier, password } })
      expect(login.ok(), `登录失败：${login.status()}`).toBe(true)
      const project = (await (await page.request.get('/v1/projects?limit=1')).json()).items[0] as
        | { id: string; name: string }
        | undefined
      test.skip(!project, '库里没有项目：先导入数据集')
      if (!project) return
      await closeLeftovers(page)
      const { name, code } = await createSlot(page, project.id, `通话终端 ${c.width}`)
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
          c.caps,
          '--assist',
          'unwell',
          '--signal-stdio',
        ],
        { cwd: WEB, env: process.env, stdio: ['pipe', 'pipe', 'pipe'] },
      )
      sim.stdout?.on('data', (d) => {
        out += String(d)
      })
      sim.stderr?.on('data', (d) => {
        out += String(d)
      })
      // 终端的 WebRTC 一端：同一浏览器里另开一页（同源，安全上下文）
      const terminal = await context.newPage()
      await attachTerminalPeer(terminal, sim, { camera: c.caps === 'video', url: '/login' })

      const alert = page.getByRole('alertdialog', { name: '现场求助' })
      await expect(alert).toBeVisible({ timeout: 20_000 })
      await expect(alert.getByText(name).first()).toBeVisible()
      const video = alert.getByRole('button', { name: '接听视频' })
      await expect(video).toBeEnabled()
      if (c.oneWay) await expect(alert.getByText(/游客能看到你/).first()).toBeVisible()
      await video.click()

      // 接单 → 终端响铃（ring）→ offer → answer → 通话中
      const call = alert.getByTestId('assist-call')
      await expect(call).toHaveAttribute('data-phase', 'connected', { timeout: 30_000 })
      await expect(call.getByTestId('assist-call-phase')).toHaveText('通话中')
      await expect(call.getByTestId('assist-call-duration')).toHaveText(/^\d\d:\d\d$/)
      await expect(alert.getByText('处理中')).toBeVisible()
      await expect.poll(() => terminal.evaluate(() => window.__terminal.connected)).toBe(true)
      expect(await terminal.evaluate(() => window.__terminal.kinds.slice(0, 2))).toEqual([
        'ring',
        'offer',
      ])
      // 游客看得到管理员画面
      await expect.poll(() => terminal.evaluate(() => window.__terminal.remoteVideo)).toBe(true)
      await expect(call.getByLabel('我的画面')).toBeVisible()
      if (c.oneWay) {
        await expect(call.getByText('终端没有摄像头', { exact: true })).toBeVisible()
      } else {
        await expect(call.getByLabel('终端画面')).toBeVisible({ timeout: 10_000 })
        // 终端报弱网：双方停发视频，后台改为语音
        await terminal.evaluate(() => window.__terminalSend('degrade', { reason: 'weak_network' }))
        await expect(call.getByText(/终端网络不好，已降为语音/)).toBeVisible({ timeout: 10_000 })
        await expect(call.getByLabel('终端画面')).toHaveCount(0)
        await expect(call.getByTestId('assist-call-phase')).toHaveText('通话中')
      }

      await call.getByRole('button', { name: '静音' }).click()
      await expect(call.getByRole('button', { name: '取消静音' })).toHaveAttribute(
        'aria-pressed',
        'true',
      )

      await call.getByRole('button', { name: '挂断' }).click()
      await expect(call.getByTestId('assist-call-ended')).toHaveText('你已挂断')
      await expect.poll(() => terminal.evaluate(() => window.__terminal.closed)).toBe(true)
      // 挂断后本机摄像头、麦克风已释放（页面上不再有在用的媒体轨）
      await expect(call.getByLabel('我的画面')).toHaveCount(0)
      await expect(alert.getByRole('button', { name: '再接通语音' })).toBeVisible()

      await alert.getByRole('button', { name: '标为已解决' }).click()
      await expect(alert).toHaveCount(0)
      await expect.poll(() => out, { timeout: 10_000 }).toMatch(/状态 resolved/)
      await terminal.close()
    })
  }
})
