import { expect, type Page, test } from '@playwright/test'

/**
 * 阶段一返工冒烟（@rework）：待办跳转按行过滤（R02/R03）、编辑页大屏实时预览（R01）、
 * 类型管理三档不溢出（R21）、导入向导五步与模板下载（R31/R16）。
 * 需要真实 API + 已有点位的项目（CI 先导入数据集并跑过 @space 落点，或本地同理）。
 */
const identifier = process.env.DEV_ADMIN_IDENTIFIER
const password = process.env.DEV_ADMIN_PASSWORD

async function openProject(page: Page, width: number, height: number) {
  await page.setViewportSize({ width, height })
  await page.addInitScript(() => {
    localStorage.setItem('zj.theme', 'light')
    localStorage.setItem('zj.motion', 'reduce')
  })
  const r = await page.request.post('/v1/auth/login', { data: { identifier, password } })
  expect(r.ok(), `登录失败：${r.status()}`).toBe(true)
  const projects = await page.request.get('/v1/projects?limit=1')
  const first = (await projects.json()).items[0]
  test.skip(!first, '库里没有项目：先导入数据集')
  return first.id as string
}

test.describe('阶段一返工 @rework', () => {
  test('R02 待办跳转：概览点「缺照片」→ 空间页带 todo=photo 且行数等于待办计数', async ({
    page,
  }) => {
    const projectId = await openProject(page, 1440, 900)
    await page.goto(`/?p=${projectId}`)
    const item = page.locator('[data-todo="photo"]')
    await expect(item).toBeVisible()
    const text = (await item.textContent()) ?? ''
    const count = Number(text.match(/\d+/)?.[0] ?? '0')
    expect(count).toBeGreaterThan(0)
    await item.click()
    await expect(page).toHaveURL(/todo=photo/)
    await expect(page.getByText('只看缺照片的点位')).toBeVisible()
    const rows = page.getByRole('list', { name: '点位列表' }).getByRole('button')
    await expect(rows).toHaveCount(count)
  })

  test('R03 同页点击待办即过滤：空间页内点待办，URL 与横幅当场变化', async ({ page }) => {
    const projectId = await openProject(page, 1440, 900)
    await page.goto(`/space?p=${projectId}`)
    await expect(page.getByTestId('zj-shell')).toBeVisible()
    const item = page.locator('[data-todo="photo"]')
    await expect(item).toBeVisible()
    await item.click()
    await expect(page).toHaveURL(/todo=photo/)
    await expect(page.getByText('只看缺照片的点位')).toBeVisible()
  })

  test('R01 实时预览：改名称后 1 秒内预览出现新文字（不保存）', async ({ page }) => {
    const projectId = await openProject(page, 1440, 900)
    await page.goto(`/space?p=${projectId}`)
    await expect(page.getByTestId('zj-shell')).toBeVisible()
    const firstPoi = page.getByRole('list', { name: '点位列表' }).getByRole('button').first()
    await expect(firstPoi).toBeVisible()
    await firstPoi.click()
    const preview = page.getByTestId('poi-live-preview')
    await expect(preview).toBeVisible()
    const form = page.getByRole('form', { name: '点位属性' })
    await expect(form).toBeVisible()
    // 名称以表单输入框为准（列表按钮文字还拼了编号，不能当原名）
    const original = await form.getByLabel('名称').inputValue()
    await form.getByLabel('名称').fill(`${original}·改`)
    await expect(page.getByTestId('poi-preview-title')).toHaveText(`${original}·改`, {
      timeout: 1000,
    })
    // 复原名称并保存，避免影响其他用例
    await form.getByLabel('名称').fill(original)
    await form.getByRole('button', { name: '保存' }).click()
  })

  test('R21 类型管理：打开弹窗逐行显示；390 无横向溢出', async ({ page }) => {
    const projectId = await openProject(page, 1440, 900)
    await page.goto(`/space?p=${projectId}`)
    await expect(page.getByTestId('zj-shell')).toBeVisible()
    await page.getByRole('button', { name: '管理点位类型' }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    await expect(dialog.locator('input[value="景点"]')).toBeVisible()
    await expect(dialog.locator('input[value="卫生间"]')).toBeVisible()
    await page.keyboard.press('Escape')
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(`/space?p=${projectId}`)
    await expect(page.getByTestId('zj-shell')).toBeVisible()
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    )
    expect(overflow).toBe(0)
  })

  test('R31/R16 导入向导：五步齐全，标准模板可下载', async ({ page }) => {
    const projectId = await openProject(page, 1440, 900)
    await page.goto(`/content?p=${projectId}`)
    await expect(page.getByTestId('zj-shell')).toBeVisible()
    await page.getByRole('tab', { name: '导入介绍表' }).click()
    const steps = page.getByRole('list', { name: '导入步骤' }).getByRole('listitem')
    await expect(steps).toHaveCount(5)
    for (const label of ['上传', '认值', '核对', '落位', '完成'])
      await expect(page.getByRole('list', { name: '导入步骤' })).toContainText(label)
    const downloadPromise = page.waitForEvent('download')
    await page.getByRole('button', { name: '下载标准模板' }).click()
    const download = await downloadPromise
    // 无头 Chromium 对 blob 下载的 suggestedFilename 固定回退为 download，
    // 文件名本身由接口返回并在 api 测试里断言；这里验下载到的确实是 xlsx（PK 头）
    const path = await download.path()
    expect(path).toBeTruthy()
    const { readFile } = await import('node:fs/promises')
    const bytes = await readFile(path as string)
    expect(bytes.length).toBeGreaterThan(1000)
    expect(bytes.subarray(0, 2).toString('latin1')).toBe('PK')
  })
})
