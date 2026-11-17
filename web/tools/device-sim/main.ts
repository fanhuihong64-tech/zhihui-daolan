/**
 * 设备协议测试客户端（docs/历史/M1-实施计划.md §3）：在不依赖安卓的情况下，模拟一台终端走完
 * 注册 → 激活 → 换令牌 → 连网关 → 心跳 → 收指令 → 回执，用来验收 api + 网关的设备闭环。
 *
 * 这是协议客户端，不造业务数据：激活用的设备位由后台账号在真实项目下新建（默认取账号能看到的第一个项目），
 * 演示租户 + 真实项目即可。协议按文档独立实现（不 import 契约包），也顺带检验文档与实现一致。
 *
 * 用法（web/ 下，api 与 gateway 已启动，api 需 RUN_WORKERS=true 才会消费网关上行）：
 *   node tools/device-sim/main.ts [--path code|claim|wait] [--project <项目ID>] [--code <激活码>] [--serve] [--name <设备位名>]
 *   --path wait：只注册并打印设备码，等后台「认领设备码」（验收后台认领界面用）
 *   --code：用后台已生成的激活码激活（验收后台新建设备位与激活码弹窗用），不再自己建设备位
 *   --serve：闭环后不退出，持续心跳，收到任何指令都回执（截屏如实回 rejected：测试客户端没有屏幕；轮换凭据、刷新内容真实执行）；
 *            updateContent 真实下载（Range 分段续传）、验签、校验哈希、差分拼装、切换（见 content.ts）
 *   --name：新建设备位用的名称（默认「协议测试 SIM-xxxx」）
 *   --usage：上线后上报一批互动事件（usageBatch，两段会话；点位取环境变量 ZJ_SIM_USAGE_POI，可空），供数据统计冒烟
 *   --capabilities video|voice|text：心跳带上设备能力（视频 = 外接摄像头 + USB 麦克风 + 扬声器；语音 = 无摄像头；
 *     文字 = 无摄像头无麦克风）。测试客户端没有真实硬件，板卡一律报未识别（null），不编型号
 *   --assist unwell|directions|lost|other：上线后发一次现场求助（带能力档），等 assist.ack；常驻时打印管理员回复与状态变化
 *   --assist-offline：先断网 3 秒，求助进本地排队（保留按下时间），重连后补发（queued = true）
 *   --signal-stdio：通话信令桥（测试客户端没有 WebRTC 栈）：收到的 assist.signal 按行打印到标准输出
 *            （「SIGNAL <payload JSON>」），标准输入每行一个 payload JSON 原样作为 assist.signal 发上网关。
 *            e2e / 截图里由一个浏览器页充当终端的 WebRTC 一端（收 offer、回 answer、互发候选），信令走真实网关链路
 *   --throttle：下载限速（字节/秒），模拟慢网络（覆盖下发里的限速）
 *   --screenshot <JPEG 文件>：收到截屏指令时把这个文件当作「屏幕画面」PUT 到 uploadUrl（验收后台原图查看；
 *            不给则如实回 rejected）。文件由调用方提供，例如终端界面的渲染截图
 * 环境变量：API_URL（默认 http://127.0.0.1:3000）、DEV_ADMIN_IDENTIFIER、DEV_ADMIN_PASSWORD（取自 .env）
 * 退出码 0 = 闭环通过。
 */
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { SimContentStore, SyncError, trustedKeys, type UpdateParams } from './content.ts'

const { values: args } = parseArgs({
  options: {
    path: { type: 'string', default: 'code' },
    project: { type: 'string' },
    code: { type: 'string' },
    serve: { type: 'boolean', default: false },
    usage: { type: 'boolean', default: false },
    name: { type: 'string' },
    throttle: { type: 'string' },
    screenshot: { type: 'string' },
    capabilities: { type: 'string' },
    assist: { type: 'string' },
    'assist-offline': { type: 'boolean', default: false },
    'signal-stdio': { type: 'boolean', default: false },
    tenant: { type: 'string' },
  },
})
const API = (process.env.API_URL ?? 'http://127.0.0.1:3000').replace(/\/$/, '')
const started = Date.now()
const step = (msg: string) => console.log(`[${((Date.now() - started) / 1000).toFixed(2)}s] ${msg}`)
function fail(msg: string): never {
  console.error(`✗ ${msg}`)
  process.exit(1)
}

