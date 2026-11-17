/**
 * 设备页的纯逻辑（无 React、无浏览器依赖，便于单测）：
 * 设备位 + 设备合成一张表、筛选与计数、设备码容错、批量命名、指令与健康的说法。
 */
import {
  DEVICE_CODE_ALPHABET,
  DEVICE_CODE_LENGTH,
  type Device,
  type DeviceCommand,
  type DeviceCommandKind,
  type DeviceCommandStatus,
  type DeviceHealthIssue,
  type DeviceSlot,
  type IssuedActivationCode,
} from '@zhijing/contract'

/** 一行的状态：待安装（设备位未激活）、在线、离线、从未上线、告警、故障 */
export type RowState = 'pending' | 'online' | 'offline' | 'never' | 'warning' | 'fault'

export interface FleetRow {
  /** 行 ID：有设备位用设备位 ID，没有设备位的旧设备用设备 ID */
  id: string
  name: string
  slot: DeviceSlot | null
  device: Device | null
  state: RowState
}

export function rowState(device: Device | null): RowState {
  if (!device) return 'pending'
  // 健康问题只对还连着的设备有意义；离线优先报离线
  if (device.status === 'online') {
    if (device.health === 'critical') return 'fault'
    if (device.health === 'warning') return 'warning'
    return 'online'
  }
  return device.status
}

/** 设备位与设备合成一张表：已停用的设备位、已退役的设备不列 */
export function mergeFleet(slots: readonly DeviceSlot[], devices: readonly Device[]): FleetRow[] {
  const byId = new Map(devices.map((d) => [d.id, d] as const))
  const used = new Set<string>()
  const rows: FleetRow[] = []
  for (const s of slots) {
    if (s.status === 'retired') continue
    const device = s.currentDeviceId ? (byId.get(s.currentDeviceId) ?? null) : null
    if (device) used.add(device.id)
    rows.push({ id: s.id, name: s.name, slot: s, device, state: rowState(device) })
  }
  for (const d of devices) {
    if (used.has(d.id) || d.lifecycle === 'retired') continue
    // 设备位已列出但 currentDeviceId 还没跟上（实时事件先到一步）：按 slotId 合进去
    const host = d.slotId ? rows.find((r) => r.slot?.id === d.slotId && !r.device) : undefined
    if (host) {
      host.device = d
      host.state = rowState(d)
      continue
    }
    rows.push({ id: d.id, name: d.name, slot: null, device: d, state: rowState(d) })
  }
  return rows
}

export type FleetFilter = 'all' | 'pending' | 'online' | 'offline' | 'alert' | 'retired'

export const FILTER_LABEL: Record<FleetFilter, string> = {
  all: '全部',
  pending: '待安装',
  online: '在线',
  offline: '离线',
  alert: '告警',
  retired: '已退役',
}

export function matchesFilter(row: FleetRow, filter: FleetFilter): boolean {
  switch (filter) {
    case 'all':
      return true
    case 'pending':
      return row.state === 'pending'
    case 'online':
      return row.state === 'online' || row.state === 'warning' || row.state === 'fault'
    case 'offline':
      return row.state === 'offline' || row.state === 'never'
    case 'alert':
      return row.state === 'warning' || row.state === 'fault'
    case 'retired':
      // 已退役行不进主表（mergeFleet 本就不列），由页面用退役设备单独成行
      return false
  }
}

export function countByFilter(rows: readonly FleetRow[]): Record<FleetFilter, number> {
  const out: Record<FleetFilter, number> = {
    all: 0,
    pending: 0,
    online: 0,
    offline: 0,
    alert: 0,
    retired: 0,
  }
  for (const r of rows)
    for (const f of Object.keys(out) as FleetFilter[]) if (matchesFilter(r, f)) out[f] += 1
  return out
}

/** 搜索：名称、资产编号、序列号、MAC、IP、激活码末 4 位 */
export function matchesQuery(row: FleetRow, query: string): boolean {
  const q = query.trim().toLowerCase()
  if (!q) return true
  const d = row.device
  return [
    row.name,
    d?.assetTag,
    d?.serialNumber,
    d?.macAddress,
    d?.ipAddress,
    row.slot?.activationCode?.hint,
  ].some((v) => v?.toLowerCase().includes(q))
}

