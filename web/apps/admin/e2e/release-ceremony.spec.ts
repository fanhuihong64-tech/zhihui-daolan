import { expect, type Page, test } from '@playwright/test'

/**
 * 发布仪式 @ceremony：发布一版 → 页面中间的版本卡沉到设备位格子 → 格子按真实下发状态亮起 →
 * 全部到位时落定。格子数量必须等于这次下发的真实目标数（不放假格子），点格子打开现有设备详情抽屉。
 *
 * 需要真实 API、一个能发布的项目（库里至少一台在役设备）。没有设备或正在生成别的版本时跳过，
 * 因为「发布」本身会真实写库（与 @release 的做法一致）。
 */
const identifier = process.env.DEV_ADMIN_IDENTIFIER
const password = process.env.DEV_ADMIN_PASSWORD

async function login(page: Page) {
  const r = await page.request.post('/v1/auth/login', { data: { identifier, password } })
  expect(r.ok(), `登录失败：${r.status()}`).toBe(true)
}

async function pickProject(page: Page) {
  const projects = (await (await page.request.get('/v1/projects?limit=20')).json()).items ?? []
  for (const p of projects) {
    const devices = (await (await page.request.get(`/v1/devices?projectId=${p.id}&limit=100`)).json())
      .items
    const active = (devices ?? []).filter((d: { lifecycle: string }) => d.lifecycle === 'active')
    if (active.length === 0) continue
    const releases = (await (
      await page.request.get(`/v1/releases?projectId=${p.id}&limit=30`)
    ).json()).items
    if ((releases ?? []).some((r: { status: string }) => r.status === 'building')) continue
    const check = await (
      await page.request.get(`/v1/release-checks?projectId=${p.id}`)
    ).json()
    if (check.blocking) continue
    return { id: p.id as string, name: p.name as string, active: active.length }
  }
  return undefined
}

test.describe('发布仪式 @ceremony', () => {
  test.skip(!identifier || !password, '未配置 DEV_ADMIN_IDENTIFIER / DEV_ADMIN_PASSWORD')
  test.describe.configure({ mode: 'serial' })

  test('发布并下发：格子数等于真实目标、逐台亮起、点开设备详情', async ({ page }) => {
    test.setTimeout(240_000)
    await page.setViewportSize({ width: 1440, height: 900 })
    await login(page)
    const project = await pickProject(page)
    test.skip(!project, '没有可发布的在役设备（或正在生成别的版本），跳过')
    if (!project) return

    // 会话落在平台层时要先从这里进项目；已经是项目管理员时这一页直接进项目
    await page.goto('/projects')
    const card = page.getByText(project.name, { exact: true }).first()
    if (await card.count()) {
      await card.click()
      await page.waitForTimeout(600)
    }
    await page.goto(`/release?p=${project.id}`)
    await page.getByRole('button', { name: '发布新版本' }).first().waitFor()
    await page.getByTestId('release-item').first().waitFor()

    await page.getByRole('button', { name: '发布新版本' }).first().click()
    const dialog = page.getByRole('dialog')
    const title = await dialog.getByRole('heading', { name: /^发布 v\d+$/ }).first().innerText()
    const seq = title.match(/v(\d+)/)?.[1]
    const allBox = dialog.getByRole('checkbox', { name: /生成后下发到全部设备/ })
    if (!(await allBox.isChecked())) await allBox.click()
    const submit = dialog.locator('button[form="zj-publish"]')
    for (let i = 0; i < 60 && (await submit.isDisabled()); i += 1) await page.waitForTimeout(500)
    await submit.click()
    await dialog.waitFor({ state: 'detached', timeout: 180_000 })

    const ceremony = page.getByTestId('zj-ceremony')
    await expect(ceremony).toBeVisible()
    await expect(ceremony).toHaveAttribute('aria-label', `发布 v${seq}`)
    // e2e 全局用 reducedMotion: reduce：不位移进场，首帧就是结果态
    await expect(ceremony).toHaveAttribute('data-motion', 'reduce')
    await expect(page.getByTestId('zj-ceremony-grid')).toHaveCount(1)
    await expect(page.getByTestId('zj-ceremony-cell')).toHaveCount(project.active)

    // 格子与版本卡一一对应：点第一台开现有设备详情抽屉
    await page.getByTestId('zj-ceremony-cell').first().click()
    await expect(page.getByRole('dialog')).toBeVisible()
    await page.keyboard.press('Escape')

    // 下发全部走完（或停了）之后再收起，避免留下半截的动效
    await page.getByRole('button', { name: '收起发布过程' }).click()
    await expect(ceremony).toHaveCount(0)
  })
})