let cookie = ''
async function call<T>(method: string, path: string, body?: unknown, auth = false): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(auth ? { cookie, 'idempotency-key': `sim-${randomBytes(8).toString('hex')}` } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const setCookie = res.headers.getSetCookie?.() ?? []
  for (const c of setCookie) if (c.startsWith('zj_session=')) cookie = c.split(';')[0] as string
  const text = await res.text()
  const json = text ? JSON.parse(text) : null
  if (!res.ok)
    fail(`${method} ${path} → ${res.status} ${json?.code ?? ''} ${json?.message ?? text}`)
  return json as T
}

// ── 1. 后台登录，找一个真实项目 ──
const identifier = process.env.DEV_ADMIN_IDENTIFIER
const password = process.env.DEV_ADMIN_PASSWORD
if (!identifier || !password) fail('需要 DEV_ADMIN_IDENTIFIER / DEV_ADMIN_PASSWORD（web/.env）')
await call('POST', '/v1/auth/login', { identifier, password })
// 一个账号可能同时属于多个租户（平台 + 客户）；指定 --tenant 时切到那个租户再选项目
if (args.tenant) {
  await call('POST', '/v1/auth/tenant', { tenantId: args.tenant }, true)
  step(`已切到租户 ${args.tenant}`)
}
let projectId = args.project
if (!projectId) {
  const page = await call<{ items: Array<{ id: string; name: string }> }>(
    'GET',
    '/v1/projects?limit=1',
    undefined,
    true,
  )
  const first = page.items[0]
  if (!first) fail('账号下没有项目：先导入数据集（pnpm dataset:import）')
  projectId = first.id
  step(`后台已登录，项目「${first.name}」`)
}

// ── 2. 终端：生成设备密钥（P-256），注册领设备码 ──
const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
const serial = `SIM-${randomBytes(4).toString('hex').toUpperCase()}`
const hardware = {
  fingerprint: createHash('sha256').update(`${serial}|sim|02:00:00:00:00:00`).digest('hex'),
  model: '协议测试客户端',
  manufacturer: null,
  serialNumber: serial,
  macAddress: null,
  osVersion: `Node ${process.versions.node}`,
  appVersion: '0.0.0-sim',
  screen: { widthPx: 1920, heightPx: 1080, densityDpi: null, diagonalInches: null },
}
const reg = await call<{
  registrationId: string
  pollToken: string
  deviceCode: string
  expiresAt: string
}>('POST', '/v1/device-auth/register', {
  hardware,
  publicKey: {
    algorithm: 'ES256',
    spki: publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
  },
})
step(`终端已注册，设备码 ${reg.deviceCode}（${reg.expiresAt} 过期）`)

// ── 3. 激活：路径 B（激活码）或路径 A（后台认领设备码）──
type Poll = {
  state: string
  activation: {
    deviceId: string
    credentialId: string
    slotName: string
    gatewayUrl: string | null
  } | null
}
let activation: Poll['activation']
const slotName = args.name ?? `协议测试 ${serial}`
if (args.path === 'wait') {
  // 等人在后台认领：长轮询到激活或设备码过期
  console.log(`DEVICE_CODE=${reg.deviceCode}`)
  for (;;) {
    const res = await call<Poll>('POST', '/v1/device-auth/poll', {
      registrationId: reg.registrationId,
      pollToken: reg.pollToken,
      waitSeconds: 20,
    })
    if (res.activation) {
      activation = res.activation
      break
    }
    if (res.state !== 'pending') fail(`设备码已 ${res.state}，重新运行换码`)
  }
  step('后台已认领')
} else if (args.code) {
  const res = await call<Poll>('POST', '/v1/device-auth/activate', {
    registrationId: reg.registrationId,
    pollToken: reg.pollToken,
    activationCode: args.code,
  })
  activation = res.activation
} else if (args.path === 'claim') {
  const polling = call<Poll>('POST', '/v1/device-auth/poll', {
    registrationId: reg.registrationId,
    pollToken: reg.pollToken,
    waitSeconds: 20,
  })
  await new Promise((r) => setTimeout(r, 200))
  await call(
    'POST',
    '/v1/device-slots/claim',
    { deviceCode: reg.deviceCode, newSlot: { projectId, name: slotName } },
    true,
  )
  const t0 = Date.now()
  activation = (await polling).activation
  step(`后台认领设备码 → 终端长轮询 ${Date.now() - t0} ms 内收到激活结果`)
} else {
  const created = await call<{ activationCode: { code: string } }>(
    'POST',
    '/v1/device-slots',
    { projectId, name: slotName },
    true,
  )
  step(`后台建设备位「${slotName}」，激活码 ${created.activationCode.code}`)
  const res = await call<Poll>('POST', '/v1/device-auth/activate', {
    registrationId: reg.registrationId,
    pollToken: reg.pollToken,
    activationCode: created.activationCode.code,
  })
  activation = res.activation
}
if (!activation) fail('没有拿到激活结果')
step(`已激活：设备 ${activation.deviceId}，设备位「${activation.slotName}」`)

