import type { AssistSignalKind, AssistSignalPayload, AssistTier } from '@zhijing/contract'
import { uuidv7 } from '@zhijing/core'
import { useSyncExternalStore } from 'react'
import { api } from '../api/client.ts'
import { onAssistSignal } from './assist-call-bus.ts'
import {
  acceptsSignal,
  type CallEndReason,
  type CallEvent,
  type CallMedia,
  type CallState,
  callPlan,
  callReducer,
  idleCall,
  isLive,
  type LocalDevices,
  sampleFromStats,
  type WeakState,
  weakIdle,
  weakStep,
} from './assist-call-policy.ts'

/**
 * 现场求助通话（后台浏览器一端，WebRTC）。一个标签页一个实例：弹窗与求助记录详情看的是同一通电话。
 * 流程：先打开本机麦克风（视频再开摄像头）→ 待接时接单（api 给终端响铃，ring 带 ICE）→ 取 ICE 服务器
 * → 生成 callId 发 offer → 终端回 answer → 互发 candidate → 通话中。
 * 终端没摄像头时视频只发不收；本机摄像头打不开降为语音；getStats 判弱网后停发视频、发 degrade（不重新协商）。
 * 不录像：媒体只在 RTCPeerConnection 里走，不落盘不上传。挂断、单子关闭、页面关闭都释放麦克风和摄像头。
 */

const ANSWER_TIMEOUT_MS = 45_000
const STATS_EVERY_MS = 1000

export interface CallView {
  state: CallState
  local: MediaStream | null
  remote: MediaStream | null
}

let view: CallView = { state: idleCall, local: null, remote: null }
const listeners = new Set<() => void>()
const emit = () => {
  for (const l of listeners) l()
}
const setView = (patch: Partial<CallView>) => {
  view = { ...view, ...patch }
  emit()
}
const dispatch = (e: CallEvent) => {
  const next = callReducer(view.state, e)
  if (next !== view.state) setView({ state: next })
}

// 当前这通电话的浏览器对象（不进 React 状态）
let pc: RTCPeerConnection | null = null
let videoSender: RTCRtpSender | null = null
let pendingRemote: RTCIceCandidateInit[] = []
let answerTimer: ReturnType<typeof setTimeout> | undefined
let statsTimer: ReturnType<typeof setInterval> | undefined
let weak: WeakState = weakIdle
let sendChain: Promise<unknown> = Promise.resolve()
// 对端声音只放一处（弹窗与求助记录详情可能同时开着，各放一份会重音）
let speaker: HTMLAudioElement | null = null
function playRemote(stream: MediaStream | null) {
  if (typeof Audio === 'undefined') return
  speaker ??= new Audio()
  speaker.autoplay = true
  speaker.srcObject = stream
  if (stream) void speaker.play().catch(() => undefined)
}

export function useAssistCall(): CallView {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => view,
  )
}

export const callSupported = () =>
  typeof window !== 'undefined' &&
  typeof window.RTCPeerConnection === 'function' &&
  Boolean(navigator.mediaDevices?.getUserMedia)

/** 本机有没有摄像头、麦克风（没授权时也能看到种类） */
export async function probeLocalDevices(): Promise<LocalDevices> {
  if (!navigator.mediaDevices?.enumerateDevices) return { camera: false, microphone: false }
  const list = await navigator.mediaDevices.enumerateDevices()
  return {
    camera: list.some((d) => d.kind === 'videoinput'),
    microphone: list.some((d) => d.kind === 'audioinput'),
  }
}

/** 按顺序发信令（候选要在 offer 之后到）；失败只记控制台，不打断通话 */
function send(kind: Exclude<AssistSignalKind, 'ring'>, data: Record<string, unknown> | null) {
  const { requestId, callId, plan, choice } = view.state
  if (!requestId || !callId) return Promise.resolve()
  const media: CallMedia = plan?.media ?? choice ?? 'voice'
  const p = sendChain.then(() =>
    api.assist.signal(
      { id: requestId, callId, kind, media, data },
      { context: { idempotencyKey: uuidv7() } },
    ),
  )
  sendChain = p.catch((e: unknown) => console.warn('通话信令没发出', kind, e))
  return p
}

