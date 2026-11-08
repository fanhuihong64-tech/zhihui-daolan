import { expect, type Page, test } from '@playwright/test'

/**
 * 终端定制冒烟（@customize）：项目层改主题 → 预览跟着变、来源标成「本层设置」→ 恢复继承 →
 * 再改并改闲置时长 → 保存草稿 → 切横屏 → 看差异发布（不生成内容包）→ 设备组层看到「来自项目」→
 * ⌘K 带来的设置填进草稿。手机宽度下同一页可用。
 * 用库里第一个项目（导入的演示数据集）；设备组用中性名「E2E 室内组」，由本测试经接口建一次，可重复执行。
 * 设了 SCREENS_DIR 时把 PC 与手机各截一张图存进去。
 */
const identifier = process.env.DEV_ADMIN_IDENTIFIER
const password = process.env.DEV_ADMIN_PASSWORD
const SCREENS = process.env.SCREENS_DIR
const GROUP = 'E2E 室内组'

const idem = () => ({ 'idempotency-key': crypto.randomUUID() })

type Scheme = {
  id: string
  scopeKind: string
  scopeId: string | null
  dirty: boolean
  publishedVersion: number
  draft: Record<string, unknown>
}
type Overview = { schemes: Scheme[]; groups: { id: string; name: string }[] }

async function login(page: Page, width: number, height: number) {
  await page.setViewportSize({ width, height })
  await page.addInitScript(() => {
    localStorage.setItem('zj.theme', 'light')
    localStorage.setItem('zj.motion', 'reduce')
  })
  const r = await page.request.post('/v1/auth/login', { data: { identifier, password } })
  expect(r.ok(), `登录失败：${r.status()}`).toBe(true)
  const project = (await (await page.request.get('/v1/projects?limit=1')).json()).items[0] as
    | { id: string; name: string }
    | undefined
  return project
}

async function overview(page: Page, projectId: string): Promise<Overview> {
  const r = await page.request.get(`/v1/customizations?projectId=${projectId}`)
  expect(r.ok(), `总览：${r.status()}`).toBe(true)
  return (await r.json()) as Overview
}

async function fontsReady(page: Page) {
  await page.evaluate(async () => {
    await document.fonts.ready
  })
}

