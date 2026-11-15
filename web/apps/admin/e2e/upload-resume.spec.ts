import { spawnSync } from 'node:child_process'
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  rmSync,
  statSync,
  truncateSync,
  writeSync,
} from 'node:fs'
import { join } from 'node:path'
import { expect, type Page, test } from '@playwright/test'

/**
 * 大文件刷新后续传（T34 P1）：260 MB 传到约 40%（第 14 片）时刷新页面 → 上传面板恢复出
 * 「未传完」一条 → 点「接着传」重选同一个文件（先试一个不同文件，应提示「不是同一个文件」）→
 * 从服务端已收到的位置继续，首片 offset > 0 → 传完入库、媒体库出现这条素材。
 *
 * 素材本机 ffmpeg 现场生成：先出 5 秒 H.264 MP4，再在尾部补一个 250 MB 的 free box（MP4 规范里
 * 可忽略的填充块），ffprobe 读起来仍是正常视频，不触发转码。临时文件放仓库外，跑完删除。
 * 需要先起 API（端口 3100）与后台 preview（4173，/v1 代理到 3100）。
 */
const identifier = process.env.DEV_ADMIN_IDENTIFIER
const password = process.env.DEV_ADMIN_PASSWORD
const SCRATCH = '/root/work/scratch/t34-p1-upload-resume'
const TARGET_BYTES = 260 * 1024 * 1024
const CHUNK_BYTES = 8 * 1024 * 1024
/** 第 14 片挂住：前 13 片 = 104 MB，约 40% */
const HOLD_CHUNK = 14

function makeTinyVideo(name: string): string {
  mkdirSync(SCRATCH, { recursive: true })
  const file = join(SCRATCH, `${name}.mp4`)
  const result = spawnSync('ffmpeg', [
    '-hide_banner',
    '-loglevel',
    'error',
    '-y',
    '-f',
    'lavfi',
    '-i',
    'testsrc2=size=640x480:rate=25',
    '-t',
    '5',
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    '-movflags',
    '+faststart',
    file,
  ])
  if (result.status !== 0 || !existsSync(file)) throw new Error(String(result.stderr))
  return file
}

/** 把小视频撑到 260 MB：尾部追加一个 free box，ffprobe 会跳过它 */
function makeBigVideo(name: string): string {
  const file = makeTinyVideo(name)
  const base = statSync(file).size
  const pad = TARGET_BYTES - base
  const header = Buffer.alloc(8)
  header.writeUInt32BE(pad, 0)
  header.write('free', 4, 'ascii')
  const fd = openSync(file, 'r+')
  writeSync(fd, header, 0, header.byteLength, base)
  closeSync(fd)
  truncateSync(file, TARGET_BYTES)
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

test.describe('大文件刷新后续传 @upload', () => {
  test.skip(!identifier || !password, '未配置 DEV_ADMIN_IDENTIFIER / DEV_ADMIN_PASSWORD')

  test('260MB 传到 40% 刷新 → 接着传 → 从断点续传并入库', async ({ page }) => {
    test.setTimeout(420_000)
    const suffix = Math.random().toString(36).slice(2, 7)
    const baseName = `t34-resume-${suffix}`
    const file = makeBigVideo(baseName)
    const other = makeTinyVideo(`${baseName}-other`)
    const fileName = `${baseName}.mp4`
    const projectId = await login(page, 1440, 900)

    // 分片 PUT 的 offset 全记下来；第 HOLD_CHUNK 片挂住，等 reload 把它掐断（这一片不会到服务端）
    const offsets: number[] = []
    let puts = 0
    const gate = { release: () => {} }
    const held = new Promise<void>((resolve) => {
      gate.release = resolve
    })
    await page.route('**/v1/media/uploads/**', async (route) => {
      if (route.request().method() !== 'PUT') return route.continue()
      const offset = Number(new URL(route.request().url()).searchParams.get('offset') ?? 0)
      offsets.push(offset)
      puts += 1
      if (puts === HOLD_CHUNK) {
        await held
        await route.abort().catch(() => {})
        return
      }
      return route.continue()
    })

    try {
      const startedAt = Date.now()
      await page.goto(`/content?p=${projectId}&tab=media`)
      await page.getByTestId('media-upload-input').setInputFiles(file)
      await expect.poll(() => puts, { timeout: 180_000 }).toBeGreaterThanOrEqual(HOLD_CHUNK)

      // 传到 40% 刷新：面板从本地记录恢复成「未传完」
      const reloadAt = Date.now()
      await page.reload()
      gate.release()
      const tray = page.getByTestId('upload-tray')
      await expect(tray).toBeVisible({ timeout: 20_000 })
      await expect(tray.getByText('未传完 1 个')).toBeVisible()
      await expect(tray.getByText(fileName)).toBeVisible()
      await expect(tray.getByRole('button', { name: '接着传' })).toBeVisible()

      // 先选一个不同文件：只提示「不是同一个文件」，一个字节都不传
      const wrongChooser = page.waitForEvent('filechooser')
      await tray.getByRole('button', { name: '接着传' }).click()
      await (await wrongChooser).setFiles(other)
      await expect(tray.getByText('不是同一个文件')).toBeVisible({ timeout: 20_000 })
      const putsAfterWrong = offsets.length

      // 再选同一个文件：从服务端已收到的地方续传（首片 offset ≥ 13 片）
      const chooser = page.waitForEvent('filechooser')
      await tray.getByRole('button', { name: '接着传' }).click()
      await (await chooser).setFiles(file)
      await expect.poll(() => offsets.length, { timeout: 60_000 }).toBeGreaterThan(putsAfterWrong)
      const resumed = offsets.slice(putsAfterWrong)
      expect(resumed[0]).toBeGreaterThanOrEqual(13 * CHUNK_BYTES)
      expect(resumed.every((offset) => offset > 0)).toBe(true)

      // 传完自动收成小条；媒体库里出现这条素材
      await expect(page.getByTestId('upload-tray-pill')).toContainText('已上传 1 个', {
        timeout: 240_000,
      })
      console.log(
        `[t34] 260MB：断点 ${((resumed[0] as number) / 1024 / 1024).toFixed(0)}MB（${(((resumed[0] as number) / TARGET_BYTES) * 100).toFixed(0)}%），` +
          `刷新到传完 ${Date.now() - reloadAt}ms，从开始到传完 ${Date.now() - startedAt}ms`,
      )
      const title = baseName
      await expect(page.getByRole('button', { name: new RegExp(title) }).first()).toBeVisible({
        timeout: 60_000,
      })
      // 本地记录随传完清掉
      const stored = await page.evaluate(() => localStorage.getItem('zj.upload.pending.v1') ?? '')
      expect(stored).not.toContain(fileName)

      // 收尾：删掉这次传上去的素材
      const media = (
        await (await page.request.get(`/v1/projects/${projectId}/media?limit=100`)).json()
      ).items as { id: string; title: string }[]
      for (const item of media.filter((m) => m.title === title))
        await page.request.delete(`/v1/media/${item.id}`, {
          headers: { 'idempotency-key': crypto.randomUUID() },
        })
    } finally {
      await page.unroute('**/v1/media/uploads/**').catch(() => {})
      rmSync(file, { force: true })
      rmSync(other, { force: true })
    }
  })
})