// ── 4. 设备私钥签名换访问令牌 ──
const timestamp = new Date().toISOString()
const nonce = randomBytes(16).toString('base64url')
const signingInput = [
  'zhijing-device-token',
  activation.deviceId,
  activation.credentialId,
  timestamp,
  nonce,
].join('\n')
const signature = sign('sha256', Buffer.from(signingInput), {
  key: privateKey,
  dsaEncoding: 'der',
}).toString('base64')
const token = await call<{ accessToken: string; gatewayUrl: string | null }>(
  'POST',
  '/v1/device-auth/token',
  {
    deviceId: activation.deviceId,
    credentialId: activation.credentialId,
    timestamp,
    nonce,
    signature,
  },
)
// 当前设备私钥与凭据：凭据轮换后换成新的
let deviceKey = privateKey
let credentialId = activation.credentialId
let accessToken = token.accessToken
const deviceId = activation.deviceId

/** 用当前设备私钥换访问令牌 */
async function exchangeToken() {
  const ts = new Date().toISOString()
  const n = randomBytes(16).toString('base64url')
  const input = ['zhijing-device-token', deviceId, credentialId, ts, n].join('\n')
  const sig = sign('sha256', Buffer.from(input), { key: deviceKey, dsaEncoding: 'der' }).toString(
    'base64',
  )
  const res = await call<{ accessToken: string }>('POST', '/v1/device-auth/token', {
    deviceId,
    credentialId,
    timestamp: ts,
    nonce: n,
    signature: sig,
  })
  accessToken = res.accessToken
  return res.accessToken
}
const gatewayUrl =
  process.env.GATEWAY_URL ?? token.gatewayUrl ?? 'ws://127.0.0.1:8080/v1/device/connect'
step(`已换到访问令牌，连接网关 ${gatewayUrl}`)

// ── 5. 长连接：hello → 心跳 → 等指令 → 回执 ──
let ws = new WebSocket(gatewayUrl, ['zhijing.v1', `bearer.${token.accessToken}`])
const envelope = (type: string, payload: unknown) =>
  JSON.stringify({ v: 1, id: crypto.randomUUID(), type, ts: new Date().toISOString(), payload })
const inbox: Array<{ type: string; payload: Record<string, unknown> }> = []
let waiter: (() => void) | null = null
function wire(socket: WebSocket) {
  socket.addEventListener('message', (e) => {
    const m = JSON.parse(String(e.data)) as { type: string; payload: Record<string, unknown> }
    if (m.type === 'assist.reply') step(`管理员回复：${m.payload.text}`)
    else if (m.type === 'assist.ack')
      step(
        `求助单 ${m.payload.requestId} 状态 ${m.payload.status}${m.payload.handling ? `（${m.payload.handling}）` : ''}`,
      )
    else if (m.type === 'assist.signal') {
      step(`通话信令 ${m.payload.kind}（${m.payload.media}）`)
      if (args['signal-stdio']) console.log(`SIGNAL ${JSON.stringify(m.payload)}`)
    }
    inbox.push(m)
    waiter?.()
  })
  socket.addEventListener('close', (e) => step(`连接关闭 ${e.code} ${e.reason}`))
}
wire(ws)
async function next(type: string, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const i = inbox.findIndex((m) => m.type === type)
    if (i >= 0) return inbox.splice(i, 1)[0] as { type: string; payload: Record<string, unknown> }
    if (Date.now() > deadline) fail(`等 ${type} 超时`)
    await new Promise<void>((r) => {
      waiter = r
      setTimeout(r, 200)
    })
  }
}
await new Promise<void>((resolve, reject) => {
  ws.addEventListener('open', () => resolve())
  ws.addEventListener('error', () => reject(new Error('网关连接失败')))
})
const hello = await next('hello')
step(`收到 hello：会话 ${hello.payload.sessionId}，心跳 ${hello.payload.heartbeatSeconds} 秒`)
// 终端状态：只有指令改得动的量（音量、亮度、亮屏），其余如实报 null（测试客户端读不到）
const state = { seq: 0, volume: 40, brightness: 80, screenOn: true }
const content = new SimContentStore(trustedKeys())
// 设备能力（--capabilities）：只模拟三种组合，板卡如实报未识别
const capabilityPresets = {
  video: { camera: 'external', cameraCount: 1, microphone: 'usb', speaker: true },
  voice: { camera: 'none', cameraCount: 0, microphone: 'builtin', speaker: true },
  text: { camera: 'none', cameraCount: 0, microphone: 'none', speaker: false },
} as const
if (args.capabilities && !(args.capabilities in capabilityPresets))
  fail('--capabilities 只能是 video、voice、text')
