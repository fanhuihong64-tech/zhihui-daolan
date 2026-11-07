import { expect, test } from '@playwright/test'
import { openDesign, type Theme } from './helpers.ts'

const WIDTHS = [375, 820, 1440] as const
const THEMES: Theme[] = ['light', 'dark']

test.describe('视觉回归 /_design @visual', () => {
  for (const width of WIDTHS) {
    for (const theme of THEMES) {
      test(`${width} ${theme}`, async ({ page }) => {
        await openDesign(page, { theme, width })
        // 不应出现横向滚动（验收 4a）
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        )
        expect(overflow).toBeLessThanOrEqual(0)
        await expect(page).toHaveScreenshot(`design-${width}-${theme}.png`, { fullPage: true })
      })
    }
  }
})
