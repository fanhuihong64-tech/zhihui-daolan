import { type ChildProcess, spawn } from 'node:child_process'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, type Page, test } from '@playwright/test'

const ADMIN_DIR = fileURLToPath(new URL('.', import.meta.url))
const WEB_ROOT = join(ADMIN_DIR, '../../..')

/**
 * 第七件「真机反馈修复」后台侧（@devices-field）：
 * 未标位置红标 + 去标注/调整位置、认领新建位时选空间点位置、删除设备位（二次确认 + 二次验证）。
 * 需要 API（RUN_WORKERS=true）与已导入的数据集（第一个项目、至少一个带底图的空间）。
 * 删除接口由后端车道提供（deviceSlot.delete）；本文件按集成后的契约写。
 */
const identifier = process.env.DEV_ADMIN_IDENTIFIER
const password = process.env.DEV_ADMIN_PASSWORD

interface ProjectLite {
  id: string
}
interface SpaceLite {
  id: string
  name: { zh: string }
  basemap: unknown
}

async function signIn(page: Page): Promise<ProjectLite> {
  const r = await page.request.post('/v1/auth/login', { data: { identifier, password } })
  expect(r.ok(), `登录失败：${r.status()}`).toBe(true)
  const projects = await page.request.get('/v1/projects?limit=1')
  const first = ((await projects.json()).items as ProjectLite[])[0]
  test.skip(!first, '库里没有项目：先导入数据集')
  await page.goto(`/devices?p=${first?.id}`)
  await expect(page.getByTestId('zj-shell')).toBeVisible()
  await expect(page.getByRole('heading', { level: 1, name: '设备' })).toBeVisible()
  return first as ProjectLite
}

async function basemapSpace(page: Page, projectId: string): Promise<SpaceLite> {
  const res = await page.request.get(`/v1/spaces?projectId=${projectId}&limit=100`)
  const items = ((await res.json()).items ?? []) as SpaceLite[]
  const space = items.find((s) => s.basemap)
  test.skip(!space, '第一个项目没有带底图的空间：先跑 @space 或导入数据集')
  return space as SpaceLite
}

/** 界面新建一个设备位（不指定空间、不点位置），关掉激活码弹窗后返回 */
async function createBareSlot(page: Page, name: string) {
  await page.getByRole('button', { name: '新建设备位' }).first().click()
  const dialog = page.getByRole('dialog', { name: '新建设备位' })
  await dialog.getByLabel('名称').fill(name)
  await dialog.getByRole('button', { name: '新建并生成激活码' }).click()
  await expect(page.getByTestId('activation-code')).toBeVisible()
  // 码弹窗未导出/打印时有关闭守卫：点「关闭」后还要再点「仍然关闭」
  const codes = page.getByRole('dialog', { name: '激活码已生成' })
  await codes.getByRole('button', { name: '关闭' }).click()
  const stillClose = codes.getByRole('button', { name: '仍然关闭' })
  if (await stillClose.isVisible().catch(() => false)) await stillClose.click()
  await expect(page.getByTestId('activation-code')).toHaveCount(0)
}