const capabilities = args.capabilities
  ? {
      ...capabilityPresets[args.capabilities as keyof typeof capabilityPresets],
      board: { soc: null, key: null, name: null, notes: [] },
      tier: args.capabilities,
      detectedAt: new Date().toISOString(),
    }
  : null
// 时钟偏差在收到 hello 时估一次（终端时间减服务器时间），重连时再估
let clockSkewMs = Date.now() - Date.parse(String(hello.payload.serverTime))
const heartbeatPayload = () => ({
  seq: state.seq++,
  uptimeSeconds: Math.round(process.uptime()),
  network: { type: 'ethernet', signal: null, ip: '127.0.0.1' },
  storageTotalMb: null,
  storageFreeMb: null,
  memoryTotalMb: null,
  memoryFreeMb: null,
  cpuPercent: null,
  temperatureC: null,
  volume: state.volume,
  brightness: state.brightness,
  screenOn: state.screenOn,
  appVersion: '0.0.0-sim',
  // 与真机一致：contentSync.versionLabel() 报「v<序号> <内容哈希前 12 位>」
  contentVersion:
    content.releaseSeq && content.contentHash
      ? `v${content.releaseSeq} ${content.contentHash.slice(0, 12)}`
      : null,
  clockSkewMs,
  ...(capabilities ? { capabilities } : {}),
})
// 断网期间心跳不发、记进本地样本（重连后以 offlineSummary 事件补交）
let offline: { from: string; samples: Array<{ at: string; heartbeat: unknown }> } | null = null
const heartbeat = () => {
  if (offline) {
    offline.samples.push({ at: new Date().toISOString(), heartbeat: heartbeatPayload() })
    return
  }
  if (ws.readyState === WebSocket.OPEN) ws.send(envelope('heartbeat', heartbeatPayload()))
}
heartbeat()
const beat = setInterval(heartbeat, Number(hello.payload.heartbeatSeconds) * 1000)

// 等上线被 api 消费（设备详情变 online）
for (let i = 0; ; i++) {
  const device = await call<{ status: string }>(
    'GET',
    `/v1/devices/${activation.deviceId}`,
    undefined,
    true,
  )
  if (device.status === 'online') break
  if (i > 50) fail('设备没有变成在线：api 是否 RUN_WORKERS=true 在消费上行流？')
  await new Promise((r) => setTimeout(r, 100))
}
step('后台看到设备在线')