function release() {
  if (answerTimer) clearTimeout(answerTimer)
  if (statsTimer) clearInterval(statsTimer)
  answerTimer = undefined
  statsTimer = undefined
  for (const t of view.local?.getTracks() ?? []) t.stop()
  for (const t of view.remote?.getTracks() ?? []) t.stop()
  if (pc) {
    pc.onicecandidate = null
    pc.oniceconnectionstatechange = null
    pc.ontrack = null
    pc.close()
  }
  pc = null
  playRemote(null)
  videoSender = null
  pendingRemote = []
  weak = weakIdle
  setView({ local: null, remote: null })
}

function finish(reason: CallEndReason, notify: boolean) {
  if (!isLive(view.state)) return
  // 先把挂断发出去（还在状态里拿得到 callId），再结束、释放
  if (notify) void send('hangup', { reason })
  dispatch({ type: 'end', reason, at: Date.now() })
  release()
}

/** 停发视频（弱网或对端要求），不重新协商 */
function stopVideo(by: 'local' | 'remote') {
  const before = view.state
  dispatch({ type: 'degrade', by })
  if (view.state === before) return
  if (statsTimer) clearInterval(statsTimer)
  statsTimer = undefined
  if (videoSender) void videoSender.replaceTrack(null)
  for (const t of view.local?.getVideoTracks() ?? []) {
    t.stop()
    view.local?.removeTrack(t)
  }
  for (const t of view.remote?.getVideoTracks() ?? []) view.remote?.removeTrack(t)
  setView({ local: view.local, remote: view.remote })
  if (by === 'local') void send('degrade', { reason: 'weak_network' })
}

function watchNetwork() {
  if (statsTimer || view.state.plan?.media !== 'video') return
  weak = weakIdle
  statsTimer = setInterval(() => {
    const conn = pc
    if (!conn) return
    void conn.getStats().then((report) => {
      const rows = [...report.values()] as Record<string, unknown>[]
      const r = weakStep(weak, sampleFromStats(rows, Date.now()))
      weak = r.state
      if (r.weak) stopVideo('local')
    })
  }, STATS_EVERY_MS)
}

async function openMedia(choice: CallMedia, tier: AssistTier) {
  const wantVideo = choice === 'video'
  if (wantVideo) {
    try {
      const s = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' },
      })
      return { stream: s, plan: callPlan(choice, tier, true) }
    } catch {
      // 摄像头打不开（没有、被占用、权限被拒）→ 降为语音，下面只开麦克风
    }
  }
  const s = await navigator.mediaDevices.getUserMedia({ audio: true, video: false })
  return { stream: s, plan: callPlan(choice, tier, false) }
}

/**
 * 接听：accept 在单子还是待接时传入（接单 → api 给终端响铃），已在处理中（再打一次）时不传。
 * 返回 false 表示没打成（原因在状态里）。
 */
