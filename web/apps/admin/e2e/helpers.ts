import { expect, type Page } from '@playwright/test'

export type Theme = 'light' | 'dark'

/**
 * 打开组件预览页并固定截图条件：主题、data-motion="reduce"、字体全部就绪。
 * 设置写进 localStorage，index.html 的内联脚本在首帧前就把属性写到 <html> 上。
 */
export async function openDesign(page: Page, { theme = 'light' as Theme, width = 1440 } = {}) {
  await page.setViewportSize({ width, height: 900 })
  await page.addInitScript((t) => {
    localStorage.setItem('zj.theme', t)
    localStorage.setItem('zj.motion', 'reduce')
  }, theme)
  await page.goto('/_design')
  await expect(page.getByTestId('zj-design-preview')).toBeVisible()
  const html = page.locator('html')
  await expect(html).toHaveAttribute('data-theme', theme)
  await expect(html).toHaveAttribute('data-motion', 'reduce')
  // 中文子集按 unicode-range 懒加载：先显式触发两个字重，再等全部字体就绪
  await page.evaluate(async () => {
    await Promise.all([
      document.fonts.load('400 14px "ZJ Noto Sans SC"', '知径'),
      document.fonts.load('500 14px "ZJ Noto Sans SC"', '知径'),
      document.fonts.load('400 14px Geist', 'A'),
      document.fonts.load('400 14px "Geist Mono"', '0'),
    ])
    await document.fonts.ready
  })
}
