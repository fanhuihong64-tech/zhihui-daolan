import { expect, type Page, test } from '@playwright/test'

/**
 * 设备类型与自动命名冒烟（@device-types）：新建设备位先选类型，名称按平台命名规则自动生成；
 * 同类型再建一个，序号接着上一个编。需要 API、数据库里至少一个项目（CI 导入端到端测试数据集）。
 */
const identifier = process.env.DEV_ADMIN_IDENTIFIER
const password = process.env.DEV_ADMIN_PASSWORD

async function openDevices(page: Page) {
  const r = await page.request.post('/v1/auth/login', { data: { identifier, password } })
  expect(r.ok(), `登录失败：${r.status()}`).toBe(true)
  const projects = await page.request.get('/v1/projects?limit=1')
  const first = (await projects.json()).items[0]
  test.skip(!first, '库里没有项目：先导入数据集')
  await page.goto(`/devices?p=${first.id}`)
  await expect(page.getByRole('heading', { level: 1, name: '设备' })).toBeVisible()
}

/** 打开抽屉、选类型，等自动命名出结果，返回建议名与序号 */
async function suggest(page: Page, typeName: string) {
  await page.getByRole('button', { name: '新建设备位' }).first().click()
  const sheet = page.getByRole('dialog', { name: '新建设备位' })
  await sheet.getByRole('radio', { name: new RegExp(typeName) }).click()
  await expect(sheet.getByRole('radio', { name: new RegExp(typeName) })).toHaveAttribute(
    'aria-checked',
    'true',
  )
  const input = sheet.getByTestId('zj-slot-name')
  await expect(input).toHaveValue(new RegExp(`${typeName}-\\d{2,}$`))
  const name = await input.inputValue()
  return { sheet, name, seq: Number(name.match(/(\d+)$/)?.[1]) }
}

test.describe('设备类型与自动命名 @device-types', () => {
  test.skip(!identifier || !password, '未配置 DEV_ADMIN_IDENTIFIER / DEV_ADMIN_PASSWORD')
  test.describe.configure({ mode: 'serial' })

  test('选类型自动命名；同类型再建，序号续号', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.addInitScript(() => localStorage.setItem('zj.motion', 'reduce'))
    await openDevices(page)

    const first = await suggest(page, '信息发布屏')
    expect(first.seq).toBeGreaterThan(0)
    await first.sheet.getByRole('button', { name: '新建并生成激活码' }).click()
    await expect(page.getByTestId('activation-code')).toBeVisible()
    // 激活码只显示这一次：先复制再关
    await page.getByRole('button', { name: '复制' }).click()
    await page.getByRole('button', { name: '完成' }).click()
    await expect(page.getByTestId('activation-code')).toHaveCount(0)
    await expect(page.getByRole('row').filter({ hasText: first.name })).toBeVisible()

    const second = await suggest(page, '信息发布屏')
    expect(second.seq).toBe(first.seq + 1)
    expect(second.name.replace(/\d+$/, '')).toBe(first.name.replace(/\d+$/, ''))

    // 换一种类型，名称里的类型跟着变
    await second.sheet.getByRole('radio', { name: /互动查询机/ }).click()
    await expect(second.sheet.getByTestId('zj-slot-name')).toHaveValue(/互动查询机-\d{2,}$/)
    await second.sheet.getByRole('button', { name: '取消' }).click()
  })
})
