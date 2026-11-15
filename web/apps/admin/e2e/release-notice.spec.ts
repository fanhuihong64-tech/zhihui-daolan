import { join } from 'node:path'
import { expect, type Page, test } from '@playwright/test'

/**
 * B3-5 下发即通知：下发页的四档人话进度与计数行。
 * 服务端真实流转由 api/test/release-notice.pg.test.ts 覆盖；这里只验页面把
 * 「未轮到 / 待送达 / 已通知 / 下载中 / 已应用」如实画出来，并留三档截图。
 * 账号密码来自 DEV_ADMIN_IDENTIFIER / DEV_ADMIN_PASSWORD；SCREENS_DIR 设了才落图。
 */
const identifier = process.env.DEV_ADMIN_IDENTIFIER
const password = process.env.DEV_ADMIN_PASSWORD
const SCREENS = process.env.SCREENS_DIR
const ROLLOUT = '019a0000-0000-7000-8000-0000000000f5'

const at = (s: string) => `2026-11-13T08:00:${s}.000Z`
const target = (
  deviceId: string,
  deviceName: string,
  batch: number,
  status: string,
  extra: Record<string, unknown> = {},
) => ({
  deviceId,
  deviceName,
  online: true,
  batch,
  status,
  progress: 0,
  bytes: 0,
  total: 0,
  via: null,
  errorCode: null,
  errorMessage: null,
  attempts: 1,
  deliveredAt: null,
  notifiedAt: null,
  noticeShownAt: null,
  updatedAt: at('02'),
  ...extra,
})

const rollout = {
  id: ROLLOUT,
  projectId: '01a1d3f7-6eba-7a32-8e5a-00cf042bad5f',
  releaseId: '01a1d3f9-9f2e-7049-883a-8267e0925b5e',
  releaseSeq: 1,
  kind: 'deploy',
  targetKind: 'all',
  targetGroupId: null,
  targetDeviceId: null,
  targetLabel: '全部设备',
  strategy: 'staged',
  scheduledAt: null,
  batchPercent: 60,
  failureThreshold: 20,
  switchWhen: 'idle',
  maxBytesPerSecond: null,
  status: 'running',
  pausedReason: null,
  currentBatch: 0,
  batches: 2,
  createdAt: at('00'),
  createdBy: null,
  createdByName: 'T23 验收',
  completedAt: null,
  counts: {
    total: 6,
    pending: 2,
    inFlight: 3,
    active: 1,
    failed: 0,
    cancelled: 0,
    notified: 1,
    downloading: 1,
    waiting: 0,
  },
}

const detail = {
  ...rollout,
  targets: [
    target('01', '东门导览屏', 0, 'queued', {
      deliveredAt: at('03'),
      notifiedAt: at('04'),
      noticeShownAt: at('05'),
    }),
    target('02', '北门导览屏', 0, 'downloading', {
      deliveredAt: at('03'),
      notifiedAt: at('04'),
      progress: 31,
      via: 'full',
      bytes: 31000,
      total: 100000,
    }),
    target('03', '南门导览屏', 0, 'active', {
      deliveredAt: at('03'),
      notifiedAt: at('04'),
      progress: 100,
      via: 'full',
    }),
    target('04', '后场导览屏', 0, 'queued', { online: false }),
    target('05', '游客中心大屏', 1, 'pending'),
    target('06', '西门导览屏', 1, 'pending'),
  ],
}

async function openRelease(page: Page, width: number, height: number) {
  await page.setViewportSize({ width, height })
  await page.addInitScript(() => {
    localStorage.setItem('zj.theme', 'light')
    localStorage.setItem('zj.motion', 'reduce')
  })
  const r = await page.request.post('/v1/auth/login', { data: { identifier, password } })
  expect(r.ok(), `登录失败：${r.status()}`).toBe(true)
  await page.route('**/v1/rollouts?*', (route) => route.fulfill({ json: { items: [rollout] } }))
  await page.route(`**/v1/rollouts/${ROLLOUT}`, (route) => route.fulfill({ json: detail }))
  await page.goto(`/release?rollout=${ROLLOUT}`)
  await expect(page.getByTestId('rollout-counts')).toBeVisible({ timeout: 30_000 })
}

test.describe('下发即通知 @release-notice', () => {
  test.skip(!identifier || !password, '未配置 DEV_ADMIN_IDENTIFIER / DEV_ADMIN_PASSWORD')

  for (const [name, width, height] of [
    ['390x844', 390, 844],
    ['1024x768', 1024, 768],
    ['1440x900', 1440, 900],
  ] as const) {
    test(`四档进度与计数行 · ${name}`, async ({ page }) => {
      await openRelease(page, width, height)
      const counts = page.getByTestId('rollout-counts')
      await expect(counts).toContainText('已通知')
      await expect(counts).toContainText('下载中')
      await expect(counts).toContainText('已应用')
      await expect(counts).toContainText('共')
      const table = page.getByRole('grid', { name: '每台设备的同步进度' })
      await expect(table.getByText('已通知', { exact: true })).toBeVisible()
      await expect(table.getByText('下载中', { exact: true }).first()).toBeVisible()
      await expect(table.getByText('待送达', { exact: true })).toBeVisible()
      await expect(table.getByText('已应用', { exact: true })).toBeVisible()
      await expect(table.getByText('未轮到', { exact: true }).first()).toBeVisible()
      if (SCREENS) {
        await page.screenshot({
          path: join(SCREENS, `b3-5-release-${name}.png`),
          fullPage: false,
        })
      }
    })
  }
})
