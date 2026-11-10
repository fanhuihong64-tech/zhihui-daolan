import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, type Page, test } from '@playwright/test'
import { PACKAGE_FORMAT_REVISION } from '@zhijing/contract'

/**
 * 点位图片与视频冒烟（@poi-media）：拖入两张图一段短视频 → 视频后台转码 → 调停留秒数与顺序、设封面、写说明 →
 * 时间轴预览（各项秒数与总时长）→ 发布后内容包 pois.json 里有这个点位的 playback。
 *
 * 测试素材全部在本地用 ffmpeg 现场生成：纯色底 + 「测试素材」字样，不用网上或旧平台的素材。
 * 视频故意用 MPEG-4 Part 2 编码（不是 H.264），走一遍后台转码。
 * 最后一步读本地对象存储（STORAGE_DRIVER=fs，web/.data/objects）里的完整包；不是 fs 存储时跳过这一步。
 */
const identifier = process.env.DEV_ADMIN_IDENTIFIER
const password = process.env.DEV_ADMIN_PASSWORD
const SPOT = { zh: '示例图文点', pixel: { x: 360, y: 260 } }
const FONT = '/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc'
const idem = () => ({ 'idempotency-key': crypto.randomUUID() })

function makeAssets() {
  const dir = mkdtempSync(join(tmpdir(), 'zj-poi-media-'))
  const text = (label: string, size: number) =>
    existsSync(FONT)
      ? `drawtext=fontfile=${FONT}:text='${label}':fontsize=${size}:fontcolor=0x3a3a3a:x=(w-tw)/2:y=(h-th)/2`
      : 'null'
  const run = (args: string[]) => {
    const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args])
    if (r.status !== 0) throw new Error(r.stderr.toString())
  }
  // 临时文件名用 ASCII：本机 Chromium 构建经 CDP 设中文名文件会静默丢弃（files 为空、不发 change 事件，
  // 上传根本不发出），图面绘制的「测试素材」字样不受影响。
  const files = {
    one: join(dir, 'test-one.png'),
    two: join(dir, 'test-two.png'),
    clip: join(dir, 'test-clip.mp4'),
  }
  run([
    '-f',
    'lavfi',
    '-i',
    'color=c=0xe6e1d6:s=1280x720',
    '-vf',
    text('测试素材 一', 96),
    '-frames:v',
    '1',
    files.one,
  ])
  run([
    '-f',
    'lavfi',
    '-i',
    'color=c=0xcfd6d9:s=1280x720',
    '-vf',
    text('测试素材 二', 96),
    '-frames:v',
    '1',
    files.two,
  ])
  run([
    '-f',
    'lavfi',
    '-i',
    'color=c=0xd9d2cf:s=640x360:r=15:d=3',
    '-vf',
    text('测试素材 视频', 48),
    '-c:v',
    'mpeg4',
    '-q:v',
    '5',
    files.clip,
  ])
  return files
}

async function setup(page: Page, width = 1440) {
  await page.setViewportSize({ width, height: 900 })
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
  const projectId = project?.id as string
  const spaces = (await (await page.request.get(`/v1/spaces?projectId=${projectId}`)).json())
    .items as { id: string; basemap: unknown }[]
  const spaceId = (spaces.find((s) => s.basemap) ?? spaces[0])?.id as string
  const existing = (
    await (await page.request.get(`/v1/pois?projectId=${projectId}&limit=100`)).json()
  ).items as { id: string; spaceId: string; name: { zh?: string } }[]
  let poi = existing.find((e) => e.name.zh === SPOT.zh)
  if (!poi) {
    const c = await page.request.post('/v1/pois', {
      headers: idem(),
      data: { spaceId, name: { zh: SPOT.zh }, pixel: SPOT.pixel },
    })
    expect(c.ok(), `建点位失败：${c.status()} ${await c.text()}`).toBe(true)
    poi = await c.json()
  }
  const poiId = (poi as { id: string }).id
  await page.request.put(`/v1/pois/${poiId}/texts/zh-Hans`, {
    headers: idem(),
    data: { title: SPOT.zh, summary: '测试文本：用来检查图片与视频播放的点位。' },
  })
  // 从空白开始：清掉之前运行留下的图片视频与播放设置
  const state = await (await page.request.get(`/v1/pois/${poiId}/media`)).json()
  for (const item of state.items as { id: string }[])
    await page.request.delete(`/v1/pois/${poiId}/media/${item.id}`, { headers: idem() })
  await page.request.put(`/v1/pois/${poiId}/playback`, {
    headers: idem(),
    data: { advance: 'auto', imageMs: 6000, narration: 'pause_narration' },
  })
  return { projectId, poiId, spaceId: (poi as { spaceId?: string }).spaceId ?? spaceId }
}