/** URL 里的 ?status=（⌘K「列出离线设备」）→ 筛选 */
export function filterFromStatus(raw: string | null | undefined): FleetFilter {
  switch (raw) {
    case 'online':
    case 'offline':
    case 'pending':
    case 'alert':
      return raw
    case 'never':
      return 'offline'
    case 'fault':
    case 'warning':
      return 'alert'
    default:
      return 'all'
  }
}

// ── 设备码输入 ──

const CONFUSABLE: Record<string, string> = { '0': '0', O: 'O', '1': '1', I: 'I' }

export interface DeviceCodeInput {
  /** 规范化后的码（大写、去空格与连字符、全角转半角） */
  code: string
  /** 可以提交 */
  valid: boolean
  /** 给人看的问题；没有问题为 undefined */
  problem?: string
}

/**
 * 终端屏幕上的 6 位设备码：容忍小写、空格、连字符、全角。字母表本身去掉了 0 O 1 I，
 * 输了这几个字符时不猜（猜错会认领到别人的终端），直接告诉用户屏幕上不会出现它们。
 */
export function parseDeviceCodeInput(raw: string): DeviceCodeInput {
  const code = raw
    .normalize('NFKC')
    .replace(/[\s\-–—_.·]/g, '')
    .toUpperCase()
  const bad = [...new Set([...code].filter((ch) => !DEVICE_CODE_ALPHABET.includes(ch)))]
  if (bad.length) {
    const confusable = bad.filter((ch) => ch in CONFUSABLE)
    return {
      code,
      valid: false,
      problem: confusable.length
        ? `设备码里没有 ${confusable.join('、')}：屏幕上看着像的，多半是 ${confusable.map(lookalike).join('、')}`
        : `设备码只有数字 2–9 和字母，没有「${bad.join('')}」`,
    }
  }
  if (code.length > DEVICE_CODE_LENGTH)
    return {
      code,
      valid: false,
      problem: `设备码是 ${DEVICE_CODE_LENGTH} 位，多了 ${code.length - DEVICE_CODE_LENGTH} 位`,
    }
  if (code.length < DEVICE_CODE_LENGTH) return { code, valid: false }
  return { code, valid: true }
}

function lookalike(ch: string): string {
  switch (ch) {
    case '0':
    case 'O':
      return 'D 或 Q'
    case '1':
    case 'I':
      return 'L 或 7'
    default:
      return ch
  }
}

/** 设备码分两组显示：ABC DEF（6 位按 3+3，分组宽度跟着常量走） */
const DEVICE_CODE_GROUP = Math.ceil(DEVICE_CODE_LENGTH / 2)
export const groupDeviceCode = (code: string) =>
  code.replace(new RegExp(`(.{${DEVICE_CODE_GROUP}})(?=.)`), '$1 ')

// ── 批量命名 ──

export interface NamingRule {
  prefix: string
  start: number
  count: number
  /** 序号补零到几位（0 = 不补） */
  pad: number
}

export function batchNames(rule: NamingRule): string[] {
  const out: string[] = []
  for (let i = 0; i < rule.count; i += 1) {
    const n = String(rule.start + i)
    out.push(`${rule.prefix}${rule.pad > 0 ? n.padStart(rule.pad, '0') : n}`)
  }
  return out
}

/** 激活码分组：XXXX-XXXX-XXXX */
export const formatCode = (code: string) =>
  code
    .replace(/[\s-]/g, '')
    .toUpperCase()
    .replace(/(.{4})(?=.)/g, '$1-')

/** 导出表格的行：设备位、激活码、有效期至、所属空间 */
export function codeSheetRows(
  codes: readonly IssuedActivationCode[],
  spaceName: (slotId: string) => string,
  formatDate: (iso: string) => string,
): string[][] {
  return codes.map((c) => [
    c.slotName,
    formatCode(c.code),
    formatDate(c.expiresAt),
    spaceName(c.slotId),
  ])
}

// ── 指令 ──

