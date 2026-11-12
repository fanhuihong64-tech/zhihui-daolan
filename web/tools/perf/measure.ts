/**
 * 后台性能测速（B2-3）：在受限环境里量改前/改后，数字进回报，不许靠感觉。
 *
 * 环境口径（与任务书一致，模拟正式机的小盒子 + 跨境线路）：
 * - API 单独起一个实例（构建产物 dist/server.js），taskset 绑 1 核，NODE_ENV=production；
 * - 后台用生产构建（apps/admin/dist）单独起 preview，/v1 代理到上面这个 API；
 * - 浏览器侧 CDP 限速：下行 4 Mbps、上行 3 Mbps、附加延迟 150 ms（Fast 4G + 跨境），CPU 4 倍降速。
 *
 * 量什么：登录页首屏（TTFB/FCP/LCP/可交互/下载量/请求数）、登录后概览首屏、
 * 五个主页面之间的切页耗时、常用接口的服务端耗时（直连 API 多跑取中位数 + Server-Timing 解析）。
 *
 * 用法：先 `pnpm --filter @zhijing/admin build && pnpm --filter @zhijing/api build`
 *       再 `node measure.ts <标签>`（如 before / after-xxx），结果写 results/<标签>.json 并打印表格。
 * 凭据：环境变量 PERF_ADMIN_IDENTIFIER / PERF_ADMIN_PASSWORD，未给则读 web/.env 的 DEV_ADMIN_*。
 *
 * R9 返工（2026-11-12）：三处量错/残留的坑已修——
 * - 子进程一律 detached 起、结束时按进程组整组杀（旧版只杀 npx，真正的 vite 留下来
 *   占着 4174，下一轮会悄悄量到上一版的构建）；退出前关浏览器并显式 process.exit；
 * - 可用 ADMIN_ORIGIN / API_ORIGIN 环境变量＋ --no-spawn 指向已在跑的服务（含正式机
 *   的 https 地址，此时不自己起服务、不限核）；HTTPS 忽略自签证书，浏览器带
 *   --no-proxy-server，可用 PW_CHROMIUM 指定 Chromium 路径；
 * - 防量错：量之前把服务实际吐出的 index.html 资源名与本地 dist/index.html 对一遍，
 *   对不上直接报错退出（本地没有 dist 时跳过这一项）。
 */
import { type ChildProcess, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { get as httpGet } from 'node:http'
import { get as httpsGet } from 'node:https'
import { dirname, join } from 'node:path'
import { type CDPSession, chromium, type Page } from '@playwright/test'

const HERE = dirname(new URL(import.meta.url).pathname)
const WEB = join(HERE, '..', '..')
const args = process.argv.slice(2)
// --dwell <ms>（或 --dwell=<ms> / 环境 DWELL_MS）：只在「点登录前」与「每次切页前」
// 各等这么久，模拟真人在页面上停留（空闲预取/hover 预取才有机会生效）；其余流程不变。
const dwellIdx = args.indexOf('--dwell')
const dwellEq = args.find((a) => a.startsWith('--dwell='))
const DWELL_MS = Math.max(
  0,
  Number(
    dwellEq?.split('=')[1] ??
      (dwellIdx >= 0 ? args[dwellIdx + 1] : undefined) ??
      process.env.DWELL_MS ??
      0,
  ) || 0,
)
const label =
  args.find(
    (a, i) => !a.startsWith('--') && (dwellIdx < 0 || i !== dwellIdx + 1) && !/^\d+$/.test(a),
  ) ?? 'run'
const NO_SPAWN = args.includes('--no-spawn') || !!process.env.ADMIN_ORIGIN
const API_PORT = 3100
const ADMIN_PORT = 4174
const ADMIN_ORIGIN = process.env.ADMIN_ORIGIN ?? `http://127.0.0.1:${ADMIN_PORT}`
// 没单独给 API 地址时走后台同源（正式机是 Caddy 把 /v1 反代到 API，同源即可直连计时）
const API_ORIGIN =
  process.env.API_ORIGIN ?? (NO_SPAWN ? ADMIN_ORIGIN : `http://127.0.0.1:${API_PORT}`)

function readDotEnv(): Record<string, string> {
  const out: Record<string, string> = {}
  try {
    for (const line of readFileSync(join(WEB, '.env'), 'utf8').split('\n')) {
      const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim())
      if (m?.[1]) out[m[1]] = (m[2] ?? '').trim()
    }
  } catch {
    /* 没有 .env 就只认环境变量 */
  }
  return out
}
const fileEnv = readDotEnv()
const env = { ...fileEnv, ...process.env }
const identifier = env.PERF_ADMIN_IDENTIFIER ?? env.DEV_ADMIN_IDENTIFIER ?? ''
const password = env.PERF_ADMIN_PASSWORD ?? env.DEV_ADMIN_PASSWORD ?? ''
if (!identifier || !password) {
  console.error(
    '缺管理员凭据：设 PERF_ADMIN_IDENTIFIER/PERF_ADMIN_PASSWORD 或在 web/.env 里配 DEV_ADMIN_*',
  )
  process.exit(2)
}

