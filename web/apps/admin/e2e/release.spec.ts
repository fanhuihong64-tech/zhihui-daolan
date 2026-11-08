import { type ChildProcess, spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, type Page, test } from '@playwright/test'

/**
 * 发布与下发冒烟（@release）：界面发布新版本 → 下发到协议测试终端（tools/device-sim，真实下载、验签、切换）→
 * 已切换 → 改点位并给它一条讲解音频再发布，第二次走差分包（带新音频）→ 界面回滚，终端本地切回上一版。
 * 讲解音频用测试音调（API 以 ZJ_TTS_TEST_TONE=1 启动：ffmpeg 1 秒 440 Hz 正弦波，再走真实的 opus / mp3 转码），不是业务数据。
 * 需要 API（RUN_WORKERS=true，配好 ZJ_PACKAGE_SIGNING_SEED 与 API_PUBLIC_URL）、设备网关、库里一个项目；
 * 底图与点位由 @space 留下，单独跑时自己补一张测试底图和一个点位。
 */
const identifier = process.env.DEV_ADMIN_IDENTIFIER
const password = process.env.DEV_ADMIN_PASSWORD
const WEB = join(import.meta.dirname, '..', '..', '..')
const API_URL = process.env.API_URL ?? 'http://127.0.0.1:3000'
const GATEWAY_URL = process.env.GATEWAY_URL ?? 'ws://127.0.0.1:8080/v1/device/connect'

type Target = { deviceId: string; status: string; via: 'delta' | 'full' | 'none' | null }
type Release = {
  id: string
  seq: number
  status: string
  artifacts: { kind: string }[]
  changes: {
    audio: { entries: number; added: number; bytesNew: number } | null
    texts: { entries: number; added: number; changed: number } | null
  } | null
}

async function gatewayUp(): Promise<boolean> {
  try {
    return (await fetch(GATEWAY_URL.replace(/^ws/, 'http').replace(/\/v1\/.*$/, '/healthz'))).ok
  } catch {
    return false
  }
}

function client(page: Page) {
  return async <T>(method: 'GET' | 'POST' | 'PUT', path: string, data?: unknown): Promise<T> => {
    const r = await page.request.fetch(path, {
      method,
      data,
      headers: { 'idempotency-key': `e2e-${Date.now()}-${Math.random().toString(36).slice(2)}` },
    })
    expect(r.ok(), `${method} ${path} → ${r.status()} ${await r.text()}`).toBe(true)
    return (await r.json()) as T
  }
}