test.describe('真机反馈修复 · 后台 @devices-field', () => {
  test.skip(!identifier || !password, '未配置 DEV_ADMIN_IDENTIFIER / DEV_ADMIN_PASSWORD')
  test.describe.configure({ mode: 'serial' })

  test('未标位置：列表红标 → 详情调整位置 → 保存后标记消失', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.addInitScript(() => localStorage.setItem('zj.motion', 'reduce'))
    const project = await signIn(page)
    const space = await basemapSpace(page, project.id)

    const name = `真机反馈位置 ${Date.now().toString(36)}`
    await createBareSlot(page, name)

    const row = await searchRow(page, name)
    await expect(row.getByText('未标位置')).toBeVisible()

    // 桌面详情面板自动打开新建的这个；保险起见点一行
    await page.getByText(name, { exact: true }).first().click()
    const panel = page.getByRole('complementary', { name: '设备详情' })
    await expect(panel.getByText('未标位置')).toBeVisible()
    // 新建弹窗会自动建议所属空间：有空间无坐标同样是「未标位置」，「去标注」可点
    await expect(panel.getByRole('button', { name: '去标注' })).toBeEnabled()

    await panel.getByRole('button', { name: '调整位置' }).first().click()
    const dialog = page.getByRole('dialog', { name: new RegExp(`调整「${name}」的位置`) })
    await expect(dialog).toBeVisible()
    await dialog.getByRole('combobox', { name: '所属空间' }).click()
    await page.getByRole('option', { name: space.name.zh }).click()
    const picker = dialog.getByRole('button', { name: '在底图上点选终端位置' })
    await expect(picker).toBeVisible()
    await picker.click({ position: { x: 120, y: 80 } })
    await expect(dialog.getByText(/当前点选：底图/)).toBeVisible()
    await dialog.getByRole('button', { name: '保存位置' }).click()

    await expect(page.getByText('已保存并下发终端').first()).toBeVisible()
    await expect(panel.getByText(/底图 \d+, \d+/)).toBeVisible()
    await expect(row.getByText('未标位置')).toHaveCount(0)
  })

  test('认领新建位：选带底图的空间后出现点选位置与朝向', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.addInitScript(() => localStorage.setItem('zj.motion', 'reduce'))
    const project = await signIn(page)
    const space = await basemapSpace(page, project.id)

    await page.getByRole('button', { name: '认领设备码' }).first().click()
    const dialog = page.getByRole('dialog', { name: '认领设备码' })
    await expect(dialog).toBeVisible()
    await dialog.getByRole('tab', { name: '新建设备位' }).click()
    await dialog.getByLabel('名称').fill('认领新建位接线检查')
    const picker = dialog.getByRole('button', { name: '在底图上点选终端位置' })
    if (!(await picker.isVisible().catch(() => false))) {
      await dialog.getByRole('combobox', { name: '所属空间' }).click()
      await page.getByRole('option', { name: space.name.zh }).click()
    }
    await expect(picker).toBeVisible()
    await expect(dialog.getByRole('combobox', { name: '屏幕朝向' })).toBeVisible()
    await picker.click({ position: { x: 100, y: 60 } })
    await expect(dialog.getByRole('button', { name: /终端位置：底图 \d+, \d+/ })).toBeVisible()
    await dialog.getByRole('button', { name: '取消' }).click()
  })

  test('删除设备位：二次确认 → 列表消失', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.addInitScript(() => localStorage.setItem('zj.motion', 'reduce'))
    await signIn(page)

    const name = `真机反馈删除 ${Date.now().toString(36)}`
    await createBareSlot(page, name)
    await searchRow(page, name)
    await page.getByText(name, { exact: true }).first().click()
    const panel = page.getByRole('complementary', { name: '设备详情' })
    await panel.getByRole('button', { name: '删除设备位' }).click()

    const confirm = page.getByRole('dialog', { name: `删除设备位「${name}」？` })
    await expect(confirm).toBeVisible()
    await expect(confirm.getByText(/不再出现在列表里/)).toBeVisible()
    await confirm.getByRole('button', { name: '删除', exact: true }).click()

    await expect(page.getByRole('row').filter({ hasText: name })).toHaveCount(0, {
      timeout: 15_000,
    })
  })
})

/* ── R3 返工补测：删除设备 / 重新激活 / 拖动改位下发 / 配置三态 / 瓦片缓存头 ──
   需要网关在跑（地址读 GATEWAY_URL，与 device-sim 同一约定）+ device-sim；激活与下发走 API，界面断言落在列表与详情。 */

interface SlotLite {
  id: string
  name: string
  currentDeviceId: string | null
  position: { pixel: { x: number; y: number }; floor: number } | null
  version: number
}
interface DeviceLite {
  id: string
  slotId: string | null
  status: string
  lifecycle: string
  configStatus: string | null
  position: { pixel: { x: number; y: number }; floor: number } | null
  desiredConfig: { volume?: number | null; brightness?: number | null } | null
}

/** 网关地址与 device-sim、devices.spec 同一约定：GATEWAY_URL（WS），未设时默认本机 8080 */
const GATEWAY_URL = process.env.GATEWAY_URL ?? 'ws://127.0.0.1:8080/v1/device/connect'

async function gatewayUp(): Promise<boolean> {
  try {
    // 健康检查是 HTTP：由 WS 地址推导（ws→http、wss→https，路径换 /healthz）
    const u = new URL(GATEWAY_URL)
    u.protocol = u.protocol === 'wss:' ? 'https:' : 'http:'
    u.pathname = '/healthz'
    u.search = ''
    const r = await fetch(u)
    return r.ok
  } catch {
    return false
  }
}

