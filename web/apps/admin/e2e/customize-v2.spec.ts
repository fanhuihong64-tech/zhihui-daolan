import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'
import { expect, type Page, test } from '@playwright/test'

/**
 * 终端定制 v2（@customize-v2）：按设备位、按设备类型批量、待机播放、项目品牌。
 * 1. 还没激活的设备位单独设一套待机内容 → 发布 → 下发结果写「还没激活，激活后直接生效」→ 列表标「单独设置」→ 复制到另一台；
 * 2. 按设备类型筛选、全选，统一改待机说明并下发；
 * 3. 品牌与素材：上传 Logo，用取色器选品牌色并保存；
 * 4. 「地图自动回中」边输边校验（0 或 5–600）；
 * 5. 375 宽手机下两页都不横向溢出。
 * 素材经接口上传（标题与分类都标「测试素材」，图片由代码生成纯色 PNG）；设备位用中性名「E2E 待机 A/B/C」，可重复执行。
 * 发布要求空间已有底图：库里还没切片时上传 ZJ_BASEMAP_FILE（本地用韶山底图），没设时用 fixtures/space-basemap.png。
 * 设了 SCREENS_DIR 时截图 r3-customize2-*.png。
 */
const identifier = process.env.DEV_ADMIN_IDENTIFIER
const password = process.env.DEV_ADMIN_PASSWORD
const SCREENS = process.env.SCREENS_DIR
const TAG = '测试素材'
/** 取色器里填的品牌色（测试输入值，不是界面样式） */
const BRAND_HEX = '#1F4E79' // check-styles-ignore 测试输入的颜色值
const SLOT_A = 'E2E 待机 A'
const SLOT_B = 'E2E 待机 B'
const SLOT_C = 'E2E 待机 C'
const STANDBY_KEYS = [
  'standby.enabled',
  'standby.idleSeconds',
  'standby.playlist',
  'standby.add',
  'standby.remove',
  'standby.caption',
]

const idem = () => ({ 'idempotency-key': crypto.randomUUID() })

