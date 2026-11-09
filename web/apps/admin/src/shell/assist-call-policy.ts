import type { AssistSignalPayload, AssistTier } from '@zhijing/contract'

/**
 * 现场求助通话的纯逻辑（不碰浏览器 API，单测见 test/assist-call-policy.test.ts）：
 * - callOptions：按终端能力档与本机摄像头 / 麦克风决定「接听视频」「接听语音」能不能点、为什么；
 * - callPlan：实际怎么打（终端没摄像头 → 只发管理员画面；管理员没摄像头 → 降为语音）；
 * - callReducer：通话状态机（准备 → 呼叫 → 连接 → 通话中 → 结束），信令与 ICE 事件都喂给它；
 * - weakStep / sampleFromStats：getStats 判弱网（丢包或 RTT 超阈值持续若干秒 → 降语音并发 degrade）。
 * 协议（以契约与 api 为准）：后台接单（接听视频 / 语音）时 api 给终端响铃（ring 带 ICE）；后台随后生成 callId
 * 发 offer，终端回 answer；双方互发 candidate；degrade 双方停发视频、不重新协商；hangup 挂断。不录像。
 */

export type CallMedia = 'video' | 'voice'

/** 本机（管理员浏览器）有没有摄像头、麦克风；null = 还没查到 */
export interface LocalDevices {
  camera: boolean
  microphone: boolean
}

export interface CallOption {
  enabled: boolean
  /** 按钮下方的说明；null 不显示 */
  note: string | null
}

export interface CallOptions {
  video: CallOption & { oneWay: boolean }
  voice: CallOption
  /** 两个按钮共用的一句说明（都不能点时） */
  note: string | null
}

const off = (note: string | null): CallOption => ({ enabled: false, note })

/** 终端能力档 + 本机设备 → 两个接听按钮能不能点 */
export function callOptions(
  tier: AssistTier,
  local: LocalDevices | null,
  supported = true,
): CallOptions {
  const both = (note: string): CallOptions => ({
    video: { ...off(null), oneWay: false },
    voice: off(null),
    note,
  })
  if (tier === 'text' || tier === 'alarm')
    return both('这台终端不能通话（没有麦克风或扬声器），请回文字或去现场')
  if (!supported) return both('这个浏览器不能通话（需要 HTTPS 与较新的浏览器），请回文字或去现场')
  if (!local) return both('正在检查这台电脑的麦克风和摄像头')
  if (!local.microphone) return both('这台电脑没有可用的麦克风，接不了通话；请回文字或去现场')
  const voice: CallOption = { enabled: true, note: null }
  if (tier === 'voice') {
    if (!local.camera)
      return {
        video: { ...off('终端和这台电脑都没有摄像头，只能接听语音'), oneWay: false },
        voice,
        note: null,
      }
    return {
      video: { enabled: true, note: '终端没有摄像头：游客能看到你，你只听得到游客', oneWay: true },
      voice,
      note: null,
    }
  }
  if (!local.camera)
    return {
      video: { ...off('这台电脑没有摄像头，视频降为语音：请接听语音'), oneWay: false },
      voice,
      note: null,
    }
  return { video: { enabled: true, note: null, oneWay: false }, voice, note: null }
}

export interface CallPlan {
  media: CallMedia
  /** 管理员发不发画面 */
  sendVideo: boolean
  /** 收不收终端画面 */
  recvVideo: boolean
}

/** 实际通话方式：cameraOk = 本机摄像头真的打开了（权限被拒、被占用都算没有） */
export function callPlan(choice: CallMedia, tier: AssistTier, cameraOk: boolean): CallPlan {
  if (choice === 'voice' || !cameraOk) return { media: 'voice', sendVideo: false, recvVideo: false }
  return { media: 'video', sendVideo: true, recvVideo: tier === 'video' }
}

// ───────────────────────── 状态机 ─────────────────────────

export type CallPhase = 'idle' | 'preparing' | 'calling' | 'connecting' | 'connected' | 'ended'