const children: ChildProcess[] = []
function start(
  cmd: string,
  args: string[],
  cwd: string,
  extraEnv: Record<string, string>,
): ChildProcess {
  const child = spawn(cmd, args, {
    cwd,
    env: { ...env, ...extraEnv } as NodeJS.ProcessEnv,
    stdio: ['ignore', 'pipe', 'pipe'],
    // 独立进程组：结束时整组杀。npx 只是个壳，真正的 vite 是它的子进程，
    // 只杀 npx 会把 vite 留下来继续占端口（R9 返工的根源）
    detached: true,
  })
  child.stderr?.on('data', (d: Buffer) =>
    process.stderr.write(`[child] ${d.toString().slice(0, 300)}`),
  )
  child.on('exit', (code, signal) => {
    if (code !== 0) console.error(`[child] ${cmd} 退出 code=${code} signal=${signal ?? ''}`)
  })
  children.push(child)
  return child
}
async function waitHttp(url: string, timeoutMs: number): Promise<void> {
  const until = Date.now() + timeoutMs
  while (Date.now() < until) {
    try {
      if (await probe(url)) return
    } catch {
      /* 还没起来 */
    }
    await new Promise((r) => setTimeout(r, 500))
  }
  throw new Error(`等待 ${url} 超时`)
}

/** 就绪探针：任意 HTTP 响应都算起好了；https 放行自签证书（量自家正式机/本地 h2 台子） */
function probe(url: string): Promise<boolean> {
  return new Promise((resolve) => {
    const u = new URL(url)
    const lib = u.protocol === 'https:' ? httpsGet : httpGet
    const req = lib(
      u,
      { rejectUnauthorized: false, timeout: 3000 } as Record<string, unknown>,
      (res: { statusCode?: number; resume: () => void }) => {
        res.resume()
        resolve((res.statusCode ?? 500) < 500)
      },
    )
    req.on('error', () => resolve(false))
    req.on('timeout', () => {
      req.destroy()
      resolve(false)
    })
  })
}
async function stopChildren(): Promise<void> {
  for (const c of children) {
    if (c.pid === undefined) continue
    try {
      process.kill(-c.pid, 'SIGTERM')
    } catch {
      c.kill('SIGTERM')
    }
  }
  // 等整组死透（最多 3 秒），不然端口还占着、下一轮又量到旧进程
  const until = Date.now() + 3000
  while (Date.now() < until) {
    const alive = children.some((c) => {
      if (c.pid === undefined) return false
      try {
        process.kill(-c.pid, 0)
        return true
      } catch {
        return false
      }
    })
    if (!alive) return
    await new Promise((r) => setTimeout(r, 150))
  }
  for (const c of children) {
    if (c.pid === undefined) continue
    try {
      process.kill(-c.pid, 'SIGKILL')
    } catch {
      /* 已经死了 */
    }
  }
}

