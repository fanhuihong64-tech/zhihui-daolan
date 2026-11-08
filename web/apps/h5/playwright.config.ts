import { defineConfig, devices } from '@playwright/test'

/**
 * 扫码带走 H5 端到端（@h5）：构建后在 4473 起 vite preview，/v1 代理到 API（ZJ_API_URL，默认 http://127.0.0.1:3000）。
 * 依赖 API + 数据库里已有一个带路网、已生成发布版本、有设备的项目（CI 里由后台 @routes / @devices / @release 冒烟留下），
 * 以及与 API 同一把设备令牌私钥（DEVICE_TOKEN_PRIVATE_KEY / DEVICE_TOKEN_KID），用来以终端身份生成短链。
 * 没有 Playwright 自带浏览器的机器可用 PW_CHROMIUM_PATH=/usr/bin/chromium。
 */
const CI = Boolean(process.env.CI)
const executablePath = process.env.PW_CHROMIUM_PATH || undefined

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: false,
  forbidOnly: CI,
  retries: CI ? 1 : 0,
  workers: 1,
  reporter: CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  timeout: 60_000,
  use: {
    baseURL: 'http://127.0.0.1:4473',
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    trace: 'retain-on-failure',
    reducedMotion: 'reduce',
  },
  projects: [
    {
      name: 'mobile',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 375, height: 812 },
        deviceScaleFactor: 2,
        isMobile: true,
        hasTouch: true,
        launchOptions: { executablePath },
      },
    },
  ],
  webServer: {
    command: 'pnpm build && pnpm preview',
    url: 'http://127.0.0.1:4473/t/',
    reuseExistingServer: !CI,
    timeout: 180_000,
  },
})