export type CallEndReason =
  | 'local' // 管理员挂断
  | 'remote' // 终端挂断
  | 'closed' // 单子解决 / 误报 / 被别人处理
  | 'no_media' // 本机麦克风打不开
  | 'no_answer' // 终端没应答
  | 'network' // 连接断了
  | 'failed' // 接单或信令失败

export interface CallState {
  phase: CallPhase
  requestId: string | null
  callId: string | null
  /** 想打的方式（按钮） */
  choice: CallMedia | null
  plan: CallPlan | null
  muted: boolean
  /** 弱网降为语音：local 本机判的，remote 终端发来的 */
  degraded: 'local' | 'remote' | null
  /** 管理员没摄像头，视频改成了语音 */
  cameraFallback: boolean
  startedAt: number | null
  connectedAt: number | null
  endedAt: number | null
  endReason: CallEndReason | null
  /** 连接中途掉线、正在恢复 */
  unstable: boolean
}

export const idleCall: CallState = {
  phase: 'idle',
  requestId: null,
  callId: null,
  choice: null,
  plan: null,
  muted: false,
  degraded: null,
  cameraFallback: false,
  startedAt: null,
  connectedAt: null,
  endedAt: null,
  endReason: null,
  unstable: false,
}

export type CallEvent =
  | { type: 'start'; requestId: string; callId: string; choice: CallMedia; at: number }
  | { type: 'media'; plan: CallPlan }
  | { type: 'offer_sent' }
  | { type: 'answer' }
  | { type: 'ice'; state: RTCIceConnectionState; at: number }
  | { type: 'degrade'; by: 'local' | 'remote' }
  | { type: 'mute'; muted: boolean }
  | { type: 'end'; reason: CallEndReason; at: number }
  | { type: 'reset' }

export const isLive = (s: CallState) =>
  s.phase === 'preparing' ||
  s.phase === 'calling' ||
  s.phase === 'connecting' ||
  s.phase === 'connected'

export function callReducer(s: CallState, e: CallEvent): CallState {
  switch (e.type) {
    case 'start':
      // 一个标签页同时只打一通
      if (isLive(s)) return s
      return {
        ...idleCall,
        phase: 'preparing',
        requestId: e.requestId,
        callId: e.callId,
        choice: e.choice,
        startedAt: e.at,
      }
    case 'media':
      if (s.phase !== 'preparing') return s
      return {
        ...s,
        plan: e.plan,
        cameraFallback: s.choice === 'video' && e.plan.media === 'voice',
      }
    case 'offer_sent':
      return s.phase === 'preparing' ? { ...s, phase: 'calling' } : s
    case 'answer':
      return s.phase === 'calling' ? { ...s, phase: 'connecting' } : s
    case 'ice': {
      if (!isLive(s) || s.phase === 'preparing') return s
      if (e.state === 'connected' || e.state === 'completed')
        return { ...s, phase: 'connected', connectedAt: s.connectedAt ?? e.at, unstable: false }
      if (e.state === 'disconnected') return s.phase === 'connected' ? { ...s, unstable: true } : s
      if (e.state === 'failed' || e.state === 'closed')
        return { ...s, phase: 'ended', endReason: 'network', endedAt: e.at, unstable: false }
      return s
    }
    case 'degrade':
      if (!isLive(s) || !s.plan || s.plan.media === 'voice' || s.degraded) return s
      return {
        ...s,
        degraded: e.by,
        plan: { media: 'voice', sendVideo: false, recvVideo: false },
      }
    case 'mute':
      return isLive(s) ? { ...s, muted: e.muted } : s
    case 'end':
      if (!isLive(s)) return s
      return { ...s, phase: 'ended', endReason: e.reason, endedAt: e.at, unstable: false }
    case 'reset':
      return isLive(s) ? s : idleCall
  }
}

/** 终端发来的信令是不是这通电话的（requestId、callId 都对上，且电话还在打）；ring 只由 api 发给终端，后台不认 */
export function acceptsSignal(
  s: CallState,
  signal: Pick<AssistSignalPayload, 'requestId' | 'callId' | 'kind'>,
): boolean {
  if (!isLive(s) || signal.kind === 'ring' || signal.kind === 'offer') return false
  return signal.requestId === s.requestId && signal.callId === s.callId
}