const sims: ChildProcess[] = []
/** 每个 sim 的输出与退出状态：激活失败时 sim 直接退出，输出是唯一的诊断证据，必须留着 */
const simState = new Map<ChildProcess, { buf: string; exited: boolean }>()
function startSim(code: string): ChildProcess {
  const sim = spawn('node', ['tools/device-sim/main.ts', '--code', code, '--serve'], {
    cwd: WEB_ROOT,
    env: process.env,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const st = { buf: '', exited: false }
  sim.stdout?.on('data', (d) => {
    st.buf += String(d)
  })
  sim.stderr?.on('data', (d) => {
    st.buf += String(d)
  })
  sim.on('exit', () => {
    st.exited = true
  })
  simState.set(sim, st)
  sims.push(sim)
  return sim
}
function stopSim(sim: ChildProcess) {
  sim.kill('SIGTERM')
  const i = sims.indexOf(sim)
  if (i >= 0) sims.splice(i, 1)
}

/** API 直建设备位（可带空间与位置），返回设备位与明文激活码 */
async function apiCreateSlot(
  page: Page,
  projectId: string,
  name: string,
  extra: { spaceId?: string; position?: { pixel: { x: number; y: number }; floor: number } } = {},
): Promise<{ slot: SlotLite; code: string }> {
  const res = await page.request.post('/v1/device-slots', {
    data: { projectId, name, ...extra },
  })
  expect(res.ok(), `建设备位失败：${res.status()} ${await res.text()}`).toBe(true)
  const json = (await res.json()) as { slot: SlotLite; activationCode: { code: string } }
  return { slot: json.slot, code: json.activationCode.code }
}

async function getSlot(page: Page, slotId: string): Promise<SlotLite> {
  const res = await page.request.get(`/v1/device-slots/${slotId}`)
  expect(res.ok(), `查设备位失败：${res.status()}`).toBe(true)
  return (await res.json()) as SlotLite
}

async function getDevice(page: Page, deviceId: string): Promise<DeviceLite> {
  const res = await page.request.get(`/v1/devices/${deviceId}`)
  expect(res.ok(), `查设备失败：${res.status()}`).toBe(true)
  return (await res.json()) as DeviceLite
}

interface DeviceContent {
  current: string | null
  currentSeq: number | null
  desired: { contentHash: string } | null
  upToDate: boolean | null
}

/** 后台口径的设备内容版本：desired.contentHash 已含设备层覆盖目标（见 api contentStatus） */
async function getDeviceContent(page: Page, deviceId: string): Promise<DeviceContent> {
  const res = await page.request.get(`/v1/devices/${deviceId}/content`)
  expect(res.ok(), `查设备内容版本失败：${res.status()}`).toBe(true)
  return (await res.json()) as DeviceContent
}

interface ReleaseLite {
  id: string
  seq: number
  status: string
  contentHash: string
}

interface CommandLite {
  id: string
  kind: string
  status: string
  result: { contentHash?: string } | null
}

async function listCommands(page: Page, deviceId: string): Promise<CommandLite[]> {
  const res = await page.request.get(`/v1/devices/${deviceId}/commands?limit=50`)
  expect(res.ok(), `查指令列表失败：${res.status()}`).toBe(true)
  return ((await res.json()).items ?? []) as CommandLite[]
}

/**
 * 发布前置（G1）：CI 数据集点位数为 0，CI 顺序里本套排在 @space 前面，全新库里一个
 * 可发布点位都没有时 POST /v1/releases 直接 422 RELEASE_CHECK_FAILED（no_pois），
 * 本套不能指望别的套先把点位建好。先查发布前检查：报 no_pois 才在本用例的切片
 * 空间里补一个点位（落在底图内、状态 active，即满足发布检查的纳入条件），
 * 再等检查无 blocker 才往下走（与 release.spec 的自备点位同款做法）。
 * 补的点位记下 id，本 describe 块 afterAll 删除——不许给后面的套留计数尾巴。
 */
/** 本套自备的发布点位 id：R3 块跑完在 afterAll 里删掉（见下方说明） */
let publishPoiId: string | null = null

async function ensurePublishablePoi(page: Page, projectId: string, spaceId: string): Promise<void> {
  type Check = { issues: { code: string; severity: string }[] }
  const getCheck = async (): Promise<Check> => {
    const res = await page.request.get(`/v1/release-checks?projectId=${projectId}`)
    expect(res.ok(), `发布前检查查询失败：${res.status()}`).toBe(true)
    return (await res.json()) as Check
  }
  const first = await getCheck()
  if (first.issues.some((i) => i.code === 'no_pois')) {
    const made = await page.request.post('/v1/pois', {
      headers: { 'idempotency-key': `r3-3-poi-${Date.now()}` },
      data: {
        spaceId,
        name: { zh: `返工拖动改位发布点位 ${Date.now().toString(36)}` },
        pixel: { x: 40, y: 40 },
      },
    })
    expect(made.ok(), `补建可发布点位失败：${made.status()} ${await made.text()}`).toBe(true)
    publishPoiId = ((await made.json()) as { id: string }).id
  }
  await expect
    .poll(
      async () =>
        (await getCheck()).issues.filter((i) => i.severity === 'blocker').map((i) => i.code),
      { timeout: 90_000, message: '发布前检查一直有必须修改的问题' },
    )
    .toEqual([])
}

/** 发布一版并单台下发给 deviceId，等终端用 updateContent 回执证明持有发布版哈希后返回该哈希 */
async function publishAndAwaitDevice(
  page: Page,
  projectId: string,
  deviceId: string,
): Promise<{ desiredHash: string }> {
  const before = await page.request.get(`/v1/releases?projectId=${projectId}&limit=1`)
  const beforeSeq = (((await before.json()).items ?? []) as ReleaseLite[])[0]?.seq ?? 0
  const res = await page.request.post('/v1/releases', {
    data: { projectId, notes: '返工拖动改位：哈希断言前置发布' },
  })
  expect(res.ok(), `发布失败：${res.status()} ${await res.text()}`).toBe(true)
  let release: ReleaseLite | undefined
  await expect
    .poll(
      async () => {
        const list = await page.request.get(`/v1/releases?projectId=${projectId}&limit=1`)
        release = (((await list.json()).items ?? []) as ReleaseLite[])[0]
        return release && release.seq > beforeSeq ? release.status : 'none'
      },
      { timeout: 120_000, message: '发布未就绪' },
    )
    .toBe('ready')
  const rollout = await page.request.post('/v1/rollouts', {
    data: {
      releaseId: (release as ReleaseLite).id,
      targetKind: 'device',
      targetDeviceId: deviceId,
    },
  })
  expect(rollout.ok(), `下发失败：${rollout.status()} ${await rollout.text()}`).toBe(true)
  // 收敛证据用终端回执，不用后台 /content 的 upToDate：device-sim 心跳的 contentVersion
  // 只有「v<序号>」不带哈希，upToDate 对 sim 恒为 null（真机心跳带哈希才有值）。
  // updateContent 的 succeeded 回执带 result.contentHash——下载、验签、包内哈希校验、切换
  // 全过了才有这条回执；哈希对不齐（HASH_MISMATCH）在校验步直接回 failed。
  const hash = (release as ReleaseLite).contentHash
  await expect
    .poll(
      async () => {
        const mine = (await listCommands(page, deviceId)).filter((c) => c.kind === 'updateContent')
        if (mine.some((c) => c.status === 'failed')) return 'failed'
        return mine.some((c) => c.status === 'succeeded' && c.result?.contentHash === hash)
          ? 'ok'
          : 'waiting'
      },
      { timeout: 180_000, message: '终端未用回执证明持有发布版哈希' },
    )
    .toBe('ok')
  return { desiredHash: hash }
}

/**
 * 列表是虚拟滚动（只渲染视口内的行）：同库重跑攒下几十个设备位后，
 * 新建的那行排在窗口外、DOM 里根本没有，按名字找行必然落空。
 * 先用页内搜索按唯一名过滤到只剩这一行，再做行断言（CI 全新库行数少时无差别）。
 */
async function searchRow(page: Page, name: string) {
  await page.getByLabel('搜索设备').fill(name)
  const row = page.getByRole('row').filter({ hasText: name })
  await expect(row).toHaveCount(1, { timeout: 15_000 })
  return row
}

async function postCommand(
  page: Page,
  deviceId: string,
  kind: string,
  params: Record<string, unknown>,
  ttlSeconds?: number,
) {
  const res = await page.request.post(`/v1/devices/${deviceId}/commands`, {
    data: { kind, params, ...(ttlSeconds ? { ttlSeconds } : {}) },
  })
  expect(res.ok(), `下发 ${kind} 失败：${res.status()} ${await res.text()}`).toBe(true)
}

/** 二次验证弹窗（删除设备等敏感操作）：出现就输登录密码确认，没出现直接返回 */
async function passStepUp(page: Page) {
  const dialog = page.getByRole('dialog', { name: '确认是你本人' })
  const shown = await dialog
    .waitFor({ state: 'visible', timeout: 4_000 })
    .then(() => true)
    .catch(() => false)
  if (!shown) return
  await dialog.getByLabel('登录密码').fill(password as string)
  await dialog.getByRole('button', { name: '确认' }).click()
  await expect(dialog).toHaveCount(0)
}

/**
 * 起 sim 并等它绑定到设备位，返回绑上的 sim 与设备 id（accept 可指定认哪台设备，
 * 重新激活场景要认新设备、不能把还挂在位上的旧设备当成绑定成功）。
 *
 * 为什么要带退避重启（同库重跑/CI 连跑的根因，2026-11-10 实证定版）：
 * 设备激活有按 IP 的固定窗口限流（20 次 / 600 秒，api 的 DEVICE_LIMITS.activatePerIp），
 * 而 CI 与本地 e2e 的浏览器、全部 sim 都同源 127.0.0.1——@devices 步里 devices 3 台 +
 * devices-batch 4 台 + 本套一遍 7 台 = 14 次，紧接着同库第二遍会在第 21 次激活被拒：
 * sim 在 activate 步收到 429 直接退出、设备位永不绑定，旧写法只能等 45 秒超时假红。
 * 限流是安全设计不能绕、更不能改产品迁就测试；正解是识别「sim 已退出且未绑定」，
 * 按退避节奏用同一激活码重启（码在成功激活前不消耗、限流也在业务之前拦截），
 * 等窗口恢复后自然绑上。正常路径（没撞限流）行为不变：sim 不退出、一次绑上。
 */
async function startSimBound(
  page: Page,
  slotId: string,
  code: string,
  accept: (deviceId: string) => boolean = (id) => id !== '',
): Promise<{ sim: ChildProcess; deviceId: string }> {
  const deadline = Date.now() + 900_000
  const backoff = [5_000, 20_000, 60_000, 120_000, 240_000]
  let sim = startSim(code)
  let restarts = 0
  for (;;) {
    const bound = (await getSlot(page, slotId)).currentDeviceId ?? ''
    if (bound && accept(bound)) return { sim, deviceId: bound }
    const st = simState.get(sim)
    if (st?.exited) {
      if (Date.now() > deadline)
        throw new Error(
          `模拟终端反复启动仍未绑定到设备位，最后一次 sim 输出：\n${st.buf.slice(-2000)}`,
        )
      const wait = backoff[Math.min(restarts, backoff.length - 1)] as number
      restarts += 1
      await page.waitForTimeout(wait)
      sim = startSim(code)
      continue
    }
    if (Date.now() > deadline)
      throw new Error(`模拟终端未在期限内绑定到设备位，sim 输出：\n${st?.buf.slice(-2000) ?? ''}`)
    await page.waitForTimeout(1_000)
  }
}

const BASEMAP_PNG = join(ADMIN_DIR, 'fixtures', 'space-basemap.png')

interface TiledSpace {
  id: string
  tiles: { versionId: string; minZoom: number }
}

/**
 * 找一个带瓦片的空间；都没有就给第一个带底图的空间上传夹具底图（1600×900）等切片完成。
 * 数据集自带的底图只有 320×180 且无瓦片，拖动改位与瓦片缓存头都得用真瓦片空间（与 @space 同法）。
 */
async function ensureTiledSpace(page: Page, projectId: string): Promise<TiledSpace> {
  const res = await page.request.get(`/v1/spaces?projectId=${projectId}&limit=100`)
  const items = ((await res.json()).items ?? []) as SpaceLite[]
  for (const s of items) {
    if (!s.basemap) continue
    const full = (await (await page.request.get(`/v1/spaces/${s.id}`)).json()) as {
      tiles?: { versionId: string; minZoom: number } | null
    }
    if (full.tiles?.versionId)
      return { id: s.id, tiles: full.tiles as { versionId: string; minZoom: number } }
  }
  const target = items.find((s) => s.basemap)
  test.skip(!target, '第一个项目没有带底图的空间可上传切片')
  const t = target as SpaceLite
  await page.goto(`/space?p=${projectId}&space=${t.id}`)
  await page.getByRole('tab', { name: '底图' }).click()
  await page.getByTestId('basemap-file').setInputFiles(BASEMAP_PNG)
  await expect(page.getByText('切片完成')).toBeVisible({ timeout: 120_000 })
  const full = (await (await page.request.get(`/v1/spaces/${t.id}`)).json()) as {
    tiles?: { versionId: string; minZoom: number } | null
  }
  expect(full.tiles?.versionId, '切片完成后仍没有瓦片版本').toBeTruthy()
  return { id: t.id, tiles: full.tiles as { versionId: string; minZoom: number } }
}

test.describe('真机反馈修复 · 返工补测 @devices-field', () => {
  test.skip(!identifier || !password, '未配置 DEV_ADMIN_IDENTIFIER / DEV_ADMIN_PASSWORD')
  test.describe.configure({ mode: 'serial' })

  test.afterEach(() => {
    for (const sim of [...sims]) stopSim(sim)
  })

  // G1 的自备发布点位用完删掉：发布物是快照，删点位不影响已发布版本与 R3 后续断言；
  // 不删的话它会留在共用空间里，把排在后面的 @space「点位 3」计数断言顶成 4（实测中招）。
  test.afterAll(async () => {
    if (!publishPoiId || !identifier || !password) return
    const base = `http://127.0.0.1:${process.env.PW_PORT || '4173'}`
    const login = await fetch(`${base}/v1/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ identifier, password }),
    })
    if (!login.ok) return
    const cookie = login.headers.getSetCookie().join('; ')
    const headers = { cookie, 'content-type': 'application/json' }
    const poi = (await (await fetch(`${base}/v1/pois/${publishPoiId}`, { headers })).json()) as {
      version: number
    }
    await fetch(`${base}/v1/pois/${publishPoiId}`, {
      method: 'DELETE',
      headers: { ...headers, 'idempotency-key': crypto.randomUUID() },
      body: JSON.stringify({ expectedVersion: poi.version }),
    })
    publishPoiId = null
  })

  test('R3-1 删除设备：危险区删除 → 二次验证 → API 查 404、设备位回到待安装', async ({ page }) => {
    test.skip(!(await gatewayUp()), '网关没在跑（GATEWAY_URL），跳过要真终端的用例')
    // 超时含 startSimBound 的限流退避余量（最坏等 600 秒窗口恢复），正常路径用不到
    test.setTimeout(600_000)
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.addInitScript(() => localStorage.setItem('zj.motion', 'reduce'))
    const project = await signIn(page)

    const name = `返工删除设备 ${Date.now().toString(36)}`
    const { slot, code } = await apiCreateSlot(page, project.id, name)
    const { deviceId } = await startSimBound(page, slot.id, code)

    await page.goto(`/devices?p=${project.id}`)
    const row = await searchRow(page, name)
    await expect(row).toContainText('在线', { timeout: 30_000 })
    await page.getByText(name, { exact: true }).first().click()
    const panel = page.getByRole('complementary', { name: '设备详情' })
    // R12：删除入口在详情底部「危险区」，菜单里不该再有
    const zone = panel.locator('section[aria-label="危险区"]')
    await zone.scrollIntoViewIfNeeded()
    await expect(zone.getByText(/不可恢复/)).toBeVisible()
    await zone.getByRole('button', { name: '删除设备' }).click()

    const confirm = page.getByRole('dialog', { name: /删除设备「/ })
    await expect(confirm).toBeVisible()
    await expect(confirm.getByText(/不可恢复/)).toBeVisible()
    await confirm.getByRole('button', { name: '删除设备' }).click()
    await passStepUp(page)

    await expect
      .poll(async () => (await page.request.get(`/v1/devices/${deviceId}`)).status(), {
        timeout: 15_000,
      })
      .toBe(404)
    await expect(row).toContainText('待安装', { timeout: 15_000 })
    await expect(row).not.toContainText('在线')
  })

  test('R3-2 重新激活回原位：新设备继承位置与期望配置，旧设备退役', async ({ page }) => {
    test.skip(!(await gatewayUp()), '网关没在跑（GATEWAY_URL），跳过要真终端的用例')
    // 超时含两台 sim 的限流退避余量，正常路径用不到
    test.setTimeout(900_000)
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.addInitScript(() => localStorage.setItem('zj.motion', 'reduce'))
    const project = await signIn(page)
    const space = await basemapSpace(page, project.id)

    const name = `返工重新激活 ${Date.now().toString(36)}`
    const position = { pixel: { x: 600, y: 500 }, floor: 0 }
    const { slot, code } = await apiCreateSlot(page, project.id, name, {
      spaceId: space.id,
      position,
    })
    const { sim: sim1, deviceId: deviceId1 } = await startSimBound(page, slot.id, code)
    // 先把期望音量 66 下发并等它在旧设备上生效——期望值记在设备位上，换机要继承
    await postCommand(page, deviceId1, 'setVolume', { level: 66 })
    await expect
      .poll(async () => (await getDevice(page, deviceId1)).desiredConfig?.volume ?? null, {
        timeout: 15_000,
      })
      .toBe(66)
    stopSim(sim1)

    // 换机：重发激活码，新终端用新码激活
    const reissue = await page.request.post(`/v1/device-slots/${slot.id}/activation-code`, {
      data: {},
    })
    expect(reissue.ok(), `重发激活码失败：${reissue.status()}`).toBe(true)
    const code2 = ((await reissue.json()) as { code: string }).code
    // 位上还挂着旧设备：accept 只认新设备 id，别把旧绑定当成功
    const { deviceId: deviceId2 } = await startSimBound(
      page,
      slot.id,
      code2,
      (id) => id !== deviceId1,
    )

    const d2 = await getDevice(page, deviceId2)
    expect(d2.slotId).toBe(slot.id)
    expect(d2.position?.pixel).toEqual({ x: 600, y: 500 })
    expect(d2.desiredConfig?.volume).toBe(66)
    expect((await getDevice(page, deviceId1)).lifecycle).toBe('retired')

    // 界面断言：详情里能看到新设备与继承的期望音量
    await page.goto(`/devices?p=${project.id}`)
    await searchRow(page, name)
    await page.getByText(name, { exact: true }).first().click()
    const panel = page.getByRole('complementary', { name: '设备详情' })
    await expect(panel.getByText('期望 66 · 实际 66')).toBeVisible({ timeout: 15_000 })
  })

  test('R3-3 空间页拖动改位：保存后 refreshContent 指令落库、设备位置同步', async ({ page }) => {
    test.skip(!(await gatewayUp()), '网关没在跑（GATEWAY_URL），跳过要真终端的用例')
    // 超时含发布构建、终端两次收敛与限流退避余量，正常路径用不到
    test.setTimeout(900_000)
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.addInitScript(() => localStorage.setItem('zj.motion', 'reduce'))
    const project = await signIn(page)
    const tiled = await ensureTiledSpace(page, project.id)

    const name = `返工拖动改位 ${Date.now().toString(36)}`
    // 起点必须每遍唯一：这个空间里历遍 R3-3 的位都堆在 (400,300) 同一点，
    // 编辑器拖动命中取同点第一个要素，拖到的会是旧位而不是本遍的位（同点堆叠实测中招）。
    const seed = Date.now()
    const start = { x: 280 + (seed % 420), y: 180 + (Math.floor(seed / 13) % 260) }
    const { slot, code } = await apiCreateSlot(page, project.id, name, {
      spaceId: tiled.id,
      position: { pixel: { x: start.x, y: start.y }, floor: 0 },
    })
    const { deviceId } = await startSimBound(page, slot.id, code)

    // F3 补断言前置：先发布并下发一版内容、等终端切换收敛，改位前哈希才有据可比
    // （没有内容时 /content 的 desired 为 null，根本没有哈希可断言）。
    // G1：全新库按 CI 顺序跑到这里时项目里可能一个点位都没有，发布会 422——自备。
    await ensurePublishablePoi(page, project.id, tiled.id)
    const content0 = await publishAndAwaitDevice(page, project.id, deviceId)
    const hash0 = content0.desiredHash
    // 服务端期望此刻就是发布版哈希（还没有设备层覆盖）
    expect((await getDeviceContent(page, deviceId)).desired?.contentHash).toBe(hash0)
    // 改位前已落库的指令集合：改位后要认新下的 updateContent，不能认发布那条
    const knownCmdIds = new Set((await listCommands(page, deviceId)).map((c) => c.id))

    await page.goto(`/space?p=${project.id}&space=${tiled.id}&slot=${slot.id}`)
    // 等编辑器加载完成（瓦片与图层就绪），slots 源里出现要素再拖
    await page.waitForFunction(
      () => {
        const hook = (
          window as unknown as {
            __zjEditorMap?: { loaded: () => boolean; featureCount: (id: string) => number }
          }
        ).__zjEditorMap
        return !!hook?.loaded() && hook.featureCount('slots') >= 1
      },
      undefined,
      { timeout: 60_000 },
    )
    const at = (x: number, y: number) =>
      page.evaluate(
        ([px, py]) => {
          const hook = (
            window as unknown as {
              __zjEditorMap: { project: (a: number, b: number) => { x: number; y: number } }
            }
          ).__zjEditorMap
          const p = hook.project(px, py)
          const r = document.querySelector('[data-testid="space-map"]')?.getBoundingClientRect()
          if (!r) throw new Error('找不到地图容器')
          return { x: r.left + p.x, y: r.top + p.y }
        },
        [x, y] as const,
      )
    const from = await at(start.x, start.y)
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(from.x + 60, from.y + 30, { steps: 10 })
    await page.mouse.up()

    await expect(page.getByText('已保存并下发终端').first()).toBeVisible({ timeout: 15_000 })
    await expect
      .poll(async () => (await getSlot(page, slot.id)).position?.pixel.x ?? 0, {
        timeout: 15_000,
        message: '拖动后设备位坐标没变',
      })
      .toBeGreaterThan(start.x)
    await expect
      .poll(
        async () => {
          const res = await page.request.get(`/v1/devices/${deviceId}/commands?limit=50`)
          const items = ((await res.json()).items ?? []) as { kind: string }[]
          return items.some((c) => c.kind === 'refreshContent')
        },
        { timeout: 15_000, message: '改位后没有 refreshContent 指令落库' },
      )
      .toBe(true)
    const slotNow = await getSlot(page, slot.id)
    await expect
      .poll(async () => (await getDevice(page, deviceId)).position?.pixel ?? null, {
        timeout: 15_000,
      })
      .toEqual(slotNow.position?.pixel)

    // F3 补断言：改位后终端内容哈希必须真的变——服务端期望先换成设备层覆盖目标（≠ 发布版哈希），
    // 终端再用一条新的 updateContent 回执证明自己已持有新哈希（result.contentHash === 覆盖目标）。
    // 收敛依赖 R2/F2 的覆盖下发链路：整包按 params.contentHash 校验、基线对不齐会 HASH_MISMATCH，
    // 在这里表现为回执 failed 或永远等不到 succeeded。
    await expect
      .poll(async () => (await getDeviceContent(page, deviceId)).desired?.contentHash ?? null, {
        timeout: 60_000,
        message: '改位后设备期望内容哈希没变（覆盖目标未生成）',
      })
      .not.toBe(hash0)
    const hash1 = (await getDeviceContent(page, deviceId)).desired?.contentHash as string
    await expect
      .poll(
        async () => {
          const fresh = (await listCommands(page, deviceId)).filter(
            (c) => !knownCmdIds.has(c.id) && c.kind === 'updateContent',
          )
          if (fresh.some((c) => c.status === 'failed')) return 'failed'
          return fresh.some((c) => c.status === 'succeeded' && c.result?.contentHash === hash1)
            ? 'ok'
            : 'waiting'
        },
        { timeout: 180_000, message: '改位后终端未用回执证明收敛到新哈希' },
      )
      .toBe('ok')
  })

  test('R3-4 配置三态：已生效 / 同步中 / 待上线同步，徽标文案逐一断言', async ({ page }) => {
    test.skip(!(await gatewayUp()), '网关没在跑（GATEWAY_URL），跳过要真终端的用例')
    // 超时含三台 sim 的限流退避余量（最坏等 600 秒窗口恢复），正常路径用不到
    test.setTimeout(1_500_000)
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.addInitScript(() => localStorage.setItem('zj.motion', 'reduce'))
    const project = await signIn(page)

    // ① 已生效：在线设备下发 setVolume，等服务端对账报 synced，详情徽标「已生效」
    const nameA = `返工配置生效 ${Date.now().toString(36)}`
    const a = await apiCreateSlot(page, project.id, nameA)
    const { deviceId: deviceA } = await startSimBound(page, a.slot.id, a.code)
    await postCommand(page, deviceA, 'setVolume', { level: 55 })
    await expect
      .poll(async () => (await getDevice(page, deviceA)).configStatus, {
        timeout: 45_000,
        message: '在线设备下发后未对账到 synced',
      })
      .toBe('synced')
    await page.goto(`/devices?p=${project.id}`)
    await searchRow(page, nameA)
    await page.getByText(nameA, { exact: true }).first().click()
    const panelA = page.getByRole('complementary', { name: '设备详情' })
    await expect(panelA.getByText('已生效', { exact: true })).toBeVisible({ timeout: 15_000 })

    // ② 同步中：设备激活后下线，再下发 setVolume（指令开着没人接）→ configStatus=syncing
    const nameB = `返工配置同步中 ${Date.now().toString(36)}`
    const b = await apiCreateSlot(page, project.id, nameB)
    const { sim: simB, deviceId: deviceB } = await startSimBound(page, b.slot.id, b.code)
    stopSim(simB)
    await expect
      .poll(async () => (await getDevice(page, deviceB)).status, {
        timeout: 60_000,
        message: '模拟终端停掉后设备未变离线',
      })
      .toBe('offline')
    await postCommand(page, deviceB, 'setVolume', { level: 77 })
    await expect
      .poll(async () => (await getDevice(page, deviceB)).configStatus, {
        timeout: 20_000,
        message: '离线设备挂着未过期指令时未报 syncing',
      })
      .toBe('syncing')
    await page.goto(`/devices?p=${project.id}`)
    await searchRow(page, nameB)
    await page.getByText(nameB, { exact: true }).first().click()
    const panelB = page.getByRole('complementary', { name: '设备详情' })
    await expect(panelB.getByText('同步中', { exact: true })).toBeVisible({ timeout: 15_000 })
    await expect(panelB.getByText(/期望 77 · 实际/)).toBeVisible()

    // ③ 待上线同步：另一台离线设备，下发带 10 秒有效期的 setVolume，过期作废 →
    // configStatus=pending_online（R7 新枚举），详情徽标「待上线同步」，列表不露「配置同步失败」
    const nameC = `返工配置待上线 ${Date.now().toString(36)}`
    const c = await apiCreateSlot(page, project.id, nameC)
    const { sim: simC, deviceId: deviceC } = await startSimBound(page, c.slot.id, c.code)
    stopSim(simC)
    await expect
      .poll(async () => (await getDevice(page, deviceC)).status, { timeout: 60_000 })
      .toBe('offline')
    await postCommand(page, deviceC, 'setVolume', { level: 78 }, 10)
    await expect
      .poll(async () => (await getDevice(page, deviceC)).configStatus, {
        timeout: 150_000,
        message: '指令过期作废后未报 pending_online（待 R7 后端枚举落地）',
      })
      .toBe('pending_online')
    await page.goto(`/devices?p=${project.id}`)
    const rowC = await searchRow(page, nameC)
    await expect(rowC).not.toContainText('配置同步失败')
    await page.getByText(nameC, { exact: true }).first().click()
    const panelC = page.getByRole('complementary', { name: '设备详情' })
    await expect(panelC.getByText('待上线同步', { exact: true })).toBeVisible({
      timeout: 15_000,
    })
  })

  test('R3-4b 配置「失败」态：模拟终端对配置类指令恒回成功，界面/API 都造不出——由单测覆盖', async () => {
    // device-sim 只对 screenshot 回 rejected，setVolume/setBrightness 恒成功，
    // 离线过期走的是 pending_online 而非 failed；failed 只能由真机回执失败产生。
    // 覆盖在单测：apps/admin/test/devices-field.test.ts（configSyncState/configAnomaly 的 failed 行）
    // 与后端 configStatusFor 的失败用例。此处留痕，不假跑。
    test.skip(true, '模拟终端造不出配置失败回执，见注释')
  })

  test('R3-5 瓦片缓存头：private + max-age=31536000 + immutable（R4 口径）', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 })
    const project = await signIn(page)
    const tiled = await ensureTiledSpace(page, project.id)
    // 伪投影下瓦片索引不从 0,0 起：捕获编辑器真实发出的第一张瓦片请求，再用同一地址断言响应头
    const tileRequest = page.waitForRequest(
      (r) => r.url().includes(`/basemaps/${tiled.tiles.versionId}/tiles/`),
      { timeout: 60_000 },
    )
    await page.goto(`/space?p=${project.id}&space=${tiled.id}`)
    const req = await tileRequest
    const res = await page.request.get(req.url())
    expect(res.status()).toBe(200)
    const cc = res.headers()['cache-control'] ?? ''
    expect(cc, `cache-control 实际为：${cc}`).toContain('private')
    expect(cc).toContain('max-age=31536000')
    expect(cc).toContain('immutable')
  })
})
