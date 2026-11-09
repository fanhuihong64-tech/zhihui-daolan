import { expect, type Page, test } from '@playwright/test'

/**
 * 定时发布与公告冒烟（@schedule-notices）：公告页新建公告 → 未发布提示常驻 → 「去发布」跳发布页并预填说明；
 * 待发布（接口建好）能在发布页改时间、取消。公告与待发布的执行在接口集成测试里覆盖，这里只验界面接线。
 * 需要真实 API 与数据库（同 @shell），账号来自 DEV_ADMIN_IDENTIFIER / DEV_ADMIN_PASSWORD；项目来自数据集导入。
 */
const identifier = process.env.DEV_ADMIN_IDENTIFIER
const password = process.env.DEV_ADMIN_PASSWORD

function client(page: Page) {
  return async <T>(method: 'GET' | 'POST' | 'PATCH', path: string, data?: unknown): Promise<T> => {
    const r = await page.request.fetch(path, {
      method,
      data,
      headers: { 'idempotency-key': `e2e-${Date.now()}-${Math.random().toString(36).slice(2)}` },
    })
    expect(r.ok(), `${method} ${path} → ${r.status()} ${await r.text()}`).toBe(true)
    return (await r.json()) as T
  }
}

test.describe('定时发布与公告 @schedule-notices', () => {
  test.skip(!identifier || !password, '未配置 DEV_ADMIN_IDENTIFIER / DEV_ADMIN_PASSWORD')
  test.describe.configure({ mode: 'serial' })

  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('zj.motion', 'reduce'))
  })

  test('公告：新建 → 未发布提示 → 去发布预填说明；待发布：改时间与取消', async ({ page }) => {
    test.setTimeout(120_000)
    await page.setViewportSize({ width: 1440, height: 900 })
    const call = client(page)
    const login = await page.request.post('/v1/auth/login', { data: { identifier, password } })
    expect(login.ok(), `登录失败：${login.status()}`).toBe(true)
    const project = (
      await call<{ items: { id: string; languages: string[] }[] }>('GET', '/v1/projects?limit=1')
    ).items[0]
    test.skip(!project, '库里没有项目：先导入数据集')
    if (!project) return
    const lang = project.languages[0] ?? 'zh-Hans'
    const stamp = Date.now().toString(36)

    // ── 公告页：新建一条普通公告（全部设备、一直有效）──
    await page.goto(`/release/notices?p=${project.id}`)
    await expect(page.getByRole('heading', { level: 1, name: '公告' })).toBeVisible()
    await page.getByRole('button', { name: '新建公告' }).first().click()
    await page.getByPlaceholder('例：东门临时封闭').fill(`东门临时封闭 ${stamp}`)
    await page
      .getByPlaceholder('例：东门今日起封闭施工，请从南门进出')
      .fill('东门今日起封闭施工，请从南门进出')
    await page.getByLabel('一直有效').check()
    await page.getByRole('button', { name: '保存公告' }).click()
    // 保存后：列表里能看到，未发布提示出现（发布后才会出现在大屏上）
    await expect(page.getByText(`东门临时封闭 ${stamp}`)).toBeVisible()
    await expect(page.getByText('有公告改动还没发布，发布后才会出现在大屏上')).toBeVisible()

    // ── 去发布：跳到发布页，发布框打开且说明预填「更新公告」──
    await page.getByRole('button', { name: '去发布' }).first().click()
    // 发布框是模态，打开时页面其余部分（含 h1）对读屏隐藏，所以认发布框本身与地址
    await expect(page).toHaveURL(/\/release\?/)
    await expect(page.getByRole('dialog', { name: /^发布/ })).toBeVisible()
    const notesBox = page.getByPlaceholder('例：新增游客中心，挪了东门停车场的位置')
    await expect(notesBox).toBeVisible()
    await expect(notesBox).toHaveValue('更新公告')
    await page.keyboard.press('Escape')

    // ── 待发布：接口建两条，一条改时间、一条取消 ──
    const in2h = new Date(Date.now() + 2 * 3_600_000).toISOString()
    const in3h = new Date(Date.now() + 3 * 3_600_000).toISOString()
    const s1 = await call<{ id: string }>('POST', '/v1/scheduled-publishes', {
      projectId: project.id,
      scheduledAt: in2h,
      notes: `改时间的那条 ${stamp}`,
      rollout: null,
    })
    const s2 = await call<{ id: string }>('POST', '/v1/scheduled-publishes', {
      projectId: project.id,
      scheduledAt: in3h,
      notes: `要取消的那条 ${stamp}`,
      rollout: null,
    })

    await page.goto(`/release?p=${project.id}`)
    await expect(page.getByRole('heading', { level: 2, name: '待发布' })).toBeVisible()
    const row1 = page.locator('li', { hasText: `改时间的那条 ${stamp}` })
    const row2 = page.locator('li', { hasText: `要取消的那条 ${stamp}` })
    await expect(row1.getByText('待发布', { exact: true })).toBeVisible()
    await expect(row2.getByText('待发布', { exact: true })).toBeVisible()

    // 改时间：打开框，往后拨一小时，保存后仍是待发布
    await row1.getByRole('button', { name: '改时间' }).click()
    const timeInput = page.locator('input[type="datetime-local"]')
    const current = await timeInput.inputValue()
    const later = new Date(new Date(current).getTime() + 3_600_000)
    const pad = (n: number) => String(n).padStart(2, '0')
    await timeInput.fill(
      `${later.getFullYear()}-${pad(later.getMonth() + 1)}-${pad(later.getDate())}T${pad(later.getHours())}:${pad(later.getMinutes())}`,
    )
    await page.getByRole('button', { name: '保存时间' }).click()
    await expect(row1.getByText('待发布', { exact: true })).toBeVisible()

    // 取消：确认后变「已取消」，操作按钮消失
    await row2.getByRole('button', { name: '取消', exact: true }).click()
    await page.getByRole('button', { name: '取消发布' }).click()
    await expect(row2.getByText('已取消', { exact: true })).toBeVisible()
    await expect(row2.getByRole('button', { name: '立即发布' })).toHaveCount(0)

    // 收尾：把剩下那条也取消，公告删掉（都走接口，界面状态不留残）
    await call('POST', `/v1/scheduled-publishes/${s1.id}/cancel`)
    const notices = await call<{ items: { id: string; title: Record<string, string> }[] }>(
      'GET',
      `/v1/notices?projectId=${project.id}`,
    )
    for (const n of notices.items) {
      if ((n.title[lang] ?? '').includes(stamp)) {
        await page.request.fetch(`/v1/notices/${n.id}`, {
          method: 'DELETE',
          headers: { 'idempotency-key': `e2e-clean-${n.id}` },
        })
      }
    }
    expect(s2.id).toBeTruthy()
  })
})