export const COMMAND_LABEL: Record<DeviceCommandKind, string> = {
  reboot: '重启',
  screenshot: '截屏',
  setVolume: '调音量',
  setBrightness: '调亮度',
  setPowerSchedule: '定时开关机',
  refreshContent: '刷新内容',
  updateContent: '更新内容',
  screenOff: '关屏',
  screenOn: '开屏',
  rotateCredentials: '轮换凭据',
}

export const COMMAND_STATUS_LABEL: Record<DeviceCommandStatus, string> = {
  queued: '排队中',
  delivered: '已送达',
  acknowledged: '执行中',
  succeeded: '成功',
  failed: '失败',
  rejected: '终端拒绝',
  expired: '已过期',
  cancelled: '已取消',
}

export type CommandTone = 'progress' | 'success' | 'danger' | 'muted'

export function commandTone(status: DeviceCommandStatus): CommandTone {
  switch (status) {
    case 'succeeded':
      return 'success'
    case 'failed':
    case 'rejected':
      return 'danger'
    case 'expired':
    case 'cancelled':
      return 'muted'
    default:
      return 'progress'
  }
}

/** 指令一句话：「调音量到 55」「定时开关机：周一至周五 08:00–18:00」 */
export function describeCommand(c: Pick<DeviceCommand, 'kind' | 'params'>): string {
  const p = c.params as Record<string, unknown>
  switch (c.kind) {
    case 'setVolume':
    case 'setBrightness':
      return typeof p.level === 'number'
        ? `${COMMAND_LABEL[c.kind]}到 ${p.level}`
        : COMMAND_LABEL[c.kind]
    case 'setPowerSchedule': {
      const rules = Array.isArray(p.rules)
        ? (p.rules as { days: number[]; on: string; off: string }[])
        : []
      if (rules.length === 0) return '取消定时开关机'
      return `定时开关机：${rules.map((r) => `${daysLabel(r.days)} ${r.on}–${r.off}`).join('；')}`
    }
    default:
      return COMMAND_LABEL[c.kind]
  }
}

const WEEKDAY = ['一', '二', '三', '四', '五', '六', '日']

/** ISO 星期列表 → 「周一至周五」「周六、周日」「每天」 */
export function daysLabel(days: readonly number[]): string {
  const d = [...new Set(days)].filter((x) => x >= 1 && x <= 7).sort((a, b) => a - b)
  if (d.length === 7) return '每天'
  if (d.length === 0) return '—'
  const contiguous = d.every((x, i) => i === 0 || x === (d[i - 1] as number) + 1)
  if (contiguous && d.length >= 3)
    return `周${WEEKDAY[(d[0] as number) - 1]}至周${WEEKDAY[(d[d.length - 1] as number) - 1]}`
  return d.map((x) => `周${WEEKDAY[x - 1]}`).join('、')
}

/** 指令需要的权限点（与接口一致：重启类要 reboot，截屏要 screenshot） */
export function commandPermissions(kind: DeviceCommandKind): string[] {
  const base = ['device.command.create']
  if (
    kind === 'reboot' ||
    kind === 'screenOff' ||
    kind === 'screenOn' ||
    kind === 'setPowerSchedule'
  )
    return [...base, 'device.unit.reboot']
  if (kind === 'screenshot') return [...base, 'device.unit.screenshot']
  return base
}

// ── 健康 ──

/** 规则版健康问题 → 建议（问题本身的说法由服务端规则给出） */
const ADVICE: Record<string, string> = {
  temperature_high: '检查机柜风扇和通风口，避免阳光直射屏体；持续过热先远程关屏降温',
  storage_low: '清理终端缓存或减小视频码率；下一次内容推送前处理',
  memory_low: '远程重启可暂时恢复；反复出现请联系终端供应商',
  clock_skew: '检查终端网络能否访问时间服务器（NTP），偏差会让定时开关机错时',
  reboot_loop: '先看指令历史和终端事件里的崩溃原因；必要时停用该设备位，派人现场检查',
  connection_flapping: '检查现场网线或 Wi-Fi 信号；频繁重连会让指令送达变慢',
}

export function adviceFor(issue: DeviceHealthIssue): string | undefined {
  return ADVICE[issue.code]
}

