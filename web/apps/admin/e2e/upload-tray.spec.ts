import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, renameSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, type Page, test } from '@playwright/test'

/**
 * 上传面板（B4-1）三档冒烟：媒体库选一张大照片 → 右下角面板显示压缩与字节进度 →
 * 卡片立刻出现、缩略图后台生成 → 同一文件再传一次走秒传（面板写明「直接用了已有的」）。
 *
 * 素材本机 ffmpeg 生成（testsrc2 + 噪点，4000×3000 的 JPEG 约 6–10 MB），不依赖外部素材。
 * 需要先起 API（PORT=3100）与后台 preview（4173，/v1 代理到 3100），见 web/README.md。
 */
const identifier = process.env.DEV_ADMIN_IDENTIFIER
const password = process.env.DEV_ADMIN_PASSWORD
const VIEWPORTS = [
  { name: '手机 390×844', width: 390, height: 844, touch: true },
  { name: '平板 1024×768', width: 1024, height: 768, touch: true },
  { name: '电脑 1440×900', width: 1440, height: 900, touch: false },
] as const

function makePhoto() {
  const dir = mkdtempSync(join(tmpdir(), 'zj-upload-'))
  const file = join(dir, 't27-big-photo.jpg')
  const r = spawnSync('ffmpeg', [
    '-hide_banner',
    '-loglevel',
    'error',
    '-y',
    '-f',
    'lavfi',
    '-i',
    'testsrc2=s=4000x3000',
    '-vf',
    'noise=alls=42:allf=t',
    '-frames:v',
    '1',
    '-q:v',
    '2',
    file,
  ])
  if (r.status !== 0 || !existsSync(file)) throw new Error(r.stderr.toString())
  return file
}

async function login(page: Page, width: number, height: number) {
  await page.setViewportSize({ width, height })
  await page.addInitScript(() => {
    localStorage.setItem('zj.theme', 'light')
    localStorage.setItem('zj.motion', 'reduce')
  })
  const r = await page.request.post('/v1/auth/login', { data: { identifier, password } })
  expect(r.ok(), `登录失败：${r.status()}`).toBe(true)
  const project = (await (await page.request.get('/v1/projects?limit=1')).json()).items[0] as
    | { id: string }
    | undefined
  test.skip(!project, '库里没有项目：先导入数据集')
  return (project as { id: string }).id
}

test.describe('上传面板 @upload', () => {
  test.skip(!identifier || !password, '未配置 DEV_ADMIN_IDENTIFIER / DEV_ADMIN_PASSWORD')

  for (const viewport of VIEWPORTS) {
    test(`${viewport.name}：大图带进度上传 → 后台出缩略图 → 再传走秒传`, async ({ page }) => {
      test.setTimeout(180_000)
      const photo = makePhoto()
      // 文件名带随机后缀：每轮都是新内容，不会被上一轮留下的同名素材干扰
      const suffix = Math.random().toString(36).slice(2, 7)
      const named = join(dirname(photo), `t27-upload-${suffix}.jpg`)
      renameSync(photo, named)
      const title = `t27-upload-${suffix}`
      const projectId = await login(page, viewport.width, viewport.height)
      await page.goto(`/content?p=${projectId}&tab=media`)
      const input = page.getByTestId('media-upload-input')
      await expect(input).toBeAttached()

      // 第一次上传：面板出现，压缩 + 进度都有；卡片先出现（缩略图还在后台生成）
      await input.setInputFiles(named)
      const tray = page.getByTestId('upload-tray')
      await expect(tray).toBeVisible({ timeout: 20_000 })
      await expect(tray.getByText('保留原图')).toBeVisible()
      // 面板里有这一行的进度条与文件名
      await expect(tray.getByText(`t27-upload-${suffix}.jpg`)).toBeVisible()
      // 传完自动收成小条（不挡右下角操作）
      const pill = page.getByTestId('upload-tray-pill')
      await expect(pill).toContainText('已上传 1 个', { timeout: 120_000 })

      // 卡片立刻在，占位「正在生成缩略图」随后被真图替换
      const card = page.getByRole('button', { name: new RegExp(title) }).first()
      await expect(card).toBeVisible({ timeout: 30_000 })
      await expect(card.locator('[data-thumb-state="loaded"]')).toBeVisible({ timeout: 60_000 })

      // 同一文件再传：秒传命中，一个字节都不重传（面板写明直接用了已有的）
      await input.setInputFiles(named)
      await expect(pill).toContainText('已上传', { timeout: 60_000 })
      await pill.click()
      await expect(
        page
          .getByTestId('upload-tray')
          .getByText(/直接用了已有的/)
          .first(),
      ).toBeVisible({
        timeout: 30_000,
      })

      // 页面不横向溢出
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      )
      expect(overflow).toBeLessThanOrEqual(1)

      // 收尾：删掉这次传上去的素材，别把素材库越跑越大
      const media = (
        await (await page.request.get(`/v1/projects/${projectId}/media?limit=100`)).json()
      ).items as { id: string; title: string }[]
      for (const item of media.filter((m) => m.title === title))
        await page.request.delete(`/v1/media/${item.id}`, {
          headers: { 'idempotency-key': crypto.randomUUID() },
        })
    })
  }
})