test.describe('发布与下发 @release', () => {
  test.skip(!identifier || !password, '未配置 DEV_ADMIN_IDENTIFIER / DEV_ADMIN_PASSWORD')
  test.describe.configure({ mode: 'serial' })

  let sim: ChildProcess | undefined
  test.afterEach(() => {
    sim?.kill('SIGTERM')
    sim = undefined
  })

  test('发布 → 下发到终端 → 已切换 → 改点位再发布走差分 → 回滚', async ({ page }) => {
    test.setTimeout(240_000)
    test.skip(!(await gatewayUp()), '设备网关没起')
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.addInitScript(() => localStorage.setItem('zj.motion', 'reduce'))
    const call = client(page)

    const login = await page.request.post('/v1/auth/login', { data: { identifier, password } })
    expect(login.ok(), `登录失败：${login.status()}`).toBe(true)
    const project = (await call<{ items: { id: string }[] }>('GET', '/v1/projects?limit=1'))
      .items[0]
    test.skip(!project, '库里没有项目：先导入数据集')
    if (!project) return
    const spaces = await call<{ items?: { id: string }[] } | { id: string }[]>(
      'GET',
      `/v1/spaces?projectId=${project.id}`,
    )
    const space = (Array.isArray(spaces) ? spaces : (spaces.items ?? []))[0]
    if (!space) throw new Error('项目没有空间')

    // 前置：发布前检查没有「必须修改」（底图已切片、至少一个点位）
    type Check = { issues: { code: string; severity: string }[] }
    let check = await call<Check>('GET', `/v1/release-checks?projectId=${project.id}`)
    if (check.issues.some((i) => i.code.startsWith('basemap'))) {
      const upload = await page.request.post(`/v1/spaces/${space.id}/basemaps`, {
        headers: { 'idempotency-key': `e2e-basemap-${Date.now()}` },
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
    if (check.issues.some((i) => i.code === 'no_pois'))
      await call('POST', '/v1/pois', {
        spaceId: space.id,
        name: { zh: '发布冒烟入口' },
        pixel: { x: 40, y: 40 },
      })
    await expect
      .poll(
        async () => {
          check = await call<Check>('GET', `/v1/release-checks?projectId=${project.id}`)
          return check.issues.filter((i) => i.severity === 'blocker').map((i) => i.code)
        },
        { timeout: 90_000, message: '发布前检查一直有必须修改的问题' },
      )
      .toEqual([])

    // 协议测试终端：建设备位 → 激活 → 常驻，收到 updateContent 真实下载、验签、切换
    const name = `发布冒烟 ${Date.now().toString(36)}`
    sim = spawn(
      process.execPath,
      ['tools/device-sim/main.ts', '--path', 'code', '--serve', '--name', name],
      {
        cwd: WEB,
        env: { ...process.env, API_URL, GATEWAY_URL },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    )
    let simLog = ''
    sim.stdout?.on('data', (d) => {
      simLog += d
    })
    sim.stderr?.on('data', (d) => {
      simLog += d
    })
    type Device = { id: string; name: string; status: string }
    let device: Device | undefined
    await expect
      .poll(
        async () => {
          const list = await call<{ items: Device[] }>(
            'GET',
            `/v1/devices?projectId=${project.id}&limit=100`,
          )
          device = list.items.find((d) => d.name === name)
          return device?.status
        },
        { timeout: 30_000, message: `终端没上线：\n${simLog}` },
      )
      .toBe('online')
    if (!device) return
    const deviceId = device.id

    const latest = async () =>
      (await call<{ items: Release[] }>('GET', `/v1/releases?projectId=${project.id}&limit=1`))
        .items[0]
    const waitReady = async (seq: number) => {
      let r: Release | undefined
      await expect
        .poll(
          async () => {
            r = await latest()
            return r && r.seq >= seq ? r.status : 'none'
          },
          { timeout: 60_000 },
        )
        .toBe('ready')
      return r as Release
    }
    const waitTarget = async (releaseId: string) => {
      let t: Target | undefined
      await expect
        .poll(
          async () => {
            const rs = await call<{ items: { id: string; releaseId: string }[] }>(
              'GET',
              `/v1/rollouts?projectId=${project.id}&releaseId=${releaseId}&limit=1`,
            )
            const id = rs.items[0]?.id
            if (!id) return 'none'
            const r = await call<{ targets: Target[] }>('GET', `/v1/rollouts/${id}`)
            t = r.targets.find((x) => x.deviceId === deviceId)
            return t?.status ?? 'none'
          },
          { timeout: 60_000, message: `终端没切换：\n${simLog}` },
        )
        .toBe('active')
      return t as Target
    }
    const before = (await latest())?.seq ?? 0

    // 1. 界面发布
    await page.goto(`/release?p=${project.id}`)
    await expect(page.getByRole('heading', { level: 1, name: '发布' })).toBeVisible()
    await page.getByRole('button', { name: '发布新版本' }).first().click()
    const publish = page.getByRole('dialog')
    await expect(publish.getByText('发布前检查')).toBeVisible()
    await publish.getByLabel('发布说明').fill('发布冒烟：首发')
    await publish.getByRole('button', { name: `发布 v${before + 1}` }).click()
    await expect(publish).toBeHidden({ timeout: 30_000 })
    const v1 = await waitReady(before + 1)
    expect(v1.seq).toBe(before + 1)
    await expect(page.getByText(`v${v1.seq}`, { exact: true }).first()).toBeVisible()

    // 2. 界面下发到这台终端 → 已切换（首次没有基线，走完整包）
    // 等这个版本的卡片变成可下发再点它自己的「下发」（列表经实时事件刷新）
    const card = page.locator(
      `[data-testid="release-item"][data-seq="${v1.seq}"][data-status="ready"]`,
    )
    await card.getByRole('button', { name: '下发', exact: true }).click({ timeout: 30_000 })
    const deploy = page.getByRole('dialog', { name: `下发 v${v1.seq}` })
    await deploy.getByRole('radio', { name: '单台设备' }).click()
    await deploy.getByRole('combobox', { name: '设备' }).click()
    await page.getByRole('option', { name: new RegExp(name) }).click()
    await deploy.getByRole('button', { name: '下发到 1 台' }).click()
    await expect(deploy).toBeHidden({ timeout: 30_000 })
    const t1 = await waitTarget(v1.id)
    expect(t1.via).toBe('full')
    const row = page.getByRole('row').filter({ hasText: name })
    await expect(row.getByText('已切换')).toBeVisible({ timeout: 15_000 })

    // 3. 新增点位 + 已审核的中文讲解稿 + 讲解音频（测试音调）→ 再发布：相对在用版本生成差分包，下发走差分
    const poiName = `冒烟服务点 ${Date.now().toString(36)}`
    const poi = await call<{ id: string }>('POST', '/v1/pois', {
      spaceId: space.id,
      name: { zh: poiName },
      pixel: { x: 60, y: 60 },
    })
    const text = await call<{ id: string }>('PUT', `/v1/pois/${poi.id}/texts/zh-Hans`, {
      title: poiName,
      summary: '发布冒烟用的测试文本',
      body: '这是一段测试正文。',
      script: '这是一段测试讲解稿。',
    })
    await call('POST', `/v1/projects/${project.id}/content/status`, {
      ids: [text.id],
      status: 'approved',
    })
    const gen = await call<{ outcome: string; job: { id: string } | null }>(
      'POST',
      '/v1/voice/generate',
      { projectId: project.id, mode: 'selected', poiIds: [poi.id], langs: ['zh-Hans'] },
    )
    expect(gen.outcome, '讲解音频没有排队：API 需以 ZJ_TTS_TEST_TONE=1 启动').toBe('queued')
    await expect
      .poll(
        async () => {
          const job = await call<{ status: string; done: number; failed: number }>(
            'GET',
            `/v1/voice/jobs/${gen.job?.id}`,
          )
          return job.failed > 0 ? 'failed' : job.status
        },
        { timeout: 60_000, message: '讲解音频没生成完' },
      )
      .toBe('done')
    await call('POST', '/v1/releases', { projectId: project.id, notes: '发布冒烟：新增点位与讲解' })
    const v2 = await waitReady(v1.seq + 1)
    expect(v2.artifacts.map((a) => a.kind)).toContain('delta')
    // 变更摘要：新增一条文本、两段音频（终端用的 opus 与 H5 用的 mp3）
    expect(v2.changes?.texts?.added).toBeGreaterThanOrEqual(1)
    expect(v2.changes?.audio?.added).toBeGreaterThanOrEqual(2)
    expect(v2.changes?.audio?.bytesNew).toBeGreaterThan(0)
    await expect(
      page
        .locator(`[data-testid="release-item"][data-seq="${v2.seq}"]`)
        .getByTestId('release-content-changes'),
    ).toContainText('讲解音频', { timeout: 15_000 })
    await call('POST', '/v1/rollouts', {
      releaseId: v2.id,
      targetKind: 'device',
      targetDeviceId: deviceId,
    })
    const t2 = await waitTarget(v2.id)
    expect(t2.via).toBe('delta')
    await page.reload()
    await expect(page.getByRole('row').filter({ hasText: name }).getByText('差分')).toBeVisible({
      timeout: 15_000,
    })

    // 4. 界面回滚：终端本地还留着上一版，直接切回
    await page
      .getByRole('button', { name: `回滚到 v${v1.seq}` })
      .first()
      .click()
    const confirm = page.getByRole('dialog', { name: new RegExp(`^回滚到 v${v1.seq}`) })
    await confirm.getByRole('button', { name: `回滚到 v${v1.seq}` }).click()
    await expect(confirm).toBeHidden({ timeout: 30_000 })
    const t3 = await waitTarget(v1.id)
    expect(t3.via).toBe('none')
    await expect(page.getByRole('row').filter({ hasText: name }).getByText('本地切换')).toBeVisible(
      {
        timeout: 15_000,
      },
    )
  })
})
