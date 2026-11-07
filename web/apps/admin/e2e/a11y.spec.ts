import { expect, test } from '@playwright/test'
import { openDesign } from './helpers.ts'

/** 当前焦点元素的无障碍名称（aria-label / 文字） */
async function focusedName(page: import('@playwright/test').Page) {
  return page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null
    if (!el || el === document.body) return ''
    return (el.getAttribute('aria-label') || el.textContent || '').trim()
  })
}

test.describe('键盘可达性冒烟 @a11y', () => {
  test.beforeEach(async ({ page }) => {
    await openDesign(page)
  })

  test('Tab 顺序：返回 → 主题 → 动效 → 目录', async ({ page }) => {
    const names: string[] = []
    for (let i = 0; i < 4; i++) {
      await page.keyboard.press('Tab')
      names.push(await focusedName(page))
    }
    expect(names[0]).toBe('返回首页')
    expect(names[1]).toBe('浅色')
    expect(names[2]).toContain('动效')
    expect(names[3]).toBe('色板')
    // 焦点环可见（墨色 2px 轮廓）
    const outline = await page.evaluate(
      () => getComputedStyle(document.activeElement as Element).outlineStyle,
    )
    expect(outline).not.toBe('none')
  })

  test('⌘K / Ctrl+K 打开命令面板，输入过滤，Esc 关闭', async ({ page }) => {
    await page.keyboard.press('ControlOrMeta+k')
    const dialog = page.getByRole('dialog', { name: '命令面板' })
    await expect(dialog).toBeVisible()
    await expect(page.getByRole('combobox', { name: '搜索命令' })).toBeFocused()
    await page.keyboard.type('sljq')
    await expect(page.getByRole('option')).toHaveCount(1)
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
  })

  test('对话框：Enter 打开，焦点在框内，Esc 关闭并还焦点', async ({ page }) => {
    const trigger = page.getByRole('button', { name: '对话框' })
    await trigger.focus()
    await page.keyboard.press('Enter')
    const dialog = page.getByRole('dialog', { name: '删除 B2-东出口？' })
    await expect(dialog).toBeVisible()
    expect(await dialog.evaluate((d) => d.contains(document.activeElement))).toBe(true)
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await expect(trigger).toBeFocused()
  })

  test('菜单：Enter 打开，↓ 移动，Esc 关闭', async ({ page }) => {
    const trigger = page.getByRole('button', { name: '菜单' })
    await trigger.focus()
    await page.keyboard.press('Enter')
    const menu = page.getByRole('menu', { name: '点位操作' })
    await expect(menu).toBeVisible()
    await page.keyboard.press('ArrowDown')
    await expect(page.getByRole('menuitem', { name: /复制点位/ })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(menu).toBeHidden()
    await expect(trigger).toBeFocused()
  })

  test('表格：↓ 移动当前行，Enter 打开属性面板，Esc 关闭', async ({ page }) => {
    const grid = page.getByRole('grid', { name: '设备列表' })
    await grid.focus()
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    const sheet = page.getByRole('dialog', { name: 'B2-西出口' })
    await expect(sheet).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(sheet).toBeHidden()
    await expect(grid).toBeFocused()
  })
})
