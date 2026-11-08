import { type ChildProcess, spawn } from 'node:child_process'
import { join } from 'node:path'
import { expect, type Page, test } from '@playwright/test'

/**
 * 设备批量指令与维护（@devices）：两台协议测试终端（device-sim，截屏回传 fixtures 里的终端画面）→
 * 多选 → 批量截屏 → 逐台进度到成功 → 查看原图 → 详情「内容与凭据」：轮换凭据回执成功、刷新内容回执带对账结果。
 * 需要 API（RUN_WORKERS=true）、设备网关（GATEWAY_URL，默认 :8080）、库里至少一个项目。
 */
const identifier = process.env.DEV_ADMIN_IDENTIFIER
const password = process.env.DEV_ADMIN_PASSWORD
const WEB = join(import.meta.dirname, '..', '..', '..')
const SCREEN = join(import.meta.dirname, 'fixtures', 'terminal-screen.jpg')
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
  await expect(page.getByRole('heading', { level: 1, name: '设备' })).toBeVisible()
}

test.describe('设备批量指令与维护 @devices', () => {
  test.skip(!identifier || !password, '未配置 DEV_ADMIN_IDENTIFIER / DEV_ADMIN_PASSWORD')
  test.describe.configure({ mode: 'serial' })

  const sims: ChildProcess[] = []
  test.afterEach(() => {
    for (const s of sims.splice(0)) s.kill('SIGTERM')
  })

  for (const vp of [
    { width: 1440, height: 900 },
    { width: 375, height: 812 },
  ]) {
    test(`${vp.width}：批量截屏 → 逐台成功 → 原图；轮换凭据、刷新内容`, async ({ page }) => {
      test.setTimeout(120_000)
      test.skip(!(await gatewayUp()), '设备网关没起')
      await page.setViewportSize(vp)
      await page.addInitScript(() => localStorage.setItem('zj.motion', 'reduce'))

      const tag = `${vp.width}-${Date.now().toString(36)}`
      const names = [`批量冒烟甲 ${tag}`, `批量冒烟乙 ${tag}`]
      for (const name of names)
        sims.push(
          spawn(
            process.execPath,
            [
              'tools/device-sim/main.ts',
              '--path',
              'code',
              '--serve',
              '--name',
              name,
              '--screenshot',
              SCREEN,
            ],
            { cwd: WEB, env: process.env, stdio: 'ignore' },
          ),
        )
      await signIn(page)
      await page.getByLabel('搜索设备').fill(tag)
      for (const name of names)
        await expect(page.getByRole('row').filter({ hasText: name }).getByText('在线')).toBeVisible(
          { timeout: 30_000 },
        )

      // 多选两台 → 批量截屏
      for (const name of names)
        await page
          .getByRole('row')
          .filter({ hasText: name })
          .getByRole('checkbox', { name: '选择' })
          .click()
      const toolbar = page.getByRole('toolbar', { name: '批量操作' })
      await expect(toolbar).toContainText('已选 2 个')
      await toolbar.getByRole('button', { name: '截屏' }).click()
      const dialog = page.getByRole('dialog')
      await expect(dialog).toContainText('对 2 台设备截屏？')
      await dialog.getByRole('button', { name: '截屏 2 台' }).click()
      await expect(page.getByTestId('batch-counts')).toContainText('2 / 2', { timeout: 30_000 })
      await expect(
        page.getByTestId('batch-row').and(page.locator('[data-status="succeeded"]')),
      ).toHaveCount(2)

      // 原图：终端 PUT 上传的 JPEG，经签名查看地址显示
      await page.getByRole('button', { name: '查看原图' }).first().click()
      const img = page.getByTestId('screenshot-original')
      await expect(img).toBeVisible()
      await expect
        .poll(() => img.evaluate((e) => (e as HTMLImageElement).naturalWidth), { timeout: 10_000 })
        .toBe(1080)
      await page.keyboard.press('Escape')
      await page.getByRole('button', { name: '完成', exact: true }).click()
      await page.getByRole('button', { name: '清除选择' }).click()

      // 单台：轮换凭据 → 上次轮换；刷新内容 → 回执带对账结果
      await page
        .getByText(names[0] as string)
        .first()
        .click()
      const credential = page.getByTestId('credential-state')
      await expect(credential).toContainText('激活后未轮换')
      await credential.getByRole('button', { name: '轮换凭据' }).click()
      await expect(credential).toContainText('上次轮换', { timeout: 20_000 })
      const content = page.getByTestId('content-state')
      await expect(content).not.toHaveAttribute('data-state', 'loading')
      await content.getByRole('button', { name: '刷新内容' }).click()
      await page.getByRole('tab', { name: '指令' }).click()
      const refresh = page.getByTestId('command-row').filter({ hasText: '刷新内容' }).first()
      await expect(refresh).toHaveAttribute('data-status', 'succeeded', { timeout: 20_000 })
      await expect(refresh).toContainText(/已是最新|已开始更新|等待下发|还没有发布过内容/)
    })
  }
})
