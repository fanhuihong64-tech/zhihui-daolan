import { expect, type Locator, type Page, test } from '@playwright/test'

/**
 * 危险按钮按住（第七件 @danger）：设备详情里「退役」必须按住满 1 秒才真的发出退役请求，
 * 提前松手不动作。请求被路由拦截，避免测试真的退役共享库里的设备。
 */
const identifier = process.env.DEV_ADMIN_IDENTIFIER
const password = process.env.DEV_ADMIN_PASSWORD

async function holdFor(page: Page, button: Locator, ms: number) {
  const box = await button.boundingBox()
  expect(box, '按钮要有可见尺寸').not.toBeNull()
  if (!box) return
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.waitForTimeout(ms)
  await page.mouse.up()
}

test.describe('危险按钮按住 @danger', () => {
  test.skip(!identifier || !password, '未配置 DEV_ADMIN_IDENTIFIER / DEV_ADMIN_PASSWORD')

  test('设备详情「退役」：不满 1 秒不发请求，按住满 1 秒才触发', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.addInitScript(() => localStorage.setItem('zj.motion', 'reduce'))

    const login = await page.request.post('/v1/auth/login', { data: { identifier, password } })
    expect(login.ok(), `登录失败：${login.status()}`).toBe(true)

    // 平台超级管理员登录先落平台层；切到一个客户单位才有项目与设备
    const sessionResponse = await page.request.get('/v1/auth/session')
    const session = (await sessionResponse.json()) as {
      tenants: Array<{ id: string; name: string; kind: string }>
    }
    const tenant = session.tenants.find((t) => t.kind === 'customer')
    test.skip(!tenant, '账号不在任何客户单位：先建一个单位并加成员')
    const switched = await page.request.post('/v1/auth/tenant', {
      data: { tenantId: tenant?.id },
    })
    expect(switched.ok(), `切单位失败：${switched.status()}`).toBe(true)

    const projectsResponse = await page.request.get('/v1/projects?limit=1')
    const project = (await projectsResponse.json()).items[0] as { id: string } | undefined
    test.skip(!project, '库里没有项目：先导入数据集')

    // 进入项目：会话里要有当前项目，/devices 才会留在设备页而不是跳回项目一览
    const entered = await page.request.post('/v1/auth/enter-project', {
      data: { projectId: project?.id },
    })
    expect(entered.ok(), `进入项目失败：${entered.status()}`).toBe(true)
    // 再完成一次二次验证（按住后才会直接发请求，否则会先弹「确认是你本人」）
    await page.request.post('/v1/auth/step-up', { data: { password } })

    const devicesResponse = await page.request.get(`/v1/devices?projectId=${project?.id}&limit=50`)
    const devices = (await devicesResponse.json()).items as Array<{
      id: string
      name: string
      lifecycle: string
    }>
    const device = devices.find((d) => d.lifecycle === 'active')
    test.skip(!device, '库里没有在役设备：先激活一台')

    let retireRequests = 0
    await page.route('**/v1/devices/*/retire', async (route) => {
      retireRequests += 1
      await route.abort()
    })

    await page.goto(`/devices?p=${project?.id}`)
    await expect(page.getByTestId('zj-shell')).toBeVisible({ timeout: 30_000 })
    await page.getByLabel('搜索设备').fill(device?.name ?? '')
    const row = page.getByRole('row').filter({ hasText: device?.name ?? '' })
    await expect(row).toHaveCount(1)
    await page
      .getByText(device?.name ?? '', { exact: true })
      .first()
      .click()

    // 详情打开：更多指令 → 退役设备 → 确认弹窗
    await page.getByRole('button', { name: '更多指令' }).click()
    await page.getByRole('menuitem', { name: '退役设备' }).click()
    const retireDialog = page.getByRole('dialog', { name: /退役「/ })
    await expect(retireDialog).toBeVisible()
    const retire = retireDialog.getByRole('button', { name: '退役', exact: true })

    // 不满 1 秒：不发请求，也不弹二次验证
    await holdFor(page, retire, 600)
    await page.waitForTimeout(600)
    expect(retireRequests, '不满 1 秒就发了退役请求').toBe(0)
    await expect(page.getByRole('dialog', { name: '确认是你本人' })).toHaveCount(0)
    await expect(retire).toBeVisible()

    // 按住满 1 秒：请求发出（或先弹二次验证）
    await holdFor(page, retire, 1300)
    await expect
      .poll(
        async () =>
          retireRequests > 0 ||
          (await page.getByRole('dialog', { name: '确认是你本人' }).isVisible()),
        { timeout: 5000 },
      )
      .toBe(true)
  })
})