// --usage：上线后上报一批互动事件（usageBatch），供数据统计冒烟验证；点位取 ZJ_SIM_USAGE_POI（可空）
/** UUIDv7（契约 idSchema 要求 v7；事件与会话 ID 都用它，否则服务端整批按格式不对丢弃） */
function uuidv7(ms = Date.now()): string {
  const b = randomBytes(16)
  b.writeUIntBE(ms, 0, 6)
  // randomBytes(16) 恒有 16 字节，下标访问在 noUncheckedIndexedAccess 下要显式断言
  b[6] = ((b[6] as number) & 0x0f) | 0x70
  b[8] = ((b[8] as number) & 0x3f) | 0x80
  const h = b.toString('hex')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

if (args.usage) {
  const poiId = process.env.ZJ_SIM_USAGE_POI || null
  const now = Date.now()
  const iso = (ms: number) => new Date(ms).toISOString()
  const ev = (
    type: string,
    sessionId: string,
    at: number,
    extra: Record<string, unknown> = {},
  ) => ({
    id: uuidv7(),
    type,
    sessionId,
    lang: 'zh-Hans',
    releaseSeq: null,
    occurredAt: iso(at),
    objectId: null,
    durationMs: null,
    completed: null,
    toLang: null,
    ...extra,
  })
  const s1 = uuidv7()
  const s2 = uuidv7()
  const events = [
    ev('session.started', s1, now - 30 * 60_000),
    ...(poiId
      ? [
          ev('poi.opened', s1, now - 29 * 60_000, { objectId: poiId }),
          ev('narration.played', s1, now - 28 * 60_000, {
            objectId: poiId,
            durationMs: 60_000,
            completed: true,
          }),
          ev('route.generated', s1, now - 27 * 60_000, { objectId: poiId }),
        ]
      : []),
    ev('session.ended', s1, now - 25 * 60_000, { durationMs: 300_000 }),
    ev('session.started', s2, now - 5 * 60_000),
    ...(poiId ? [ev('poi.opened', s2, now - 4 * 60_000, { objectId: poiId })] : []),
    ev('session.ended', s2, now - 3 * 60_000, { durationMs: 120_000 }),
  ]
  ws.send(
    envelope('event', {
      kind: 'usageBatch',
      level: 'info',
      message: `互动事件 ${events.length} 条`,
      data: { events },
    }),
  )
  step(`已上报互动事件 ${events.length} 条（usageBatch）`)
}

/** 更新内容：本地已是目标 → 直接成功；上一槽就是目标 → 原地切回；否则差分优先，下载、校验、切换 */
async function updateContent(commandId: string, params: UpdateParams) {
  const progress = (stage: string, via: string, bytes: number, total: number) =>
    ws.send(
      envelope('command.ack', {
        commandId,
        phase: 'progress',
        error: null,
        result: { stage, via, bytes, total },
      }),
    )
  if (content.contentHash === params.contentHash)
    return {
      phase: 'succeeded',
      error: null,
      result: { contentHash: params.contentHash, releaseSeq: params.releaseSeq, via: 'none' },
    }
  if (content.switchBack(params.contentHash)) {
    progress('switching', 'full', 0, 0)
    return {
      phase: 'succeeded',
      error: null,
      result: { contentHash: params.contentHash, releaseSeq: params.releaseSeq, via: 'none' },
    }
  }
  try {
    const delta = params.deltas.find((d) => d.baseContentHash === content.contentHash)
    const offer = delta ?? params.full
    const via = delta ? 'delta' : 'full'
    progress('downloading', via, 0, offer.size)
    const zip = await content.download(
      offer,
      (bytes) => progress('downloading', via, bytes, offer.size),
      args.throttle ? Number(args.throttle) : params.maxBytesPerSecond,
    )
    progress('verifying', via, offer.size, offer.size)
    const commit = content.stage(zip, !!delta, params.contentHash)
    progress('switching', via, offer.size, offer.size)
    commit()
    return {
      phase: 'succeeded',
      error: null,
      result: { contentHash: params.contentHash, releaseSeq: params.releaseSeq, via },
    }
  } catch (error) {
    const e = error instanceof SyncError ? error : new SyncError('SWITCH_FAILED', String(error))
    return { phase: 'failed', error: { code: e.code, message: e.message }, result: null }
  }
}

/** 凭据轮换：新密钥对，旧新私钥各签同一原文；成功后用新私钥换令牌并在线续期（不断线） */
async function rotateCredentials() {
  const next = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const spki = next.publicKey.export({ format: 'der', type: 'spki' }).toString('base64')
  const ts = new Date().toISOString()
  const n = randomBytes(16).toString('base64url')
  const input = ['zhijing-device-rotate', deviceId, credentialId, ts, n, 'ES256', spki].join('\n')
  const sigBy = (key: typeof deviceKey) =>
    sign('sha256', Buffer.from(input), { key, dsaEncoding: 'der' }).toString('base64')
  const res = await call<{ credentialId: string }>('POST', '/v1/device-auth/rotate', {
    deviceId,
    credentialId,
    timestamp: ts,
    nonce: n,
    newPublicKey: { algorithm: 'ES256', spki },
    signature: sigBy(deviceKey),
    newSignature: sigBy(next.privateKey),
  })
  deviceKey = next.privateKey
  credentialId = res.credentialId
  ws.send(envelope('auth.refresh', { token: await exchangeToken() }))
  return { credentialId }
}

/** 刷新内容：按期望内容版本对账；需要更新时 api 已（重新）下发 updateContent，网关会推过来 */
async function refreshContent(trigger: 'command' | 'boot' | 'reconnect') {
  return call<{ state: string; releaseSeq: number | null; commandId: string | null }>(
    'POST',
    '/v1/device-auth/content',
    { accessToken, contentHash: content.contentHash ?? null, trigger },
  )
}

/** 断网再重连：离线期心跳记本地，重连后补交 offlineSummary */
async function dropAndReconnect(offlineMs: number) {
  offline = { from: new Date().toISOString(), samples: [] }
  ws.close(1000, 'sim offline')
  // 离线期每秒记一条样本（真实终端按心跳周期记；这里缩短，免得验收要等几个心跳周期）
  const sampler = setInterval(heartbeat, 1000)
  await new Promise((r) => setTimeout(r, offlineMs))
  clearInterval(sampler)
  ws = new WebSocket(gatewayUrl, ['zhijing.v1', `bearer.${await exchangeToken()}`])
  wire(ws)
  await new Promise<void>((resolve, reject) => {
    ws.addEventListener('open', () => resolve())
    ws.addEventListener('error', () => reject(new Error('网关重连失败')))
  })
  const again = await next('hello')
  clockSkewMs = Date.now() - Date.parse(String(again.payload.serverTime))
  const summary = {
    offlineFrom: offline.from,
    offlineTo: new Date().toISOString(),
    samples: offline.samples,
    dropped: 0,
    reboots: 0,
  }
  offline = null
  ws.send(
    envelope('event', {
      kind: 'offlineSummary',
      level: 'info',
      message: `离线 ${Math.round(offlineMs / 1000)} 秒，补报 ${summary.samples.length} 条心跳`,
      data: summary,
    }),
  )
  heartbeat()
  return summary.samples.length
}

// ── 现场求助：确认一次即发出；断网时进本地排队，联网补发（同一本地去重键） ──
const assistQueue: Array<Record<string, unknown>> = []
function raiseAssist(reason: string) {
  const reasons = ['unwell', 'directions', 'lost', 'other']
  if (!reasons.includes(reason)) fail(`--assist 只能是 ${reasons.join('、')}`)
  assistQueue.push({
    localId: `sim${randomBytes(9).toString('base64url')}`,
    reason,
    tier: capabilities?.tier ?? 'text',
    raisedAt: new Date().toISOString(),
    queued: offline !== null,
    lang: 'zh-Hans',
    capabilities,
  })
}
async function flushAssist() {
  while (assistQueue.length) {
    const item = assistQueue[0] as { localId: string; queued: boolean }
    if (ws.readyState !== WebSocket.OPEN) return
    ws.send(envelope('assist.raise', item))
    const ack = await next('assist.ack', 15_000)
    if (ack.payload.localId !== item.localId) fail('assist.ack 的本地去重键不一致')
    assistQueue.shift()
    step(
      `已通知管理员，请在原地稍候（求助单 ${ack.payload.requestId}${item.queued ? '，断网补发' : ''}${ack.payload.merged ? '，并入 60 秒内的同一张单' : ''}）`,
    )
  }
}
// 通话信令桥：标准输入每行一条 payload，发上网关（断线时丢弃并提示，和真机一样由上层重拨）
if (args['signal-stdio']) {
  const { createInterface } = await import('node:readline')
  createInterface({ input: process.stdin }).on('line', (line) => {
    if (!line.trim()) return
    let payload: Record<string, unknown>
    try {
      payload = JSON.parse(line) as Record<string, unknown>
    } catch {
      step('信令桥：这一行不是 JSON，忽略')
      return
    }
    if (ws.readyState !== WebSocket.OPEN) return step('信令桥：网关没连上，信令丢弃')
    ws.send(envelope('assist.signal', payload))
    step(`已发通话信令 ${String(payload.kind)}`)
  })
}

if (args.assist) {
  if (args['assist-offline']) {
    const back = dropAndReconnect(3000)
    raiseAssist(args.assist)
    step('断网：求助进本地排队，屏上显示救援电话')
    await back
  } else raiseAssist(args.assist)
  await flushAssist()
}

/** JPEG 的宽高：找第一个 SOF 段 */
function jpegSize(b: Buffer): { width: number; height: number } | null {
  let i = 2
  while (i + 9 < b.length && b[i] === 0xff) {
    const marker = b[i + 1] as number
    const len = b.readUInt16BE(i + 2)
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker))
      return { height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) }
    i += 2 + len
  }
  return null
}

