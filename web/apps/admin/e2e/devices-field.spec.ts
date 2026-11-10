import { expect, type Page, test } from '@playwright/test'

/**
 * 第七件「真机反馈修复」后台侧（@devices-field）：
 * 未标位置红标 + 去标注/调整位置、认领新建位时选空间点位置、删除设备位（二次确认 + 二次验证）。
 * 需要 API（RUN_WORKERS=true）与已导入的数据集（第一个项目、至少一个带底图的空间）。
 * 删除接口由后端车道提供（deviceSlot.delete）；本文件按集成后的契约写。
 */
const identifier = process.env.DEV_ADMIN_IDENTIFIER
const password = process.env.DEV_ADMIN_PASSWORD

interface ProjectLite {
  id: string
}
interface SpaceLite {
  id: string
  name: { zh: string }
  basemap: unknown
}

async function signIn(page: Page): Promise<ProjectLite> {
  const r = await page.request.post('/v1/auth/login', { data: { identifier, password } })
  expect(r.ok(), `登录失败：${r.status()}`).toBe(true)
  const projects = await page.request.get('/v1/projects?limit=1')
  const first = ((await projects.json()).items as ProjectLite[])[0]
  test.skip(!first, '库里没有项目：先导入数据集')
  await page.goto(`/devices?p=${first?.id}`)
  await expect(page.getByTestId('zj-shell')).toBeVisible()
  await expect(page.getByRole('heading', { level: 1, name: '设备' })).toBeVisible()
  return first as ProjectLite
}

async function basemapSpace(page: Page, projectId: string): Promise<SpaceLite> {
  const res = await page.request.get(`/v1/spaces?projectId=${projectId}&limit=100`)
  const items = ((await res.json()).items ?? []) as SpaceLite[]
  const space = items.find((s) => s.basemap)
  test.skip(!space, '第一个项目没有带底图的空间：先跑 @space 或导入数据集')
  return space as SpaceLite
}

/** 界面新建一个设备位（不指定空间、不点位置），关掉激活码弹窗后返回 */
async function createBareSlot(page: Page, name: string) {
  await page.getByRole('button', { name: '新建设备位' }).first().click()
  const dialog = page.getByRole('dialog', { name: '新建设备位' })
  await dialog.getByLabel('名称').fill(name)
  await dialog.getByRole('button', { name: '新建并生成激活码' }).click()
  await expect(page.getByTestId('activation-code')).toBeVisible()
  // 码弹窗未导出/打印时有关闭守卫：点「关闭」后还要再点「仍然关闭」
  const codes = page.getByRole('dialog', { name: '激活码已生成' })
  await codes.getByRole('button', { name: '关闭' }).click()
  const stillClose = codes.getByRole('button', { name: '仍然关闭' })
  if (await stillClose.isVisible().catch(() => false)) await stillClose.click()
  await expect(page.getByTestId('activation-code')).toHaveCount(0)
}

test.describe('真机反馈修复 · 后台 @devices-field', () => {
  test.skip(!identifier || !password, '未配置 DEV_ADMIN_IDENTIFIER / DEV_ADMIN_PASSWORD')
  test.describe.configure({ mode: 'serial' })

  test('未标位置：列表红标 → 详情调整位置 → 保存后标记消失', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.addInitScript(() => localStorage.setItem('zj.motion', 'reduce'))
    const project = await signIn(page)
    const space = await basemapSpace(page, project.id)

    const name = `真机反馈位置 ${Date.now().toString(36)}`
    await createBareSlot(page, name)

    const row = page.getByRole('row').filter({ hasText: name })
    await expect(row.getByText('未标位置')).toBeVisible()

    // 桌面详情面板自动打开新建的这个；保险起见点一行
    await page.getByText(name, { exact: true }).first().click()
    const panel = page.getByRole('complementary', { name: '设备详情' })
    await expect(panel.getByText('未标位置')).toBeVisible()
    // 新建弹窗会自动建议所属空间：有空间无坐标同样是「未标位置」，「去标注」可点
    await expect(panel.getByRole('button', { name: '去标注' })).toBeEnabled()

    await panel.getByRole('button', { name: '调整位置' }).first().click()
    const dialog = page.getByRole('dialog', { name: new RegExp(`调整「${name}」的位置`) })
    await expect(dialog).toBeVisible()
    await dialog.getByRole('combobox', { name: '所属空间' }).click()
    await page.getByRole('option', { name: space.name.zh }).click()
    const picker = dialog.getByRole('button', { name: '在底图上点选终端位置' })
    await expect(picker).toBeVisible()
    await picker.click({ position: { x: 120, y: 80 } })
    await expect(dialog.getByText(/当前点选：底图/)).toBeVisible()
    await dialog.getByRole('button', { name: '保存位置' }).click()

    await expect(page.getByText('已保存并下发终端').first()).toBeVisible()
    await expect(panel.getByText(/底图 \d+, \d+/)).toBeVisible()
    await expect(row.getByText('未标位置')).toHaveCount(0)
  })

  test('认领新建位：选带底图的空间后出现点选位置与朝向', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.addInitScript(() => localStorage.setItem('zj.motion', 'reduce'))
    const project = await signIn(page)
    const space = await basemapSpace(page, project.id)

    await page.getByRole('button', { name: '认领设备码' }).first().click()
    const dialog = page.getByRole('dialog', { name: '认领设备码' })
    await expect(dialog).toBeVisible()
    await dialog.getByRole('tab', { name: '新建设备位' }).click()
    await dialog.getByLabel('名称').fill('认领新建位接线检查')
    const picker = dialog.getByRole('button', { name: '在底图上点选终端位置' })
    if (!(await picker.isVisible().catch(() => false))) {
      await dialog.getByRole('combobox', { name: '所属空间' }).click()
      await page.getByRole('option', { name: space.name.zh }).click()
    }
    await expect(picker).toBeVisible()
    await expect(dialog.getByRole('combobox', { name: '屏幕朝向' })).toBeVisible()
    await picker.click({ position: { x: 100, y: 60 } })
    await expect(dialog.getByRole('button', { name: /终端位置：底图 \d+, \d+/ })).toBeVisible()
    await dialog.getByRole('button', { name: '取消' }).click()
  })

  test('删除设备位：二次确认 → 列表消失', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.addInitScript(() => localStorage.setItem('zj.motion', 'reduce'))
    await signIn(page)

    const name = `真机反馈删除 ${Date.now().toString(36)}`
    await createBareSlot(page, name)
    await page.getByText(name, { exact: true }).first().click()
    const panel = page.getByRole('complementary', { name: '设备详情' })
    await panel.getByRole('button', { name: '删除设备位' }).click()

    const confirm = page.getByRole('dialog', { name: `删除设备位「${name}」？` })
    await expect(confirm).toBeVisible()
    await expect(confirm.getByText(/不再出现在列表里/)).toBeVisible()
    await confirm.getByRole('button', { name: '删除', exact: true }).click()

    await expect(page.getByRole('row').filter({ hasText: name })).toHaveCount(0, {
      timeout: 15_000,
    })
  })
})