/** 防量错：服务吐出的 index.html 首屏资源名必须与本地 dist 一致，对不上报错退出 */
interface RawResponse {
  status: number
  headers: Record<string, string | string[] | undefined>
  body: Buffer
}
/** 裸请求（https 放行自签）：给接口直连计时与项目列表用——量正式机（自签 https）时
 * 全局 fetch 会因证书失败，这里与 probe 同口径走 node:http/https */
function rawRequest(url: string, headers: Record<string, string> = {}): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const u = new URL(url)
    const lib = u.protocol === 'https:' ? httpsGet : httpGet
    const req = lib(u, { rejectUnauthorized: false, headers } as Record<string, unknown>, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (c: Buffer) => chunks.push(c))
      res.on('end', () =>
        resolve({
          status: res.statusCode ?? 0,
          headers: res.headers as Record<string, string | string[] | undefined>,
          body: Buffer.concat(chunks),
        }),
      )
    })
    req.on('error', reject)
  })
}
const headerOf = (r: RawResponse, name: string): string | null => {
  const v = r.headers[name]
  return Array.isArray(v) ? (v[0] ?? null) : (v ?? null)
}

/** 取文本（https 放行自签，与 probe 同口径） */
function fetchText(url: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const u = new URL(url)
    const lib = u.protocol === 'https:' ? httpsGet : httpGet
    const req = lib(u, { rejectUnauthorized: false } as Record<string, unknown>, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (c: Buffer) => chunks.push(c))
      res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    })
    req.on('error', reject)
  })
}

async function assertServedMatchesLocalDist(): Promise<void> {
  let localHtml: string
  try {
    localHtml = readFileSync(join(WEB, 'apps/admin/dist/index.html'), 'utf8')
  } catch {
    console.log('本地没有 apps/admin/dist/index.html，跳过防量错校验')
    return
  }
  const names = (html: string): Set<string> =>
    new Set(
      [...html.matchAll(/(?:src|href)="([^"]+\.(?:js|css))"/g)]
        .map((m) => (m[1] ?? '').split('/').pop() ?? '')
        .filter(Boolean),
    )
  const served = await fetchText(`${ADMIN_ORIGIN}/`)
  const a = names(localHtml)
  const b = names(served)
  const onlyLocal = [...a].filter((x) => !b.has(x))
  const onlyServed = [...b].filter((x) => !a.has(x))
  if (onlyLocal.length || onlyServed.length) {
    throw new Error(
      `防量错校验失败：服务吐出的资源与本地 dist 对不上（只在本地：${onlyLocal.join(', ')}；只在服务：${onlyServed.join(', ')}）。多半是旧进程还占着端口，先清掉再量。`,
    )
  }
}

/** CDP 侧的字节与请求统计（按 resourceType 分组，用线上实际传输量） */
interface NetStats {
  requests: number
  bytes: number
  byType: Record<string, { requests: number; bytes: number }>
  api: Array<{ url: string; ms: number; serverTiming: string | null }>
  urls: Array<{ url: string; type: string; bytes: number }>
}
function newNetStats(): NetStats {
  return { requests: 0, bytes: 0, byType: {}, api: [], urls: [] }
}
function resetStats(stats: NetStats): void {
  stats.requests = 0
  stats.bytes = 0
  stats.byType = {}
  stats.api = []
  stats.urls = []
}
async function watchNetwork(page: Page, stats: NetStats): Promise<CDPSession> {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Network.enable')
  const types = new Map<string, string>()
  const urls = new Map<string, string>()
  const started = new Map<string, number>()
  cdp.on('Network.requestWillBeSent', (e) => {
    types.set(e.requestId, e.type ?? 'Other')
    urls.set(e.requestId, e.request.url)
    started.set(e.requestId, Date.now())
    if (e.request.url.includes('/v1/')) started.set(`api:${e.requestId}`, Date.now())
  })
  cdp.on('Network.responseReceived', (e) => {
    if (!e.response.url.includes('/v1/')) return
    const st: string | null =
      e.response.headers['server-timing'] ?? e.response.headers['Server-Timing'] ?? null
    const t0 = started.get(`api:${e.requestId}`)
    stats.api.push({
      url: e.response.url.replace(API_ORIGIN, '').replace(ADMIN_ORIGIN, ''),
      ms: t0 ? Date.now() - t0 : -1,
      serverTiming: st,
    })
  })
  cdp.on('Network.loadingFinished', (e) => {
    const type = types.get(e.requestId) ?? 'Other'
    let bucket = stats.byType[type]
    if (!bucket) {
      bucket = { requests: 0, bytes: 0 }
      stats.byType[type] = bucket
    }
    bucket.requests += 1
    bucket.bytes += e.encodedDataLength
    stats.requests += 1
    stats.bytes += e.encodedDataLength
    stats.urls.push({
      url: (urls.get(e.requestId) ?? '').replace(ADMIN_ORIGIN, '').replace(API_ORIGIN, ''),
      type,
      bytes: e.encodedDataLength,
    })
  })
  return cdp
}

