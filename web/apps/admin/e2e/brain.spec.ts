import { expect, test } from '@playwright/test'

/**
 * 知径智慧导览大脑（B3-4）冒烟 @brain：平台系统页的「运行状态」区块在三档宽度可用，
 * 「立即巡检」能跑完并刷出巡检项。需要 API、数据库与平台超级管理员账号：
 * E2E_PLATFORM_IDENTIFIER / E2E_PLATFORM_PASSWORD（与 platform.spec.ts 共用）。
 */
const identifier = process.env.E2E_PLATFORM_IDENTIFIER
const password = process.env.E2E_PLATFORM_PASSWORD

test.describe('运行状态 @brain', () => {
  test.skip(!identifier || !password, '未配置 E2E_PLATFORM_IDENTIFIER / E2E_PLATFORM_PASSWORD')

  test('登录 → 系统页 → 立即巡检 → 三档宽度都可用', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto('/login')
    await page.getByLabel('手机号或邮箱').fill(identifier as string)
    await page.getByLabel('密码').fill(password as string)
    await page.getByRole('button', { name: '登录' }).click()
    await expect(page).toHaveURL(/\/platform/)

    await page.goto('/platform/system')
    const panel = page.getByRole('region', { name: '知径智慧导览大脑' })
    await expect(panel).toBeVisible()
    await expect(panel.getByRole('heading', { name: '巡检项' })).toBeVisible({ timeout: 30_000 })

    await page.getByRole('button', { name: '立即巡检' }).click()
    await expect(page.getByText('巡检完成')).toBeVisible({ timeout: 30_000 })
    await expect(panel.getByText('后台任务', { exact: true }).first()).toBeVisible()
    await expect(panel.getByText('任务队列', { exact: true }).first()).toBeVisible()

    for (const viewport of [
      { width: 1440, height: 900 },
      { width: 1024, height: 768 },
      { width: 390, height: 844 },
    ]) {
      await page.setViewportSize(viewport)
      await expect(panel).toBeVisible()
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      )
      expect(overflow, `${viewport.width} 宽不应横向溢出`).toBeLessThanOrEqual(0)
    }
  })
})