/** 健康结论一句话 */
export function healthSummary(device: Device): {
  tone: 'ok' | 'warning' | 'critical' | 'unknown'
  text: string
} {
  // S4 返工二：已退役的机器不再体检——别再按 last_seen 把刚退役的算成
  // 「还没收到心跳，上线后自动体检」，一律中性口径（灰色虚线圈）
  if (device.lifecycle !== 'active') return { tone: 'unknown', text: '已退役，不再体检' }
  if (device.status !== 'online' && device.health === 'unknown')
    return { tone: 'unknown', text: '还没收到心跳，上线后自动体检' }
  switch (device.health) {
    case 'ok':
      return { tone: 'ok', text: '最近一次心跳各项正常' }
    case 'warning':
      return { tone: 'warning', text: `有 ${device.healthIssues.length} 项需要留意` }
    case 'critical':
      return { tone: 'critical', text: '有严重问题，建议尽快处理' }
    default:
      return { tone: 'unknown', text: '还没收到心跳，上线后自动体检' }
  }
}

/** 朝向角 → 八方位说法 */
export function headingLabel(deg: number | null | undefined): string {
  if (deg === null || deg === undefined) return '未设定'
  const names = ['北', '东北', '东', '东南', '南', '西南', '西', '西北']
  const i = Math.round((((deg % 360) + 360) % 360) / 45) % 8
  return `朝${names[i]}（${Math.round(deg)}°）`
}

