import { expect, type Page, test } from '@playwright/test'

/**
 * 三套主题（浅色 / 深色 / 护眼）与顶栏切换件。
 * - 跟随系统：没有存偏好时按系统深浅解析，写明确的 data-theme
 * - 顶栏一个图标按钮（太阳 / 叶子 / 月）按顺序轮换，不靠文字；记在本机
 * - 减弱动效时图标直接换，不做旋转淡入
 * 顶栏用例需要真实 API（同 @shell）；/_design 用例不需要。
 */

const identifier = process.env.DEV_ADMIN_IDENTIFIER
const password = process.env.DEV_ADMIN_PASSWORD

const PAGE_BG = {
  light: 'rgb(247, 244, 238)', // check-styles-ignore 断言实际计算值，须写字面值
  sepia: 'rgb(240, 232, 214)', // check-styles-ignore 同上
  dark: 'rgb(18, 17, 15)', // check-styles-ignore 同上
} as const

async function openDesign(page: Page) {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/_design')
  await expect(page.getByTestId('zj-design-preview')).toBeVisible()
  await page.evaluate(async () => {
    await document.fonts.ready
  })
}

async function signIn(page: Page) {
  const r = await page.request.post('/v1/auth/login', { data: { identifier, password } })
  expect(r.ok(), `登录失败：${r.status()}`).toBe(true)
  await page.goto('/')
  await expect(page.getByTestId('zj-shell')).toBeVisible()
}

test.describe('主题跟随系统 @theme', () => {
  for (const scheme of ['light', 'dark'] as const) {
    test(`没有本机偏好时按系统 ${scheme} 解析`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme })
      await page.addInitScript((t) => {
        localStorage.removeItem('zj.theme')
        localStorage.setItem('zj.motion', t)
      }, 'reduce')
      await openDesign(page)
      await expect(page.locator('html')).toHaveAttribute('data-theme', scheme)
      await expect(page.locator('body')).toHaveCSS('background-color', PAGE_BG[scheme])
    })
  }
})

test.describe('三套主题的纸面 @theme', () => {
  for (const theme of ['light', 'sepia', 'dark'] as const) {
    test(`${theme}：data-theme、页面底色、无横向溢出`, async ({ page }) => {
      await page.addInitScript((t) => {
        localStorage.setItem('zj.theme', t)
        localStorage.setItem('zj.motion', 'reduce')
      }, theme)
      await openDesign(page)
      const html = page.locator('html')
      await expect(html).toHaveAttribute('data-theme', theme)
      await expect(page.locator('body')).toHaveCSS('background-color', PAGE_BG[theme])
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      )
      expect(overflow).toBeLessThanOrEqual(0)
    })
  }
})