/** 截屏：把给定 JPEG 当屏幕画面 PUT 到签名地址；回执带字节数与宽高（与安卓端一致） */
async function uploadScreenshot(file: string, uploadUrl: unknown) {
  if (typeof uploadUrl !== 'string' || !uploadUrl)
    return {
      phase: 'failed',
      error: { code: 'no_upload_url', message: '指令没带上传地址' },
      result: null,
    }
  const body = readFileSync(file)
  const res = await fetch(uploadUrl, {
    method: 'PUT',
    headers: { 'content-type': 'image/jpeg' },
    body,
  })
  if (!res.ok)
    return {
      phase: 'failed',
      error: { code: 'upload_failed', message: `上传失败 HTTP ${res.status}` },
      result: null,
    }
  return {
    phase: 'succeeded',
    error: null,
    result: { uploaded: true, bytes: body.length, ...jpegSize(body) },
  }
}

if (args.serve) {
  // 常驻：收到指令先回 received，再按种类执行并回执
  step('常驻中：等指令（Ctrl+C 退出）')
  process.on('SIGTERM', () => {
    clearInterval(beat)
    ws.close(1000, 'bye')
    process.exit(0)
  })
  for (;;) {
    const m = await next('command', 24 * 3600 * 1000)
    const p = m.payload as { commandId: string; kind: string; params: Record<string, unknown> }
    ws.send(
      envelope('command.ack', {
        commandId: p.commandId,
        phase: 'received',
        error: null,
        result: null,
      }),
    )
    let ack: { phase: string; error: { code: string; message: string } | null; result: unknown }
    if (p.kind === 'updateContent') {
      ack = await updateContent(p.commandId, p.params as unknown as UpdateParams)
      ws.send(envelope('command.ack', { commandId: p.commandId, ...ack }))
      heartbeat()
      step(
        `指令 updateContent v${(p.params as unknown as UpdateParams).releaseSeq} → ${ack.phase}${ack.error ? ` ${ack.error.code}` : ''}`,
      )
      continue
    }
    switch (p.kind) {
      case 'setVolume':
        state.volume = Number(p.params.level)
        ack = { phase: 'succeeded', error: null, result: { volume: state.volume } }
        break
      case 'setBrightness':
        state.brightness = Number(p.params.level)
        ack = { phase: 'succeeded', error: null, result: { brightness: state.brightness } }
        break
      case 'screenOff':
      case 'screenOn':
        state.screenOn = p.kind === 'screenOn'
        ack = { phase: 'succeeded', error: null, result: { screenOn: state.screenOn } }
        break
      case 'refreshContent': {
        const r = await refreshContent('command')
        ack = { phase: 'succeeded', error: null, result: r }
        break
      }
      case 'rotateCredentials':
        try {
          ack = { phase: 'succeeded', error: null, result: await rotateCredentials() }
        } catch (error) {
          ack = {
            phase: 'failed',
            error: { code: 'ROTATE_FAILED', message: String(error) },
            result: null,
          }
        }
        break
      case 'screenshot':
        ack = args.screenshot
          ? await uploadScreenshot(args.screenshot, p.params.uploadUrl)
          : {
              phase: 'rejected',
              error: { code: 'unsupported', message: '协议测试客户端没有屏幕，无法截屏' },
              result: null,
            }
        break
      default:
        ack = { phase: 'succeeded', error: null, result: null }
    }
    await new Promise((r) => setTimeout(r, 300))
    ws.send(envelope('command.ack', { commandId: p.commandId, ...ack }))
    heartbeat()
    step(`指令 ${p.kind} → ${ack.phase}`)
  }
}