export async function startAssistCall(opts: {
  requestId: string
  tier: AssistTier
  choice: CallMedia
  accept?: (() => Promise<unknown>) | undefined
}): Promise<boolean> {
  if (isLive(view.state)) return false
  dispatch({
    type: 'start',
    requestId: opts.requestId,
    callId: uuidv7(),
    choice: opts.choice,
    at: Date.now(),
  })
  let opened: Awaited<ReturnType<typeof openMedia>>
  try {
    opened = await openMedia(opts.choice, opts.tier)
  } catch {
    dispatch({ type: 'end', reason: 'no_media', at: Date.now() })
    return false
  }
  setView({ local: opened.stream })
  dispatch({ type: 'media', plan: opened.plan })
  try {
    if (opts.accept) await opts.accept()
    if (!isLive(view.state)) return false
    const ice = await api.assist.iceServers()
    if (!isLive(view.state)) return false
    const conn = new RTCPeerConnection({ iceServers: ice.iceServers })
    pc = conn
    const remote = new MediaStream()
    setView({ remote })
    playRemote(remote)
    conn.ontrack = (e) => {
      remote.addTrack(e.track)
      setView({ remote })
    }
    conn.onicecandidate = (e) => {
      if (e.candidate) void send('candidate', e.candidate.toJSON() as Record<string, unknown>)
    }
    conn.oniceconnectionstatechange = () => {
      const state = conn.iceConnectionState
      dispatch({ type: 'ice', state, at: Date.now() })
      if (state === 'connected' || state === 'completed') {
        if (answerTimer) clearTimeout(answerTimer)
        answerTimer = undefined
        watchNetwork()
      } else if (state === 'failed') finish('network', true)
    }
    const audio = opened.stream.getAudioTracks()[0]
    conn.addTransceiver(audio ?? 'audio', { direction: 'sendrecv', streams: [opened.stream] })
    const plan = opened.plan
    if (plan.media === 'video') {
      const cam = opened.stream.getVideoTracks()[0]
      const t = conn.addTransceiver(cam ?? 'video', {
        direction: plan.recvVideo ? 'sendrecv' : 'sendonly',
        streams: [opened.stream],
      })
      videoSender = t.sender
    }
    const offer = await conn.createOffer()
    await conn.setLocalDescription(offer)
    await send('offer', { type: offer.type, sdp: offer.sdp ?? '' })
    dispatch({ type: 'offer_sent' })
    answerTimer = setTimeout(() => {
      if (view.state.phase === 'calling') finish('no_answer', true)
    }, ANSWER_TIMEOUT_MS)
    return true
  } catch (e) {
    console.warn('通话没接通', e)
    finish('failed', false)
    return false
  }
}

export function hangupAssistCall(reason: CallEndReason = 'local'): Promise<unknown> {
  if (!isLive(view.state)) return Promise.resolve()
  const sent = send('hangup', { reason })
  dispatch({ type: 'end', reason, at: Date.now() })
  release()
  return sent.catch(() => undefined)
}

/** 单子已关闭（解决、误报、被收回）：只释放本机媒体，不再发信令（api 会拒） */
export function releaseAssistCall(requestId: string) {
  if (isLive(view.state) && view.state.requestId === requestId) finish('closed', false)
}

export function setAssistCallMuted(muted: boolean) {
  dispatch({ type: 'mute', muted })
  for (const t of view.local?.getAudioTracks() ?? []) t.enabled = !view.state.muted
}

/** 结束页「知道了」：回到未通话 */
export function resetAssistCall() {
  dispatch({ type: 'reset' })
}

async function onSignal(signal: AssistSignalPayload) {
  if (!acceptsSignal(view.state, signal)) return
  const data = signal.data ?? {}
  if (signal.kind === 'hangup') return finish('remote', false)
  if (signal.kind === 'degrade') return stopVideo('remote')
  const conn = pc
  if (!conn) return
  try {
    if (signal.kind === 'answer') {
      if (conn.signalingState !== 'have-local-offer') return
      await conn.setRemoteDescription({ type: 'answer', sdp: String(data.sdp ?? '') })
      dispatch({ type: 'answer' })
      for (const c of pendingRemote) await conn.addIceCandidate(c)
      pendingRemote = []
    } else if (signal.kind === 'candidate') {
      const c = data as RTCIceCandidateInit
      if (conn.remoteDescription) await conn.addIceCandidate(c)
      else pendingRemote.push(c)
    }
  } catch (e) {
    console.warn('终端信令处理失败', signal.kind, e)
    if (signal.kind === 'answer') finish('failed', true)
  }
}

if (typeof window !== 'undefined') {
  onAssistSignal((s) => void onSignal(s))
  // 关页面、刷新：告诉终端挂断，释放设备
  window.addEventListener('pagehide', () => {
    if (isLive(view.state)) finish('local', true)
  })
}
