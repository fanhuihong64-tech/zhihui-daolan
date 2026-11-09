import { type ChildProcess, spawn } from 'node:child_process'
import { join } from 'node:path'
import { expect, type Page, test } from '@playwright/test'

/**
 * 数据统计冒烟（@insight）：界面新建设备位 → 协议测试客户端（device-sim --usage）激活后上报一批互动事件
 * （测试自己写入，不进种子数据）→ 等服务端汇总（维护周期 60 秒）→ 数据页出现使用次数、热门点位与设备位对比；
 * 再切一个远古自定义范围，验证空状态。需要 API（RUN_WORKERS=true）与设备网关，同 @devices。
 */
const identifier = process.env.DEV_ADMIN_IDENTIFIER
const password = process.env.DEV_ADMIN_PASSWORD
const WEB = join(import.meta.dirname, '..', '..', '..')

function client(page: Page) {
  return async <T>(method: 'GET' | 'POST', path: string, data?: unknown): Promise<T> => {
    const r = await page.request.fetch(path, {
      method,
      data,
      headers: { 'idempotency-key': `e2e-${Date.now()}-${Math.random().toString(36).slice(2)}` },
    })
    expect(r.ok(), `${method} ${path} → ${r.status()} ${await r.text()}`).toBe(true)
    return (await r.json()) as T
  }
}

test.describe('数据统计 @insight', () => {
  test.skip(!identifier || !password, '未配置 DEV_ADMIN_IDENTIFIER / DEV_ADMIN_PASSWORD')
  test.describe.configure({ mode: 'serial' })

  test('终端上报 → 汇总 → 数据页有数字；远古范围为空状态', async ({ page }) => {
    test.setTimeout(300_000)
    await page.setViewportSize({ width: 1440, height: 900 })
    const call = client(page)
    const login = await page.request.post('/v1/auth/login', { data: { identifier, password } })
    expect(login.ok(), `登录失败：${login.status()}`).toBe(true)
    const project = (await call<{ items: { id: string }[] }>('GET', '/v1/projects?limit=1'))
      .items[0]
    test.skip(!project, '库里没有项目：先导入数据集')
    if (!project) return

    const pois = await call<{ items: { id: string }[] }>(
      'GET',
      `/v1/pois?projectId=${project.id}&limit=100`,
    )
    const poi = pois.items[0]
    test.skip(!poi, '项目里没有点位：先导入数据集')
    if (!poi) return

    // ── 新建设备位拿激活码（同 @devices 的界面路径）──
    const name = `数据统计测试 ${Date.now().toString(36)}`
    await page.goto(`/devices?p=${project.id}`)
    await expect(page.getByRole('heading', { level: 1, name: '设备' })).toBeVisible()
    await page.getByRole('button', { name: '新建设备位' }).first().click()
    const dialog = page.getByRole('dialog', { name: '新建设备位' })
    await dialog.getByLabel('名称').fill(name)
    await dialog.getByRole('button', { name: '新建并生成激活码' }).click()
    const codeEl = page.getByTestId('activation-code')
    await expect(codeEl).toHaveText(/^[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/)
    const code = (await codeEl.textContent())?.trim() as string
    await page.getByRole('button', { name: '完成' }).click()

    // ── 协议终端激活并上报互动事件（2 段会话，含点位打开/讲解/导航）──
    let sim: ChildProcess | undefined
    try {
      sim = spawn(
        process.execPath,
        ['tools/device-sim/main.ts', '--code', code, '--serve', '--usage'],
        {
          cwd: WEB,
          env: { ...process.env, ZJ_SIM_USAGE_POI: poi.id },
          stdio: 'ignore',
        },
      )

      // 等汇总：维护周期 60 秒。按本次新建的设备位轮询（库里可能有之前跑留下的数据，不能只看全项目总数）
      const from = new Date(Date.now() - 6 * 86_400_000).toISOString().slice(0, 10)
      const to = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)
      let sessions = 0
      for (let i = 0; i < 40 && sessions < 2; i++) {
        const s = await call<{ items: { label: string; sessions: number }[] }>(
          'GET',
          `/v1/insight/slots?projectId=${project.id}&from=${from}&to=${to}`,
        )
        sessions = s.items.find((x) => x.label === name)?.sessions ?? 0
        if (sessions < 2) await new Promise((r) => setTimeout(r, 5_000))
      }
      expect(sessions, '汇总后本设备位使用次数应至少为 2').toBeGreaterThanOrEqual(2)

      const top = await call<{ items: { poiId: string; name: string; opens: number }[] }>(
        'GET',
        `/v1/insight/top-pois?projectId=${project.id}&from=${from}&to=${to}`,
      )
      const topName = top.items.find((i) => i.poiId === poi.id)?.name
      expect(topName, '热门点位应包含测试点位').toBeTruthy()

      // ── 数据页：关键数字与各区块 ──
      await page.goto(`/insight?p=${project.id}`)
      await expect(page.getByRole('heading', { level: 1, name: '数据' })).toBeVisible()
      await expect(page.getByRole('term').filter({ hasText: '使用次数' })).toBeVisible()
      await expect(page.getByRole('term').filter({ hasText: '平均停留' })).toBeVisible()
      await expect(page.getByRole('term').filter({ hasText: '讲解听完率' })).toBeVisible()
      await expect(page.getByRole('term').filter({ hasText: '导航次数' })).toBeVisible()
      await expect(page.getByRole('heading', { name: '使用趋势' })).toBeVisible()
      await expect(page.getByRole('heading', { name: '热门点位' })).toBeVisible()
      if (topName) await expect(page.getByText(topName)).toBeVisible()
      await expect(page.getByRole('heading', { name: '设备位对比' })).toBeVisible()
      await expect(page.getByText(name, { exact: true })).toBeVisible()

      // 手机宽度：关键数字仍可见（图表竖排不溢出由布局保证，这里验首屏关键元素）
      await page.setViewportSize({ width: 375, height: 812 })
      await expect(page.getByRole('term').filter({ hasText: '使用次数' })).toBeVisible()

      // ── 远古自定义范围：空状态 ──
      await page.setViewportSize({ width: 1440, height: 900 })
      await page.getByRole('radio', { name: '自定义' }).click()
      await page.getByLabel('开始日期').fill('2020-01-01')
      await page.getByLabel('结束日期').fill('2020-01-02')
      await expect(page.getByText('还没有数据')).toBeVisible()
      await expect(page.getByText(/终端联网上报后这里会有数字/)).toBeVisible()
    } finally {
      sim?.kill()
    }
  })
})