const sentAt = Date.now()
const command = await call<{ id: string; status: string }>(
  'POST',
  `/v1/devices/${activation.deviceId}/commands`,
  { kind: 'setVolume', params: { level: 55 } },
  true,
)
const received = await next('command')
if (received.payload.commandId !== command.id) fail('收到的指令 ID 不一致')
step(`收到指令 setVolume（下发到终端 ${Date.now() - sentAt} ms，创建时状态 ${command.status}）`)
ws.send(
  envelope('command.ack', { commandId: command.id, phase: 'received', error: null, result: null }),
)
ws.send(
  envelope('command.ack', {
    commandId: command.id,
    phase: 'succeeded',
    error: null,
    result: { volume: 55 },
  }),
)
for (let i = 0; ; i++) {
  const c = await call<{ status: string }>(
    'GET',
    `/v1/device-commands/${command.id}`,
    undefined,
    true,
  )
  if (c.status === 'succeeded') break
  if (i > 50) fail(`指令状态停在 ${c.status}`)
  await new Promise((r) => setTimeout(r, 100))
}
step(`后台看到回执 succeeded（端到端 ${Date.now() - sentAt} ms）`)

/** 后台下一条指令 → 终端收到 → 执行 → 回执，等后台看到最终状态 */
async function roundTrip(
  kind: string,
  params: Record<string, unknown>,
  run: () => Promise<unknown>,
  viaBatch = false,
) {
  const id = viaBatch
    ? (
        await call<{ items: Array<{ command: { id: string } | null; error: unknown }> }>(
          'POST',
          '/v1/device-commands/batch',
          { deviceIds: [deviceId], kind, params },
          true,
        )
      ).items[0]?.command?.id
    : (
        await call<{ id: string }>(
          'POST',
          `/v1/devices/${deviceId}/commands`,
          { kind, params },
          true,
        )
      ).id
  if (!id) fail(`${kind} 没能创建`)
  const m = await next('command')
  if (m.payload.commandId !== id) fail(`${kind}：收到的指令 ID 不一致`)
  const result = await run()
  ws.send(envelope('command.ack', { commandId: id, phase: 'succeeded', error: null, result }))
  for (let i = 0; ; i++) {
    const c = await call<{ status: string }>('GET', `/v1/device-commands/${id}`, undefined, true)
    if (c.status === 'succeeded') break
    if (i > 50) fail(`${kind} 状态停在 ${c.status}`)
    await new Promise((r) => setTimeout(r, 100))
  }
  return result
}