/** 通话时长：0:05 → 「00:05」，一小时以上「1:02:05」 */
export function formatCallDuration(ms: number): string {
  const t = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(t / 3600)
  const m = Math.floor((t % 3600) / 60)
  const s = t % 60
  const mm = String(m).padStart(2, '0')
  const ss = String(s).padStart(2, '0')
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`
}

export const phaseLabels: Record<CallPhase, string> = {
  idle: '未通话',
  preparing: '正在打开麦克风和摄像头',
  calling: '正在呼叫终端',
  connecting: '终端已应答，正在连接',
  connected: '通话中',
  ended: '通话已结束',
}

export const endReasonLabels: Record<CallEndReason, string> = {
  local: '你已挂断',
  remote: '终端挂断了',
  closed: '求助单已关闭',
  no_media: '打不开这台电脑的麦克风（检查浏览器权限）',
  no_answer: '终端没有应答',
  network: '连接断开',
  failed: '没能接通',
}

// ───────────────────────── 弱网 ─────────────────────────

/** 弱网阈值：丢包率超 10% 或往返超 800 毫秒，连续 6 秒 → 降为语音 */
export const WEAK_NETWORK = { lossRatio: 0.1, rttMs: 800, holdMs: 6000 } as const

export interface NetSample {
  at: number
  /** 收到的所有流累计丢包 / 收包（音频 + 视频） */
  packetsLost: number
  packetsReceived: number
  /** 当前选中候选对的往返时延（毫秒）；拿不到为 null */
  rttMs: number | null
}

export interface WeakState {
  prev: NetSample | null
  badSince: number | null
}

export const weakIdle: WeakState = { prev: null, badSince: null }

export interface WeakResult {
  state: WeakState
  /** 这一段的丢包率；第一笔或没有新包时为 null */
  loss: number | null
  /** 坏到该降级了 */
  weak: boolean
}

/** 喂一笔样本：用和上一笔的差值算这一段丢包率；坏的状态持续 holdMs 才判弱网，中间好一次就重新计时 */
export function weakStep(
  s: WeakState,
  sample: NetSample,
  limits: { lossRatio: number; rttMs: number; holdMs: number } = WEAK_NETWORK,
): WeakResult {
  let loss: number | null = null
  if (s.prev) {
    const lost = Math.max(0, sample.packetsLost - s.prev.packetsLost)
    const got = Math.max(0, sample.packetsReceived - s.prev.packetsReceived)
    if (lost + got > 0) loss = lost / (lost + got)
  }
  const bad =
    (loss !== null && loss > limits.lossRatio) ||
    (sample.rttMs !== null && sample.rttMs > limits.rttMs)
  const badSince = bad ? (s.badSince ?? sample.at) : null
  return {
    state: { prev: sample, badSince },
    loss,
    weak: badSince !== null && sample.at - badSince >= limits.holdMs,
  }
}

/** getStats 的条目 → 样本（只读用到的几个字段，便于单测） */
export function sampleFromStats(stats: Iterable<Record<string, unknown>>, at: number): NetSample {
  let packetsLost = 0
  let packetsReceived = 0
  let rttMs: number | null = null
  let fallbackRtt: number | null = null
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
  for (const r of stats) {
    if (r.type === 'inbound-rtp') {
      packetsLost += Math.max(0, num(r.packetsLost) ?? 0)
      packetsReceived += num(r.packetsReceived) ?? 0
    } else if (r.type === 'candidate-pair' && r.state === 'succeeded') {
      const rtt = num(r.currentRoundTripTime)
      if (rtt === null) continue
      if (r.nominated === true || r.selected === true) rttMs = rtt * 1000
      else fallbackRtt ??= rtt * 1000
    } else if (r.type === 'remote-inbound-rtp' && fallbackRtt === null) {
      const rtt = num(r.roundTripTime)
      if (rtt !== null) fallbackRtt = rtt * 1000
    }
  }
  return { at, packetsLost, packetsReceived, rttMs: rttMs ?? fallbackRtt }
}