/** 在页面里装 FCP/LCP 观察器（导航前注入） */
async function installPaintObserver(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { __paints: { fcp: number; lcp: number } }
    w.__paints = { fcp: 0, lcp: 0 }
    new PerformanceObserver((list) => {
      for (const e of list.getEntries())
        if (e.name === 'first-contentful-paint') w.__paints.fcp = e.startTime
    }).observe({ type: 'paint', buffered: true } as PerformanceObserverInit)
    new PerformanceObserver((list) => {
      const entries = list.getEntries()
      const last = entries[entries.length - 1]
      if (last) w.__paints.lcp = last.startTime
    }).observe({ type: 'largest-contentful-paint', buffered: true } as PerformanceObserverInit)
  })
}
async function paints(page: Page): Promise<{ fcp: number; lcp: number }> {
  return page.evaluate(
    () => (window as unknown as { __paints: { fcp: number; lcp: number } }).__paints,
  )
}
const settle = async (page: Page): Promise<void> => {
  await page.evaluate(
    () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))),
  )
  await page.waitForTimeout(300)
}
const round = (n: number): number => Math.round(n)
const kb = (n: number): number => Math.round(n / 102.4) / 10

interface ApiTiming {
  path: string
  medianMs: number
  maxMs: number
  bytes: number
  serverTiming: string | null
}
async function timeApis(cookieHeader: string, projectId: string): Promise<ApiTiming[]> {
  const paths = [
    '/v1/auth/session',
    '/v1/projects',
    `/v1/projects/${projectId}`,
    `/v1/devices?projectId=${projectId}&limit=100`,
    `/v1/device-slots?projectId=${projectId}&limit=100`,
    `/v1/spaces?projectId=${projectId}`,
    `/v1/releases?projectId=${projectId}&limit=20`,
  ]
  const out: ApiTiming[] = []
  for (const path of paths) {
    const times: number[] = []
    let bytes = 0
    let serverTiming: string | null = null
    for (let i = 0; i < 7; i++) {
      const t0 = performance.now()
      const r = await rawRequest(`${API_ORIGIN}${path}`, { cookie: cookieHeader })
      times.push(performance.now() - t0)
      bytes = r.body.byteLength
      serverTiming = headerOf(r, 'server-timing') ?? serverTiming
      if (r.status < 200 || r.status >= 300) {
        times.length = 0
        break
      }
    }
    times.sort((a, b) => a - b)
    out.push({
      path,
      medianMs: times.length ? round(times[Math.floor(times.length / 2)] ?? 0) : -1,
      maxMs: times.length ? round(times[times.length - 1] ?? 0) : -1,
      bytes,
      serverTiming,
    })
  }
  return out
}