/** 存储与内存：12.4 GB / 830 MB */
export function formatMb(mb: number | null | undefined): string {
  if (mb === null || mb === undefined) return '—'
  return mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${mb} MB`
}

// ── 批量指令 ──

/** 设备页多选后能批量下发的指令（顺序即工具栏顺序） */
export const BATCH_KINDS = ['reboot', 'refreshContent', 'screenshot', 'rotateCredentials'] as const
export type BatchKind = (typeof BATCH_KINDS)[number]

/** 批量确认框里的后果说明 */
export const BATCH_COPY: Record<BatchKind, { body: string; danger: boolean }> = {
  reboot: { body: '每台黑屏约 1 分钟，期间游客看不到导览', danger: true },
  refreshContent: {
    body: '终端按后台最新一次发布对账，版本不一致的会自动开始更新，已是最新的不动',
    danger: false,
  },
  screenshot: { body: '截取终端当前画面，原图上传后可逐台查看', danger: false },
  rotateCredentials: {
    body: '终端生成新密钥并作废旧凭据，长连接不断；终端每 30 天也会自动轮换一次',
    danger: false,
  },
}

/** 指令已完结（不会再变） */
export function isFinalStatus(status: DeviceCommandStatus): boolean {
  return ['succeeded', 'failed', 'rejected', 'expired', 'cancelled'].includes(status)
}

export interface BatchProgress {
  total: number
  succeeded: number
  failed: number
  inFlight: number
  /** 排队等设备上线 */
  queued: number
  done: boolean
}

/**
 * 批量进度：建指令失败（command 为 null）算失败；排队中单列（离线设备上线后才执行），
 * 其余未完结的算执行中。全部完结或只剩排队时 done。
 */
export function batchProgress(
  items: readonly { command: Pick<DeviceCommand, 'status'> | null }[],
): BatchProgress {
  const p = { total: items.length, succeeded: 0, failed: 0, inFlight: 0, queued: 0 }
  for (const it of items) {
    const s = it.command?.status
    if (!s || s === 'failed' || s === 'rejected' || s === 'expired') p.failed++
    else if (s === 'succeeded') p.succeeded++
    else if (s === 'cancelled') p.failed++
    else if (s === 'queued') p.queued++
    else p.inFlight++
  }
  return { ...p, done: p.inFlight === 0 }
}

// ── 内容版本 ──

export type ContentState = 'none' | 'current' | 'update' | 'waiting' | 'failed' | 'unknown'

export interface ContentStatusLike {
  current: string | null
  desired: {
    releaseSeq: number
    contentHash: string
    rolloutStatus: string
    targetStatus: string
    targetErrorCode?: string | null
    targetErrorMessage?: string | null
    targetRetryCount?: number
  } | null
  upToDate: boolean | null
}

/**
 * 设备内容是否最新（与终端「刷新内容」对账的结果同名）：
 * none 没有面向本机的下发；current 已是期望版本（终端序号、哈希都能对上）；
 * waiting 有下发但还没轮到本机（本批未到、下发暂停、自动重发待派发）；
 * failed 下发失败且自动重发已用尽（I4：单独成态，不再混进 waiting 显示成
 * 「等待下发」，详情页要给出原因与重新下发入口）；update 正在或应当更新；
 * unknown 下发已标 active，但终端没报或版本串认不出——不能冒充「已是最新」。
 */
export function contentState(s: ContentStatusLike): ContentState {
  if (!s.desired) return 'none'
  if (s.upToDate === true) return 'current'
  if (s.desired.targetStatus === 'failed') return 'failed'
  if (s.desired.targetStatus === 'pending' || s.desired.rolloutStatus === 'paused') return 'waiting'
  if (s.upToDate === false) return 'update'
  if (s.desired.targetStatus === 'active') return 'unknown'
  return 'update'
}

export const CONTENT_STATE_LABEL: Record<ContentState, string> = {
  none: '没有下发',
  current: '已是最新',
  update: '待更新',
  waiting: '等待下发',
  failed: '下发失败',
  unknown: '版本未知',
}

/** 刷新内容指令回执里的对账结果 → 一句话 */
export function refreshResultText(result: Record<string, unknown> | null): string | null {
  const state = result?.state
  if (typeof state !== 'string') return null
  const seq = typeof result?.releaseSeq === 'number' ? ` v${result.releaseSeq}` : ''
  switch (state) {
    case 'current':
      return `已是最新${seq}`
    case 'update':
      return `已开始更新到${seq || '最新版'}`
    case 'waiting':
      return `等待下发${seq}`
    case 'none':
      return '还没有发布过内容'
    default:
      return null
  }
}

/** 凭据下次自动轮换：上次轮换（没有则激活时间）+ 周期 */
export function nextRotation(from: string | null, days: number): Date | null {
  if (!from) return null
  return new Date(Date.parse(from) + days * 86_400_000)
}

/**
 * 设备列表「下发」一行（t3h）：最近一次下发里这台设备走到哪了。
 * 终端收到后自动装、装完回执；失败的服务端按 5/10/20/40/60 秒退避自动重发，满 5 次才判失败。
 * 返回 null = 这次下发不涉及本机。
 */
export function syncLabel(
  t:
    | {
        status: string
        retryCount?: number | undefined
        errorCode: string | null
        errorMessage: string | null
        deliveredAt?: string | null | undefined
      }
    | undefined,
): { text: string; tone: 'progress' | 'success' | 'danger' | 'muted' } | null {
  if (!t) return null
  const retries = t.retryCount ?? 0
  switch (t.status) {
    case 'active':
      return { text: '已更新', tone: 'success' }
    case 'failed':
      return {
        text: retries > 0 ? `下发失败（已自动重试 ${retries} 次）` : '下发失败',
        tone: 'danger',
      }
    case 'pending':
      return t.errorCode === 'AUTO_RESEND'
        ? { text: `失败，等待第 ${retries + 1} 次重试`, tone: 'danger' }
        : { text: '排队下发', tone: 'muted' }
    case 'cancelled':
    case 'superseded':
      return null
    case 'queued':
      // 还没送进网关（多为离线）：上线后自动补发，和发布页「待送达」同一口径
      if (!t.deliveredAt) return { text: '待送达，上线后自动更新', tone: 'muted' }
      return { text: retries > 0 ? `重试中（第 ${retries} 次）` : '更新中', tone: 'progress' }
    default:
      return { text: retries > 0 ? `重试中（第 ${retries} 次）` : '更新中', tone: 'progress' }
  }
}

/**
 * 当前页签要列哪些行（t3h）：「已退役」页签只看退役；其余页签不列退役；
 * 「全部」把退役的排在最后一起看。
 */
export function visibleFleetRows(
  active: readonly FleetRow[],
  retired: readonly FleetRow[],
  filter: FleetFilter,
  match: (r: FleetRow) => boolean,
): FleetRow[] {
  if (filter === 'retired') return retired.filter(match)
  const rows = active.filter((r) => matchesFilter(r, filter) && match(r))
  return filter === 'all' ? [...rows, ...retired.filter(match)] : rows
}