/** 纯色 PNG（RGB，8 位）：测试素材，不用任何真实图片 */
function solidPng(width: number, height: number, [r, g, b]: [number, number, number]) {
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4)
    len.writeUInt32BE(data.length)
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(crc32(body) >>> 0)
    return Buffer.concat([len, body, crc])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8
  ihdr[9] = 2
  const row = Buffer.alloc(1 + width * 3)
  for (let x = 0; x < width; x++) row.set([r, g, b], 1 + x * 3)
  const raw = Buffer.concat(Array.from({ length: height }, () => row))
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
function crc32(buf: Buffer) {
  let c = 0xffffffff
  for (const byte of buf) c = (CRC_TABLE[(c ^ byte) & 0xff] as number) ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

type Slot = { id: string; name: string; deviceTypeId: string | null }
type Ctx = {
  projectId: string
  slots: Record<string, Slot>
  typeA: { id: string; name: string }
}

async function login(page: Page, width: number, height: number) {
  await page.setViewportSize({ width, height })
  await page.addInitScript(() => {
    localStorage.setItem('zj.theme', 'light')
    localStorage.setItem('zj.motion', 'reduce')
  })
  const r = await page.request.post('/v1/auth/login', { data: { identifier, password } })
  expect(r.ok(), `登录失败：${r.status()}`).toBe(true)
  return (await (await page.request.get('/v1/projects?limit=1')).json()).items[0] as
    | { id: string; name: string }
    | undefined
}

/** 素材库里按标题找；没有就上传一张纯色 PNG */
async function ensureMedia(
  page: Page,
  projectId: string,
  title: string,
  rgb: [number, number, number],
  size: [number, number],
) {
  const list = await page.request.get(
    `/v1/projects/${projectId}/media?limit=100&q=${encodeURIComponent(title)}`,
  )
  if (list.ok()) {
    const hit = ((await list.json()).items as { id: string; title: string }[]).find(
      (m) => m.title === title,
    )
    if (hit) return hit.id
  }
  const r = await page.request.post(`/v1/projects/${projectId}/media`, {
    headers: idem(),
    multipart: {
      file: { name: 'test.png', mimeType: 'image/png', buffer: solidPng(size[0], size[1], rgb) },
      title,
      tags: TAG,
    },
  })
  expect(r.ok(), `上传素材：${r.status()} ${await r.text()}`).toBe(true)
  return ((await r.json()) as { id: string }).id
}

/** 发布前检查要底图：空间还没切片就上传一张并等切片完成（与 @device-preview 相同） */
async function ensureBasemap(page: Page, projectId: string) {
  const spaces = async () =>
    (await (await page.request.get(`/v1/spaces?projectId=${projectId}`)).json()).items as {
      id: string
      tiles: unknown
    }[]
  const space = (await spaces())[0]
  if (!space) throw new Error('项目没有空间')
  if (space.tiles) return
  const file =
    process.env.ZJ_BASEMAP_FILE ?? join(import.meta.dirname, 'fixtures', 'space-basemap.png')
  const upload = await page.request.post(`/v1/spaces/${space.id}/basemaps`, {
    headers: idem(),
    multipart: {
      file: {
        name: file.split('/').pop() as string,
        mimeType: file.endsWith('.png') ? 'image/png' : 'image/jpeg',
        buffer: readFileSync(file),
      },
    },
  })
  expect(upload.ok(), `上传底图 ${upload.status()} ${await upload.text()}`).toBe(true)
  await expect
    .poll(async () => Boolean((await spaces())[0]?.tiles), {
      timeout: 120_000,
      message: '底图一直没切片完成',
    })
    .toBe(true)
}

/** 发布前检查还要至少一个点位：新库没有就放一个中性占位点位（「测试文本：」开头，可重复执行） */
async function ensurePoi(page: Page, projectId: string) {
  const check = await (await page.request.get(`/v1/release-checks?projectId=${projectId}`)).json()
  if (!(check.issues as { code: string }[]).some((i) => i.code === 'no_pois')) return
  const space = (
    (await (await page.request.get(`/v1/spaces?projectId=${projectId}`)).json()).items as {
      id: string
      basemap: { width: number; height: number } | null
    }[]
  )[0]
  if (!space?.basemap) throw new Error('空间没有底图')
  const r = await page.request.post('/v1/pois', {
    headers: idem(),
    data: {
      spaceId: space.id,
      name: { zh: '测试文本：定制入口', en: 'Test text: entrance' },
      pixel: {
        x: Math.round(space.basemap.width * 0.42),
        y: Math.round(space.basemap.height * 0.62),
      },
      iconKey: 'ic_poi_entrance',
      intro: { zh: '测试文本：中性占位介绍。' },
    },
  })
  expect(r.ok(), `建点位：${r.status()} ${await r.text()}`).toBe(true)
}

/** 一个项目同时只能生成一个内容包：等上一个版本生成完（ready / failed）再发下一次 */
async function waitReleasesIdle(page: Page, projectId: string) {
  await expect
    .poll(
      async () =>
        (
          (await (await page.request.get(`/v1/releases?projectId=${projectId}&limit=5`)).json())
            .items as { status: string }[]
        ).some((r) => r.status === 'building'),
      { timeout: 90_000, message: '上一个内容包一直在生成' },
    )
    .toBe(false)
}

/** 准备三台还没激活的设备位（A、B 同一类型，C 另一类型）、两张素材，并清掉它们上次留下的单台设置 */
async function prepare(page: Page, projectId: string): Promise<Ctx> {
  await ensureBasemap(page, projectId)
  await ensurePoi(page, projectId)
  const types = (await (await page.request.get(`/v1/device-types?projectId=${projectId}`)).json())
    .items as { id: string; name: string; enabled?: boolean; hidden?: boolean }[]
  const usable = types.filter((t) => t.enabled !== false && !t.hidden)
  expect(usable.length, '平台至少要有两种设备类型').toBeGreaterThanOrEqual(2)
  const [typeA, typeB] = usable as [{ id: string; name: string }, { id: string; name: string }]
  const existing = (
    await (await page.request.get(`/v1/device-slots?projectId=${projectId}&limit=100`)).json()
  ).items as Slot[]
  const want: [string, string][] = [
    [SLOT_A, typeA.id],
    [SLOT_B, typeA.id],
    [SLOT_C, typeB.id],
  ]
  for (const [name, typeId] of want) {
    if (existing.some((s) => s.name === name)) continue
    const r = await page.request.post('/v1/device-slots/batch', {
      headers: idem(),
      data: { projectId, names: [name], deviceTypeId: typeId },
    })
    expect(r.ok(), `建设备位：${r.status()} ${await r.text()}`).toBe(true)
  }
  const all = (
    await (await page.request.get(`/v1/device-slots?projectId=${projectId}&limit=100`)).json()
  ).items as Slot[]
  const slots = Object.fromEntries(
    [SLOT_A, SLOT_B, SLOT_C].map((n) => [n, all.find((s) => s.name === n) as Slot]),
  )
  // 清掉三台上次留下的待机设置（只写草稿，不生成内容包）
  const r = await page.request.post('/v1/customizations/apply-to-slots', {
    headers: idem(),
    data: {
      projectId,
      slotIds: Object.values(slots).map((s) => s.id),
      patch: {},
      reset: STANDBY_KEYS,
      publish: false,
    },
  })
  expect(r.ok(), `复位单台：${r.status()} ${await r.text()}`).toBe(true)
  const o = await (await page.request.get(`/v1/customizations?projectId=${projectId}`)).json()
  for (const s of o.schemes as { id: string; scopeKind: string; scopeId: string; dirty: boolean }[])
    if (s.scopeKind === 'slot' && s.dirty && Object.values(slots).some((x) => x.id === s.scopeId))
      await page.request.post(`/v1/customizations/${s.id}/publish`, {
        headers: idem(),
        data: { notes: 'E2E 复位', deploy: false },
      })
  await ensureMedia(page, projectId, `${TAG} 待机一`, [43, 95, 146], [320, 180])
  await ensureMedia(page, projectId, `${TAG} Logo`, [31, 78, 121], [240, 80])
  await waitReleasesIdle(page, projectId)
  return { projectId, slots, typeA }
}

async function settle(page: Page) {
  await page.evaluate(async () => {
    await document.fonts.ready
  })
}

async function shoot(page: Page, name: string) {
  if (!SCREENS) return
  await settle(page)
  await page.screenshot({ path: `${SCREENS}/r3-customize2-${name}.png` })
}

test.describe('终端定制 v2 @customize-v2', () => {
  test.skip(!identifier || !password, '未配置 DEV_ADMIN_IDENTIFIER / DEV_ADMIN_PASSWORD')
  test.describe.configure({ mode: 'serial' })
  let ctx: Ctx

  test('未激活设备位单独设置待机 → 发布 → 下发结果 → 标「单独设置」→ 复制到另一台', async ({
    page,
  }) => {
    test.setTimeout(270_000)
    const project = await login(page, 1440, 900)
    test.skip(!project, '库里没有项目：先导入数据集')
    ctx = await prepare(page, project?.id as string)
    const a = ctx.slots[SLOT_A] as Slot

    await page.goto(`/customize?scope=slot&id=${a.id}&group=standby`)
    const scope = page.getByTestId('scope-picker')
    await expect(scope.getByText('这台还没激活：现在定好，激活后直接生效')).toBeVisible()
    const form = page.getByTestId('form-standby')
    await expect(form).toBeVisible()
    const enabled = form.getByRole('switch').first()
    if ((await enabled.getAttribute('aria-checked')) !== 'true') await enabled.click()
    await form.getByTestId('standby-mode').getByRole('radio', { name: '这里单独一套' }).click()
    await form.getByRole('button', { name: '从素材库添加' }).click()
    const picker = page.getByTestId('media-picker')
    await picker
      .getByRole('button', { name: `${TAG} 待机一（图片）` })
      .first()
      .click()
    await page.getByTestId('picker-confirm').click()
    await expect(form.getByTestId('standby-timeline').getByRole('listitem')).toHaveCount(1)
    await shoot(page, 'slot-standby')

    await page.getByRole('button', { name: '发布', exact: true }).first().click()
    const publish = page.getByRole('dialog')
    await publish.getByRole('button', { name: '发布', exact: true }).click()
    const delivery = page.getByTestId('delivery')
    await expect(delivery).toBeVisible({ timeout: 60_000 })
    await expect(delivery.getByText('还没激活，激活后直接生效')).toBeVisible()
    await expect(delivery.getByText(SLOT_A)).toBeVisible()
    await shoot(page, 'delivery')
    await page.getByRole('button', { name: '知道了' }).click()

    const row = page.getByTestId('slot-list').locator(`li[data-slot="${SLOT_A}"]`)
    await expect(row.getByText('单独设置')).toBeVisible()

    await scope.getByRole('button', { name: '待机内容复制到其他台' }).click()
    const copy = page.getByRole('dialog')
    await copy.getByRole('checkbox', { name: SLOT_B }).click()
    await waitReleasesIdle(page, ctx.projectId)
    await page.getByTestId('copy-confirm').click()
    await expect(page.getByTestId('delivery')).toBeVisible({ timeout: 60_000 })
    await expect(page.getByRole('dialog').getByText('已把待机内容复制到 1 台')).toBeVisible()
    await page.getByRole('button', { name: '知道了' }).click()
    await expect(
      page.getByTestId('slot-list').locator(`li[data-slot="${SLOT_B}"]`).getByText('单独设置'),
    ).toBeVisible()
  })

  test('按设备类型筛选、全选，统一改待机说明并下发', async ({ page }) => {
    test.setTimeout(120_000)
    await login(page, 1440, 900)
    await page.goto('/customize?scope=slot&group=standby')
    const list = page.getByTestId('slot-list')
    await list.getByRole('combobox', { name: '按设备类型筛选' }).click()
    await page.getByRole('option', { name: new RegExp(`^${ctx.typeA.name}`) }).click()
    await expect(list.locator(`li[data-slot="${SLOT_C}"]`)).toHaveCount(0)
    await list.getByRole('checkbox', { name: /^全选 \d+ 台$/ }).click()
    await expect(page.getByTestId('batch-notice')).toBeVisible()
    const n = Number(
      (await page.getByTestId('batch-notice').textContent())?.match(/统一设置 (\d+) 台/)?.[1],
    )
    expect(n).toBeGreaterThanOrEqual(2)
    const caption = page.getByTestId('form-standby').getByPlaceholder('轻触屏幕开始导览')
    await caption.fill('测试文本：统一待机说明')
    await caption.blur()
    await shoot(page, 'batch')
    await waitReleasesIdle(page, ctx.projectId)
    await page.getByRole('button', { name: `应用到 ${n} 台并下发` }).click()
    await page.getByRole('dialog').getByRole('button', { name: '发布', exact: true }).click()
    await expect(page.getByTestId('delivery')).toBeVisible({ timeout: 60_000 })
    await expect(page.getByRole('dialog').getByText(`已应用到 ${n} 台`)).toBeVisible()
    await page.getByRole('button', { name: '知道了' }).click()

    // 两台都写进了说明，其余单台设置（A 的单独待机内容）保留
    const o = await (await page.request.get(`/v1/customizations?projectId=${ctx.projectId}`)).json()
    for (const name of [SLOT_A, SLOT_B]) {
      const s = (
        o.schemes as { scopeKind: string; scopeId: string; draft: Record<string, unknown> }[]
      ).find((x) => x.scopeKind === 'slot' && x.scopeId === ctx.slots[name]?.id)
      expect(s?.draft['standby.caption']).toBe('测试文本：统一待机说明')
      expect(s?.draft['standby.playlist']).toBeTruthy()
    }
  })

  test('上传 Logo，取色器选品牌色并保存', async ({ page }) => {
    test.setTimeout(90_000)
    await login(page, 1440, 900)
    // 同一个库反复跑：先把品牌色清回「没设」，否则取色后值没变，保存按钮一直是灰的
    const current = await (await page.request.get(`/v1/projects/${ctx.projectId}/brand`)).json()
    const reset = await page.request.put(`/v1/projects/${ctx.projectId}/brand`, {
      data: { brandColor: null, welcome: current.welcome, expectedVersion: current.version },
    })
    expect(reset.ok()).toBe(true)
    await page.goto('/customize?tab=brand')
    const slot = page.getByTestId('logo-horizontalLight')
    await slot.getByRole('button', { name: /上传或选图|换一张/ }).click()
    await page
      .getByTestId('media-picker')
      .getByRole('button', { name: `${TAG} Logo（图片）` })
      .first()
      .click()
    await page.getByTestId('picker-confirm').click()
    await expect(slot.getByRole('img')).toBeVisible({ timeout: 30_000 })

    await page.getByTestId('color-picker-trigger').click()
    const picker = page.getByTestId('color-picker')
    await expect(picker).toBeVisible()
    const sv = picker.getByTestId('color-sv')
    const box = await sv.boundingBox()
    if (box) await page.mouse.click(box.x + box.width * 0.8, box.y + box.height * 0.7)
    await picker.getByTestId('color-hex').fill(BRAND_HEX)
    await expect(picker.getByTestId('color-contrast')).toBeVisible()
    await shoot(page, 'color-picker')
    await picker.getByTestId('color-apply').click()
    await page.getByRole('button', { name: '保存品牌色与欢迎语' }).click()
    await expect
      .poll(
        async () =>
          (await (await page.request.get(`/v1/projects/${ctx.projectId}/brand`)).json()).brandColor,
      )
      .toBe(BRAND_HEX)
    await shoot(page, 'brand')
  })

  test('地图自动回中：边输边提示「0 关闭，或 5–600 秒」，与终端同一范围', async ({ page }) => {
    test.setTimeout(60_000)
    await login(page, 1440, 900)
    await page.goto('/customize?group=schedule')
    await expect(page.getByTestId('form-schedule')).toBeVisible()
    const row = page.locator('[data-field="idle.recenterSeconds"]')
    const input = row.getByRole('textbox')
    // 不提交（不失焦、不回车）也立刻提示；改成合法值提示消失
    for (const bad of ['3', '601']) {
      await input.fill(bad)
      await expect(input).toHaveAttribute('aria-invalid', 'true')
      await expect(row.getByRole('alert')).toHaveText(
        '地图自动回中：填 0 表示关闭，或填 5–600 之间的秒数',
      )
    }
    if (SCREENS) {
      await settle(page)
      await row.screenshot({ path: `${SCREENS}/r3-r3polish-recenter-invalid.png` })
    }
    for (const ok of ['0', '5', '600']) {
      await input.fill(ok)
      await expect(input).not.toHaveAttribute('aria-invalid', 'true')
      await expect(row.getByRole('alert')).toHaveCount(0)
    }
  })

  test('375 宽手机：设备位与品牌页都不横向溢出', async ({ page }) => {
    test.setTimeout(60_000)
    await login(page, 375, 812)
    const overflow = () =>
      page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    await page.goto(`/customize?scope=slot&id=${ctx.slots[SLOT_A]?.id}&group=standby`)
    await expect(page.getByTestId('form-standby')).toBeVisible()
    await settle(page)
    expect(await overflow()).toBeLessThanOrEqual(0)
    await shoot(page, 'mobile')
    await page.goto('/customize?tab=brand')
    await expect(page.getByTestId('brand-panel')).toBeVisible()
    await settle(page)
    expect(await overflow()).toBeLessThanOrEqual(0)
  })
})