/** 只存储 zip 的本地文件头逐个读（内容包不压缩） */
function readStoredZip(buf: Buffer) {
  const out = new Map<string, Buffer>()
  let at = 0
  while (buf.readUInt32LE(at) === 0x04034b50) {
    const size = buf.readUInt32LE(at + 18)
    const nameLen = buf.readUInt16LE(at + 26)
    const extra = buf.readUInt16LE(at + 28)
    const name = buf.subarray(at + 30, at + 30 + nameLen).toString('utf8')
    const start = at + 30 + nameLen + extra
    out.set(name, buf.subarray(start, start + size))
    at = start + size
  }
  return out
}

test.describe('点位图片与视频 @poi-media', () => {
  test.skip(!identifier || !password, '未配置 DEV_ADMIN_IDENTIFIER / DEV_ADMIN_PASSWORD')
  test.describe.configure({ mode: 'serial' })

  test('拖入两张图一段视频 → 转码 → 调秒数与顺序 → 时间轴 → 发布后内容包带上播放编排', async ({
    page,
  }) => {
    test.setTimeout(240_000)
    const files = makeAssets()
    const { projectId, poiId, spaceId } = await setup(page)
    await page.goto(`/space?p=${projectId}&poi=${poiId}&panel=media`)
    const panel = page.getByTestId('poi-media-panel')
    await expect(panel).toBeVisible({ timeout: 20_000 })

    // 一次放三个文件（与拖入走同一条路）
    await panel.getByTestId('poi-media-file').setInputFiles([files.one, files.two, files.clip])
    const rows = panel.getByTestId('poi-media-item')
    await expect(rows).toHaveCount(3, { timeout: 60_000 })
    await expect(rows.nth(0)).toContainText('封面')
    await expect(rows.nth(2)).toHaveAttribute('data-kind', 'video')
    // MPEG-4 视频后台转成 H.264：进度条消失即转好
    await expect(panel.getByText(/正在转成终端能流畅播放的格式/)).toHaveCount(0, {
      timeout: 90_000,
    })
    await expect(panel.getByText(/转码失败/)).toHaveCount(0)

    // 默认每张 6 秒；第二张改成 9 秒
    const segments = panel.getByTestId('poi-media-segment')
    await expect(segments).toHaveCount(3)
    await expect(segments.nth(0)).toContainText('6 秒')
    const secs = rows.nth(1).getByTestId('poi-media-item-secs')
    await secs.fill('9')
    await secs.press('Enter')
    await expect(segments.nth(1)).toContainText('9 秒', { timeout: 10_000 })
    // 默认停留改 5 秒：第一张跟着变，第二张保持自己的 9 秒
    const def = panel.getByTestId('poi-media-default-secs')
    await def.fill('5')
    await def.press('Enter')
    await expect(segments.nth(0)).toContainText('5 秒', { timeout: 10_000 })
    await expect(segments.nth(1)).toContainText('9 秒')
    // 总时长 = 5 + 9 + 视频 3 秒
    await expect(panel.getByTestId('poi-media-total')).toContainText('17 秒')

    // 视频挪到最前、设为循环；第二张设封面；第二张写中文说明
    await rows.nth(2).getByRole('button', { name: '往前挪' }).click()
    await expect(rows.nth(1)).toHaveAttribute('data-kind', 'video', { timeout: 10_000 })
    await rows.nth(1).getByRole('button', { name: '往前挪' }).click()
    await expect(rows.nth(0)).toHaveAttribute('data-kind', 'video', { timeout: 10_000 })
    await rows.nth(0).getByRole('radio', { name: '循环这一段' }).click()
    await expect(panel.getByText(/会一直重复/)).toBeVisible({ timeout: 10_000 })
    await rows.nth(2).getByRole('button', { name: '设为封面' }).click()
    await expect(rows.nth(2)).toContainText('封面', { timeout: 10_000 })
    await rows
      .nth(2)
      .getByRole('button', { name: /加说明|说明/ })
      .click()
    const caption = rows.nth(2).getByLabel(/简体中文说明/)
    await caption.fill('测试文本：第二张图的说明')
    await caption.press('Enter')
    await expect
      .poll(async () => {
        const s = await (await page.request.get(`/v1/pois/${poiId}/media`)).json()
        return s.items.map((i: { kind: string; dwellMs: number | null; videoEnd: string }) => [
          i.kind,
          i.dwellMs,
          i.videoEnd,
        ])
      })
      .toEqual([
        ['video', null, 'loop'],
        ['image', null, 'next'],
        ['image', 9000, 'next'],
      ])

    // 试播：预览框出现，可以停下
    await panel.getByRole('button', { name: '试播一遍' }).click()
    await expect(panel.getByRole('button', { name: '停止试播' })).toBeVisible()
    await panel.getByRole('button', { name: '停止试播' }).click()

    // 发布前检查：底图没切片时先传仓库里的测试底图（与 @release 同一份），等到没有必须修改的问题
    type Check = { issues: { code: string; severity: string }[] }
    const check = async () =>
      (await (await page.request.get(`/v1/release-checks?projectId=${projectId}`)).json()) as Check
    if ((await check()).issues.some((i) => i.code.startsWith('basemap'))) {
      const upload = await page.request.post(`/v1/spaces/${spaceId}/basemaps`, {
        headers: idem(),
        multipart: {
          file: {
            name: 'space-basemap.png',
            mimeType: 'image/png',
            buffer: readFileSync(join(import.meta.dirname, 'fixtures', 'space-basemap.png')),
          },
        },
      })
      expect(upload.ok(), `上传底图 ${upload.status()}`).toBe(true)
    }
    await expect
      .poll(
        async () =>
          (await check()).issues.filter((i) => i.severity === 'blocker').map((i) => i.code),
        { timeout: 90_000, message: '发布前检查一直有必须修改的问题' },
      )
      .toEqual([])

    // 发布 → 等生成完 → 读完整包里的 pois.json
    const created = await page.request.post('/v1/releases', {
      headers: idem(),
      data: { projectId, notes: '测试文本：图片与视频冒烟' },
    })
    expect(created.ok(), `发布失败：${created.status()} ${await created.text()}`).toBe(true)
    const release = (await created.json()) as { id: string }
    await expect
      .poll(
        async () => (await (await page.request.get(`/v1/releases/${release.id}`)).json()).status,
        {
          timeout: 120_000,
        },
      )
      .toBe('ready')
    const tenants = join(process.cwd(), '..', '..', '.data', 'objects', 't')
    test.skip(!existsSync(tenants), '对象存储不是本地文件（STORAGE_DRIVER=fs）：跳过读包')
    const zipPath = readdirSync(tenants)
      .map((t) => join(tenants, t, 'releases', release.id, 'full.zip'))
      .find((p) => existsSync(p))
    expect(zipPath, '没找到完整包').toBeTruthy()
    const entries = readStoredZip(readFileSync(zipPath as string))
    const manifest = JSON.parse((entries.get('manifest.json') as Buffer).toString('utf8'))
    expect(manifest.formatRevision).toBe(PACKAGE_FORMAT_REVISION)
    const pois = JSON.parse((entries.get('pois.json') as Buffer).toString('utf8')).pois as Array<{
      id: string
      images: { file: string; role: string }[]
      videos: { file: string; format: string }[]
      playback?: {
        advance: string
        imageMs: number
        items: {
          kind: string
          file: string
          durationMs: number | null
          videoEnd?: string | null
          captions?: { lang: string; text: string }[]
        }[]
      }
    }>
    const poi = pois.find((p) => p.id === poiId)
    expect(poi?.playback).toMatchObject({ advance: 'auto', imageMs: 5000 })
    expect(poi?.playback?.items.map((i) => [i.kind, i.durationMs, i.videoEnd ?? null])).toEqual([
      ['video', 3000, 'loop'],
      ['image', 5000, null],
      ['image', 9000, null],
    ])
    expect(poi?.playback?.items[2]?.captions).toEqual([
      { lang: 'zh-Hans', text: '测试文本：第二张图的说明' },
    ])
    // 转好的 H.264 进包；每一项的文件都在包里
    expect(poi?.videos[0]?.format).toBe('mp4')
    for (const item of poi?.playback?.items ?? []) expect(entries.has(item.file)).toBe(true)
    // 旧终端按 images[0] 当头图：封面在第一张
    expect(poi?.images[0]?.role).toBe('cover')
  })
})