test.describe('顶栏主题切换件 @theme', () => {
  test.skip(!identifier || !password, '未配置 DEV_ADMIN_IDENTIFIER / DEV_ADMIN_PASSWORD')

  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
  })

  test('一按轮换：浅色 → 护眼 → 深色 → 浅色，记在本机', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('zj.theme', 'light'))
    await signIn(page)

    const button = page.getByTestId('zj-theme-switch')
    await expect(button).toBeVisible()
    await expect(button).toHaveAttribute('data-theme-mode', 'light')
    // 只有一个图形，不靠文字：按钮本身没有可见文字
    await expect(button).toHaveText('')

    await button.click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'sepia')
    await expect(button).toHaveAttribute('data-theme-mode', 'sepia')
    await expect(page.locator('body')).toHaveCSS('background-color', PAGE_BG.sepia)

    await button.click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
    await expect(button).toHaveAttribute('data-theme-mode', 'dark')

    await button.click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
    await expect(button).toHaveAttribute('data-theme-mode', 'light')

    // 记在本机：刷新后还是浅色
    await page.reload()
    await expect(page.getByTestId('zj-theme-switch')).toHaveAttribute('data-theme-mode', 'light')
    expect(await page.evaluate(() => localStorage.getItem('zj.theme'))).toBe('light')
  })

  test('跟随系统：系统换深浅，切换件图标与下一档跟着变；再点一下确实换外观', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.addInitScript(() => {
      localStorage.removeItem('zj.theme')
      localStorage.setItem('zj.motion', 'reduce')
    })
    await signIn(page)

    const button = page.getByTestId('zj-theme-switch')
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
    await expect(button).toHaveAttribute('data-theme-mode', 'dark')
    await expect(button).toHaveAttribute('aria-label', '主题：深色，点按切换到浅色')

    // 系统从深色变浅色（傍晚/早晨自动换）：页面与切换件都要跟着走
    await page.emulateMedia({ colorScheme: 'light' })
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
    await expect(button).toHaveAttribute('data-theme-mode', 'light')
    await expect(button).toHaveAttribute('aria-label', '主题：浅色，点按切换到护眼')

    // 从「跟随系统」点一下：必须离开当前外观，不能看着没反应
    await button.click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'sepia')
    await expect(button).toHaveAttribute('data-theme-mode', 'sepia')
    expect(await page.evaluate(() => localStorage.getItem('zj.theme'))).toBe('sepia')
  })

  test('减弱动效时直接换形状，不做旋转淡入', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.addInitScript(() => {
      localStorage.setItem('zj.theme', 'light')
      localStorage.setItem('zj.motion', 'reduce')
    })
    await signIn(page)
    await page.getByTestId('zj-theme-switch').click()
    await expect(page.getByTestId('zj-theme-switch')).toHaveAttribute('data-theme-mode', 'sepia')
    await expect(page.locator('.zj-theme-switch__glyph')).not.toHaveClass(/--turn/)
  })
})

test.describe('切换有短渐变 @theme', () => {
  test.skip(!identifier || !password, '未配置 DEV_ADMIN_IDENTIFIER / DEV_ADMIN_PASSWORD')

  test.use({ reducedMotion: 'no-preference' })

  test('切换时挂颜色过渡类，约 180ms 后清掉', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.addInitScript(() => {
      localStorage.setItem('zj.theme', 'light')
      localStorage.setItem('zj.motion', 'full')
    })
    await signIn(page)
    await expect(page.locator('.zj-theme-switch__glyph')).toHaveClass(/--turn/)
    // 220ms 的类用断言容易错过，用 MutationObserver 记下它到底有没有挂上、挂了多久
    await page.evaluate(() => {
      const html = document.documentElement
      const log = { count: 0, ms: 0, started: 0 }
      ;(window as unknown as { __fade: typeof log }).__fade = log
      new MutationObserver(() => {
        const on = html.classList.contains('zj-theme-fade')
        if (on && !log.started) log.started = performance.now()
        if (!on && log.started) {
          log.count += 1
          log.ms = performance.now() - log.started
          log.started = 0
        }
      }).observe(html, { attributes: true, attributeFilter: ['class'] })
    })
    await page.getByTestId('zj-theme-switch').click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'sepia')
    await expect
      .poll(() =>
        page.evaluate(() => (window as unknown as { __fade: { count: number } }).__fade.count),
      )
      .toBe(1)
    const ms = await page.evaluate(
      () => (window as unknown as { __fade: { ms: number } }).__fade.ms,
    )
    expect(ms).toBeGreaterThan(150)
    expect(ms).toBeLessThan(1000)
  })

  test('减弱动效时直接切，不挂过渡类', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.addInitScript(() => {
      localStorage.setItem('zj.theme', 'light')
      localStorage.setItem('zj.motion', 'reduce')
    })
    await signIn(page)
    await page.evaluate(() => {
      ;(window as unknown as { __fadeCount: number }).__fadeCount = 0
      new MutationObserver(() => {
        if (document.documentElement.classList.contains('zj-theme-fade')) {
          ;(window as unknown as { __fadeCount: number }).__fadeCount += 1
        }
      }).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
    })
    await page.getByTestId('zj-theme-switch').click()
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'sepia')
    await page.waitForTimeout(500)
    expect(
      await page.evaluate(() => (window as unknown as { __fadeCount: number }).__fadeCount),
    ).toBe(0)
  })
})
