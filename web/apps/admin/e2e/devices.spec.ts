import { type ChildProcess, spawn } from 'node:child_process'
import { join } from 'node:path'
import { expect, type Page, test } from '@playwright/test'

/**
 * 设备闭环冒烟（@devices）：界面新建设备位 → 拿到一次性激活码 → 协议测试客户端（tools/device-sim）用激活码激活 →
 * 列表实时变在线 → 详情里下发重启 → 回执推进到成功。375 / 820 / 1440 各走一遍。
 * 需要 API（RUN_WORKERS=true）、设备网关（GATEWAY_URL，默认 :8080，同一对令牌密钥）、数据库里至少一个项目。
 */
const identifier = process.env.DEV_ADMIN_IDENTIFIER
const password = process.env.DEV_ADMIN_PASSWORD
const WEB = join(import.meta.dirname, '..', '..', '..')

const WIDTHS = [
  { name: '手机', width: 375, height: 812 },
  { name: '平板', width: 820, height: 1180 },
  { name: '桌面', width: 1440, height: 900 },
] as const

const GATEWAY_URL = process.env.GATEWAY_URL ?? 'ws://127.0.0.1:8080/v1/device/connect'

async function gatewayUp(): Promise<boolean> {
  try {
    return (await fetch(GATEWAY_URL.replace(/^ws/, 'http').replace(/\/v1\/.*$/, '/healthz'))).ok
  } catch {
    return false
  }
}

async function signIn(page: Page) {
  const r = await page.request.post('/v1/auth/login', { data: { identifier, password } })
  expect(r.ok(), `登录失败：${r.status()}`).toBe(true)
  const projects = await page.request.get('/v1/projects?limit=1')
  const first = (await projects.json()).items[0]
  test.skip(!first, '库里没有项目：先导入数据集')
  await page.goto(`/devices?p=${first.id}`)
  await expect(page.getByTestId('zj-shell')).toBeVisible()
  await expect(page.getByRole('heading', { level: 1, name: '设备' })).toBeVisible()
}

test.describe('设备闭环 @devices', () => {
  test.skip(!identifier || !password, '未配置 DEV_ADMIN_IDENTIFIER / DEV_ADMIN_PASSWORD')
  // 同一个库里串行跑，避免三档宽度同时建位互相干扰计数
  test.describe.configure({ mode: 'serial' })

  let sim: ChildProcess | undefined
  test.afterEach(() => {
    sim?.kill('SIGTERM')
    sim = undefined
  })

  for (const vp of WIDTHS) {
    test(`${vp.name} ${vp.width}：新建位 → 激活 → 在线 → 重启回执成功`, async ({ page }) => {
      test.skip(!(await gatewayUp()), '设备网关没起')
      await page.setViewportSize({ width: vp.width, height: vp.height })
      await page.addInitScript(() => localStorage.setItem('zj.motion', 'reduce'))
      await signIn(page)

      const name = `冒烟 ${vp.width}-${Date.now().toString(36)}`
      await page.getByRole('button', { name: '新建设备位' }).first().click()
      const dialog = page.getByRole('dialog', { name: '新建设备位' })
      await dialog.getByLabel('名称').fill(name)
      await dialog.getByRole('button', { name: '新建并生成激活码' }).click()

      // 激活码只出现在这一次的弹窗里
      const codeEl = page.getByTestId('activation-code')
      await expect(codeEl).toHaveText(/^[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/)
      const code = (await codeEl.textContent())?.trim() as string
      await page.getByRole('button', { name: '复制' }).click()
      await page.getByRole('button', { name: '完成' }).click()
      await expect(codeEl).toHaveCount(0)

      // 终端：协议测试客户端用激活码激活并常驻
      sim = spawn(process.execPath, ['tools/device-sim/main.ts', '--code', code, '--serve'], {
        cwd: WEB,
        env: process.env,
        stdio: 'ignore',
      })

      // 虚拟列表只渲染视口内的行：同库重跑攒下几十个设备位后新行可能根本不在 DOM 里。
      // 先按唯一名搜索过滤到只剩这一行，再断言（与 devices-field 的 searchRow 同口径）
      await page.getByLabel('搜索设备').fill(name)
      const row = page.getByRole('row').filter({ hasText: name })
      await expect(row).toHaveCount(1, { timeout: 15_000 })
      await expect(row.getByText('在线')).toBeVisible({ timeout: 20_000 })

      await page.getByText(name, { exact: true }).first().click()
      await page.getByRole('button', { name: '重启', exact: true }).click()
      const confirm = page.getByRole('dialog', { name: new RegExp(`重启「${name}」`) })
      await confirm.getByRole('button', { name: '重启' }).click()
      await page.getByRole('tab', { name: '指令' }).click()
      await expect(
        page
          .locator('[data-testid="command-row"][data-status="succeeded"]')
          .filter({ hasText: '重启' }),
      ).toBeVisible({ timeout: 20_000 })
    })
  }
})
