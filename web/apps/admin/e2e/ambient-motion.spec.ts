import { expect, type Page, test } from '@playwright/test'

/**
 * 微动效（三·②）在真实浏览器里的最终值：/_design 页不需要登录，按钮与数据表都在。
 * - 完整动效：按钮松手 200ms、表格行位移 200ms（按下档 120ms 写在 active: 变体上）；
 * - 减弱动效（应用内 reduce 或系统 prefers-reduced-motion）：过渡为 none，直接切换；
 * - 应用里强制「完整」时压过系统偏好（与 tokens.css 的 :root:not([data-motion="full"]) 同口径）。
 */

async function openDesign(page: Page, motion: 'reduce' | 'full' | 'system') {
  await page.addInitScript((m) => {
    localStorage.setItem('zj.theme', 'light')
    localStorage.setItem('zj.motion', m)
  }, motion)
  await page.goto('/_design')
  await expect(page.getByTestId('zj-design-preview')).toBeVisible()
}

const saveButton = (page: Page) => page.getByRole('button', { name: '保存' }).first()

const firstRow = (page: Page) => page.locator('.zj-table__row').first()

test.describe('微动效 @motion', () => {
  test('完整：按钮松手 200ms、表格行位移 200ms', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await openDesign(page, 'full')
    await expect(page.locator('html')).toHaveAttribute('data-motion', 'full')

    const btn = saveButton(page)
    await expect(btn).toHaveClass(/zj-btn/)
    const btnDuration = await btn.evaluate((el) =>
      getComputedStyle(el).transitionDuration.split(',')[0]?.trim(),
    )
    expect(btnDuration).toBe('0.2s')

    const row = firstRow(page)
    await expect(row).toHaveClass(/zj-table__row/)
    const rowDuration = await row.evaluate((el) =>
      getComputedStyle(el).transitionDuration.split(',')[0]?.trim(),
    )
    expect(rowDuration).toBe('0.2s')
    const rowProps = await row.evaluate((el) => getComputedStyle(el).transitionProperty)
    expect(rowProps).not.toContain('all')
  })

  test('减弱：应用内 reduce 时按钮与表格行都直接切换', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await openDesign(page, 'reduce')
    await expect(page.locator('html')).toHaveAttribute('data-motion', 'reduce')

    for (const locator of [saveButton(page), firstRow(page)]) {
      expect(await locator.evaluate((el) => getComputedStyle(el).transitionProperty)).toBe('none')
    }
    expect(await firstRow(page).evaluate((el) => getComputedStyle(el).animationName)).not.toBe(
      'zj-row-out',
    )
  })

  test('减弱：系统 prefers-reduced-motion 也直接切换（未强制完整时）', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await openDesign(page, 'system')
    await expect(page.locator('html')).toHaveAttribute('data-motion', 'reduce')
    expect(await saveButton(page).evaluate((el) => getComputedStyle(el).transitionProperty)).toBe(
      'none',
    )
    expect(await firstRow(page).evaluate((el) => getComputedStyle(el).transitionProperty)).toBe(
      'none',
    )
  })

  test('应用里强制完整时压过系统偏好', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await openDesign(page, 'full')
    await expect(page.locator('html')).toHaveAttribute('data-motion', 'full')
    expect(
      await saveButton(page).evaluate((el) =>
        getComputedStyle(el).transitionDuration.split(',')[0]?.trim(),
      ),
    ).toBe('0.2s')
  })
})