test.describe('终端定制 @customize', () => {
  test.skip(!identifier || !password, '未配置 DEV_ADMIN_IDENTIFIER / DEV_ADMIN_PASSWORD')
  test.describe.configure({ mode: 'serial' })

  test('改主题看预览 → 恢复继承 → 保存 → 发布 → 设备组继承 → ⌘K 填草稿', async ({ page }) => {
    test.setTimeout(120_000)
    const project = await login(page, 1440, 900)
    test.skip(!project, '库里没有项目：先导入数据集')
    const projectId = project?.id as string

    // 从平台默认开始：项目层上次留下的覆盖清空、模板去掉，定稿一版（不生成内容包）
    const before = await overview(page, projectId)
    const projectScheme = before.schemes.find((s) => s.scopeKind === 'project')
    if (projectScheme && (projectScheme.publishedVersion > 0 || projectScheme.dirty)) {
      const saved = await page.request.put('/v1/customizations', {
        headers: idem(),
        data: { projectId, scopeKind: 'project', templateId: null, patch: {} },
      })
      expect(saved.ok(), `清空草稿：${saved.status()} ${await saved.text()}`).toBe(true)
      const id = ((await saved.json()) as Scheme).id
      const r = await page.request.post(`/v1/customizations/${id}/publish`, {
        headers: idem(),
        data: { notes: 'E2E 复位', deploy: false },
      })
      expect(r.ok(), `复位发布：${r.status()} ${await r.text()}`).toBe(true)
    }
    if (!before.groups.some((g) => g.name === GROUP)) {
      const r = await page.request.post('/v1/device-groups', {
        headers: idem(),
        data: { projectId, name: GROUP, deviceIds: [] },
      })
      expect(r.ok(), `建设备组：${r.status()} ${await r.text()}`).toBe(true)
    }

    await page.goto(`/customize?p=${projectId}`)
    await expect(page.getByTestId('customize-page')).toBeVisible()
    await expect(page.getByRole('heading', { level: 1, name: '终端定制' })).toBeVisible()
    const preview = page.getByTestId('term-preview')
    await expect(preview).toBeVisible()
    await expect(page.getByTestId('term-here')).toHaveText('您在这里')
    await expect(page.getByRole('navigation').getByRole('link', { name: '终端定制' })).toBeVisible()

    // 主题：选和当前相反的一套，预览立刻切换，来源变成「本层设置」
    const themeRow = page.locator('[data-field="theme.mode"]')
    // 平台默认是黛蓝深色（不在按时段切换），改成墨白浅色
    const current = 'dark'
    const target = 'light'
    await expect(preview).toHaveAttribute('data-term-theme', current)
    await themeRow.getByRole('radio', { name: '墨白浅色' }).click()
    await expect(preview).toHaveAttribute('data-term-theme', target)
    await expect(themeRow).toHaveAttribute('data-source', 'own')
    await expect(themeRow.getByTestId('source-own')).toHaveText('本层设置')
    await expect(page.getByText('有未保存的修改')).toBeVisible()

    // 恢复继承：回到上层的值与来源
    await themeRow.getByRole('button', { name: '主题恢复继承' }).click()
    await expect(preview).toHaveAttribute('data-term-theme', current)
    await expect(themeRow.getByTestId('source-inherit')).toContainText('来自')

    // 再改一次，并在「计划」里把无操作回首页改成 90 秒
    await themeRow.getByRole('radio', { name: '墨白浅色' }).click()
    await page.getByRole('tab', { name: /计划/ }).click()
    const idle = page.locator('[data-field="idle.homeSeconds"]')
    const idleInput = idle.getByRole('textbox')
    const idleTarget = '90'
    await idleInput.fill(idleTarget)
    await idleInput.press('Enter')
    await expect(idle).toHaveAttribute('data-source', 'own')
    // 分组标签上计数本层改了几项
    await expect(page.getByRole('tab', { name: /计划/ })).toContainText('1')

    // 保存草稿：库里的草稿就是这两项
    await page.getByRole('button', { name: '保存草稿' }).click()
    await expect(page.getByText('草稿已保存').first()).toBeVisible()
    await expect(page.getByText('草稿未发布')).toBeVisible()
    const saved = (await overview(page, projectId)).schemes.find((s) => s.scopeKind === 'project')
    expect(saved?.draft['theme.mode']).toBe(target)
    expect(saved?.draft['idle.homeSeconds']).toBe(Number(idleTarget))

    // 横屏预览
    await page.getByTestId('preview-orientation').getByRole('radio', { name: /横屏/ }).click()
    await expect(preview).toHaveAttribute('data-term-orient', 'landscape')
    await page.getByTestId('preview-orientation').getByRole('radio', { name: /竖屏/ }).click()
    await expect(preview).toHaveAttribute('data-term-orient', 'portrait')

    if (SCREENS) {
      await page.getByRole('tab', { name: /主题/ }).click()
      await fontsReady(page)
      await page.screenshot({ path: `${SCREENS}/customize-pc.png` })
    }

    // 发布：差异里有这两项；不勾生成内容包
    const publishedBefore = saved?.publishedVersion ?? 0
    await page.getByRole('button', { name: '发布', exact: true }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    await expect(dialog.getByTestId('publish-diff')).toContainText('主题')
    await expect(dialog.getByTestId('publish-diff')).toContainText('无操作回首页')
    await dialog.getByRole('textbox', { name: '发布说明' }).fill('E2E 测试发布')
    await dialog.getByRole('checkbox').click()
    await dialog.getByRole('button', { name: '发布', exact: true }).click()
    await expect(page.getByText(`定制已发布 v${publishedBefore + 1}`).first()).toBeVisible()
    await expect(page.getByText(`已发布 v${publishedBefore + 1}`).first()).toBeVisible()
    const published = (await overview(page, projectId)).schemes.find(
      (s) => s.scopeKind === 'project',
    )
    expect(published?.publishedVersion).toBe(publishedBefore + 1)
    expect(published?.dirty).toBe(false)

    // 设备组层：主题来自项目
    await page.getByTestId('scope-kind').getByRole('radio', { name: '设备组' }).click()
    await page.getByRole('combobox', { name: '选择设备组' }).click()
    await page.getByRole('option', { name: new RegExp(GROUP) }).click()
    await page.getByRole('tab', { name: /主题/ }).click()
    await expect(
      page.locator('[data-field="theme.mode"]').getByTestId('source-inherit'),
    ).toHaveText('来自项目')
    await expect(page.getByRole('list', { name: '覆盖层级' }).locator('[aria-current]')).toHaveText(
      '设备组',
    )

    // ⌘K 带来的设置：打开后填进项目层草稿并提示（路由把字符串参数再按 JSON 编码一层，这里照样拼）
    const set = encodeURIComponent(JSON.stringify(JSON.stringify({ 'theme.fontScale': 'large' })))
    await page.goto(`/customize?p=${projectId}&set=${set}`)
    await expect(page.getByTestId('set-notice')).toContainText('字体档')
    await expect(page.locator('[data-field="theme.fontScale"]')).toHaveAttribute(
      'data-source',
      'own',
    )
    await expect(page).not.toHaveURL(/set=/)
  })

  test('手机宽度可用：预览缩小、分组可横向切换', async ({ page }) => {
    const project = await login(page, 375, 812)
    test.skip(!project, '库里没有项目：先导入数据集')
    await page.goto(`/customize?p=${project?.id}`)
    await expect(page.getByTestId('customize-page')).toBeVisible()
    const wrap = page.getByTestId('term-preview-wrap')
    await expect(page.getByTestId('term-preview')).toBeVisible()
    const box = await wrap.boundingBox()
    expect(box?.width ?? 0).toBeLessThanOrEqual(375)
    // 页面本身不横向溢出
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    )
    expect(overflow).toBeLessThanOrEqual(0)
    await page.getByRole('tab', { name: /AI 向导/ }).click()
    await expect(page.getByTestId('form-guide')).toBeVisible()
    if (SCREENS) {
      await page.getByRole('tab', { name: /主题/ }).click()
      await page.getByRole('heading', { level: 1, name: '终端定制' }).scrollIntoViewIfNeeded()
      await fontsReady(page)
      await page.screenshot({ path: `${SCREENS}/customize-mobile.png` })
    }
  })
})
