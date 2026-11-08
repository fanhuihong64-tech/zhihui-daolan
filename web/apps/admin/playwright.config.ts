import { defineConfig, devices } from '@playwright/test'

/**
 * 端到端：/_design 视觉回归（375 / 820 / 1440 × 浅 / 深）与键盘可达性冒烟。
 *
 * 基线只在 CI（ubuntu x64 + Playwright 自带 Chromium）上生成与比较：不同 CPU 架构、不同 Chromium 构建的
 * 字体栅格化有像素级差异，本地（如 aarch64）截图不能当基线。更新基线见 web/README.md「视觉回归」。
 * 本地只跑键盘冒烟：pnpm test:e2e --grep @a11y；没有 Playwright 自带浏览器的机器（Chrome for Testing 不出
 * linux-arm64）可用 PW_CHROMIUM_PATH=/usr/bin/chromium 指向系统 Chromium。
 */
const CI = Boolean(process.env.CI)
const executablePath = process.env.PW_CHROMIUM_PATH || undefined
// 本机多个分支同时跑时可换端口（PW_PORT），先自己起好 preview，这里复用
const PORT = process.env.PW_PORT || '4173'

export default defineConfig({
  testDir: 'e2e',
  // 基线不带平台后缀：只认 CI 生成的那一份
  snapshotPathTemplate: '{testDir}/__screenshots__/{arg}{ext}',
  fullyParallel: true,
  forbidOnly: CI,
  retries: CI ? 1 : 0,
  workers: CI ? 2 : 1,
  reporter: CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  timeout: 60_000,
  expect: {
    toHaveScreenshot: {
      animations: 'disabled',
      caret: 'hide',
      scale: 'css',
      // 抗锯齿的零星像素差异；版式、颜色的改动远大于这个阈值
      maxDiffPixelRatio: 0.002,
    },
  },
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    locale: 'zh-CN',
    timezoneId: 'Asia/Shanghai',
    trace: 'retain-on-failure',
    reducedMotion: 'reduce',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], launchOptions: { executablePath } },
    },
  ],
  webServer: {
    command: 'pnpm build:design && pnpm preview:design',
    url: `http://127.0.0.1:${PORT}/_design`,
    reuseExistingServer: !CI,
    timeout: 180_000,
  },
})