// ── 6. 设备侧加固：批量指令、凭据轮换（不断线）、刷新内容对账、离线心跳补报 ──
await roundTrip('setBrightness', { level: 60 }, async () => ({ brightness: 60 }), true)
step('批量指令 setBrightness → succeeded')

const firstCred = credentialId
await roundTrip('rotateCredentials', {}, rotateCredentials)
if (credentialId === firstCred) fail('凭据没有换')
// 换了凭据后连接还在：再来一条指令照常送达
await roundTrip('setVolume', { level: 45 }, async () => ({ volume: 45 }))
step('凭据轮换 → 新凭据在线续期，连接未断，后续指令照常送达')

const refreshed = (await roundTrip('refreshContent', {}, () => refreshContent('command'))) as {
  state: string
}
if (!['none', 'current', 'update', 'waiting'].includes(refreshed.state))
  fail(`刷新内容返回了未知状态 ${refreshed.state}`)
step(`刷新内容 → 按期望版本对账：${refreshed.state}`)

const since = new Date(Date.now() - 1000).toISOString()
const samples = await dropAndReconnect(3500)
for (let i = 0; ; i++) {
  const h = await call<{ items: Array<{ backfilled: boolean }> }>(
    'GET',
    `/v1/devices/${deviceId}/heartbeats?since=${encodeURIComponent(since)}&limit=100`,
    undefined,
    true,
  )
  const n = h.items.filter((x) => x.backfilled).length
  if (n === samples && n > 0) break
  if (i > 50) fail(`离线补报：后台只看到 ${n}/${samples} 条`)
  await new Promise((r) => setTimeout(r, 100))
}
step(`断网重连 → 补报 ${samples} 条离线心跳，后台历史可见`)

clearInterval(beat)
ws.close(1000, 'done')
await new Promise((r) => setTimeout(r, 300))
console.log(
  `✓ 设备闭环通过（路径 ${args.path === 'claim' ? 'A 设备码认领' : 'B 激活码'}；含批量指令、凭据轮换、刷新内容、离线补报）`,
)
process.exit(0)