async function main(): Promise<void> {
  if (NO_SPAWN) {
    console.log(`不自己起服务，直接量 ${ADMIN_ORIGIN}（API ${API_ORIGIN}）…`)
    await waitHttp(`${ADMIN_ORIGIN}/`, 30_000)
  } else {
    console.log('起受限 API（taskset 1 核，:3100）与后台预览（:4174）…')
    start('taskset', ['-c', '0', 'node', 'dist/server.js'], join(WEB, 'apps/api'), {
      PORT: String(API_PORT),
      HOST: '127.0.0.1',
      NODE_ENV: 'production',
      // 本地 .env 的 AUTH_SECRET 留空（开发模式进程内随机）；测速实例以 production 起，
      // 缺了会被 config 拒绝——这里现生成一个一次性的，不落盘不打印
      ...(env.AUTH_SECRET ? {} : { AUTH_SECRET: randomBytes(32).toString('base64') }),
    })
    start(
      'npx',
      ['vite', 'preview', '--port', String(ADMIN_PORT), '--strictPort'],
      join(WEB, 'apps/admin'),
      {
        ZJ_API_URL: API_ORIGIN,
      },
    )
    await waitHttp(`${API_ORIGIN}/healthz`, 60_000)
    await waitHttp(`${ADMIN_ORIGIN}/`, 60_000)
  }
  await assertServedMatchesLocalDist()
  console.log('服务就绪，开始测速（Fast 4G 150ms + CPU 4x）')

  const browser = await chromium.launch({
    args: ['--no-proxy-server'],
    ...(env.PW_CHROMIUM ? { executablePath: env.PW_CHROMIUM } : {}),
  })
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    // 正式机可能是自签 https；量的是自家服务，放行证书错误
    ignoreHTTPSErrors: true,
  })
  const page = await context.newPage()
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Network.enable')
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 150,
    downloadThroughput: (4 * 1024 * 1024) / 8,
    uploadThroughput: (3 * 1024 * 1024) / 8,
  })
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })

  // ── 1. 登录页首屏（冷） ──
  const stats = newNetStats()
  await watchNetwork(page, stats)
  await installPaintObserver(page)
  const nav0 = Date.now()
  const docResponse = await page.goto(`${ADMIN_ORIGIN}/`)
  const docTiming = docResponse?.request().timing()
  await page.waitForSelector('button[type="submit"], form button', { timeout: 30_000 })
  await settle(page)
  const loginPaints = await paints(page)
  const loginTop = [...stats.urls].sort((a, b) => b.bytes - a.bytes).slice(0, 25)
  const loginPage = {
    ttfbMs: docTiming ? round(docTiming.responseStart) : -1,
    fcpMs: round(loginPaints.fcp),
    lcpMs: round(loginPaints.lcp),
    interactiveMs: Date.now() - nav0,
    requests: stats.requests,
    totalKB: kb(stats.bytes),
    jsKB: kb(stats.byType.Script?.bytes ?? 0),
    cssKB: kb(stats.byType.Stylesheet?.bytes ?? 0),
    fontKB: kb(stats.byType.Font?.bytes ?? 0),
  }

  // ── 2. 登录 → 概览首屏 ──（复用同一 CDP 会话，只清零计数；新建会话会漏事件）
  resetStats(stats)
  await page
    .getByLabel(/账号|邮箱|手机号/)
    .first()
    .fill(identifier)
    .catch(async () => {
      await page.locator('input').first().fill(identifier)
    })
  await page.locator('input[type="password"]').fill(password)
  if (DWELL_MS > 0) await page.waitForTimeout(DWELL_MS)
  const loginClickAt = Date.now()
  await page.locator('button[type="submit"], form button').first().click()
  await page.getByRole('link', { name: '设备' }).first().waitFor({ timeout: 60_000 })
  await page.waitForSelector('h1', { timeout: 30_000 })
  await settle(page)
  const overviewPaints = await paints(page)
  const overview = {
    totalMs: Date.now() - loginClickAt,
    lcpMs: round(overviewPaints.lcp),
    requests: stats.requests,
    totalKB: kb(stats.bytes),
    apiCalls: stats.api.length,
  }
  // 取会话 cookie 与项目 id（给接口直连计时用）
  const cookies = await context.cookies()
  const cookieHeader = cookies.map((c) => `${c.name}=${c.value}`).join('; ')
  const projectsRes = await rawRequest(`${API_ORIGIN}/v1/projects`, {
    cookie: cookieHeader,
  })
  const projectsRaw = (() => {
    try {
      return JSON.parse(projectsRes.body.toString('utf8')) as
        | { items?: Array<{ id: string }> }
        | Array<{ id: string }>
    } catch {
      return null
    }
  })()
  const projects = Array.isArray(projectsRaw) ? { items: projectsRaw } : projectsRaw
  const projectId = projects?.items?.[0]?.id ?? ''
  if (!projectId)
    console.error(
      `项目列表异常：status=${projectsRes.status} body=${JSON.stringify(projectsRaw)?.slice(0, 200)}`,
    )

  // ── 3. 切页 ──
  const switches: Array<{ to: string; ms: number }> = []
  const navTargets: Array<{ name: string; heading: string }> = [
    { name: '设备', heading: '设备' },
    { name: '空间与点位', heading: '空间与点位' },
    { name: '内容与讲解', heading: '内容' },
    { name: '发布', heading: '发布' },
    { name: '概览', heading: '概览' },
  ]
  for (const t of navTargets) {
    if (DWELL_MS > 0) await page.waitForTimeout(DWELL_MS)
    const t0 = Date.now()
    try {
      await page
        .getByRole('link', { name: t.name })
        .first()
        .click()
        .catch(async () => {
          await page.getByText(t.name, { exact: true }).first().click()
        })
      await page.waitForFunction(
        (h) => [...document.querySelectorAll('h1')].some((e) => e.textContent?.includes(h)),
        t.heading,
        { timeout: 45_000 },
      )
      await settle(page)
      switches.push({ to: t.name, ms: Date.now() - t0 })
    } catch {
      // 测速工具不因单页失败整轮作废：记 -1 继续，其余数据照常产出
      switches.push({ to: t.name, ms: -1 })
    }
    console.log(`切页 → ${t.name}：${switches[switches.length - 1]?.ms}ms`)
  }

  // ── 4. 接口直连计时（1 核 API 本机直连，服务端耗时近似） ──
  const apis = projectId ? await timeApis(cookieHeader, projectId) : []

  await browser.close()
  const result = {
    label,
    dwellMs: DWELL_MS,
    at: new Date().toISOString(),
    env: {
      latencyMs: 150,
      downMbps: 4,
      cpuThrottle: 4,
      apiCores: NO_SPAWN ? null : 1,
      spawned: !NO_SPAWN,
      adminOrigin: ADMIN_ORIGIN,
      apiOrigin: API_ORIGIN,
    },
    loginPage: { ...loginPage, top: loginTop },
    overview,
    switches,
    apis,
  }
  mkdirSync(join(HERE, 'results'), { recursive: true })
  writeFileSync(join(HERE, 'results', `${label}.json`), JSON.stringify(result, null, 2))
  console.log(`\n=== 结果（${label}）===`)
  console.log(
    `登录页：TTFB ${loginPage.ttfbMs}ms · FCP ${loginPage.fcpMs}ms · LCP ${loginPage.lcpMs}ms · 可交互 ${loginPage.interactiveMs}ms · ${loginPage.requests} 请求 · 共 ${loginPage.totalKB}KB（JS ${loginPage.jsKB}KB）`,
  )
  console.log(
    `概览：  登录后 ${overview.totalMs}ms · ${overview.requests} 请求 · 共 ${overview.totalKB}KB · 接口 ${overview.apiCalls} 个`,
  )
  for (const s of switches) console.log(`切页 → ${s.to}：${s.ms}ms`)
  for (const a of apis)
    console.log(
      `接口 ${a.path}：中位 ${a.medianMs}ms · 最大 ${a.maxMs}ms · ${a.bytes}B${a.serverTiming ? ` · Server-Timing: ${a.serverTiming}` : ''}`,
    )
}

main()
  .then(
    () => 0,
    (e: unknown) => {
      console.error(e)
      return 1
    },
  )
  .then(async (code) => {
    await stopChildren()
    // 显式退出：不靠事件循环自然排空（旧版量完不退、进程悬着）
    process.exit(code)
  })
