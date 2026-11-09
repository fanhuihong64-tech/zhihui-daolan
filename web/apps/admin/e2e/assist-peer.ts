import type { ChildProcess } from 'node:child_process'
import { createInterface } from 'node:readline'
import { expect, type Page } from '@playwright/test'

/**
 * 通话用例的「终端 WebRTC 一端」：协议测试客户端（tools/device-sim --signal-stdio）只做信令桥，
 * 没有 WebRTC 栈（Node 没有内置，引原生库不值），所以由一个浏览器页按终端的做法应答：
 * 收 ring 记下 ICE → 收 offer 回 answer → 互发 candidate；收 hangup 关连接；可主动发 degrade / hangup。
 * 信令全程走真实链路：后台页 → api → 网关 → device-sim → 本页 → device-sim → 网关 → api → 实时通道 → 后台页。
 * Chromium 用假摄像头 / 麦克风（--use-fake-device-for-media-stream）。
 */

/** Chromium 启动参数：假设备、自动授权；关掉 mDNS 隐藏本机地址（两页同机直连要真实主机候选） */
export const FAKE_MEDIA_ARGS = [
  '--use-fake-device-for-media-stream',
  '--use-fake-ui-for-media-stream',
  '--disable-features=WebRtcHideLocalIpsWithMdns',
]

type Payload = {
  requestId: string
  callId: string
  kind: string
  media: string
  data: Record<string, unknown> | null
}

declare global {
  interface Window {
    __out: (p: Payload) => Promise<void>
    __onSignal: (p: Payload) => Promise<void>
    __terminalSend: (kind: string, data: Record<string, unknown> | null) => Promise<void>
    __terminal: {
      kinds: string[]
      connected: boolean
      closed: boolean
      remoteVideo: boolean
    }
  }
}

/** 在终端页里跑：camera = 终端有没有摄像头 */
function terminalPeer(camera: boolean) {
  const t = { kinds: [] as string[], connected: false, closed: false, remoteVideo: false }
  window.__terminal = t
  let pc: RTCPeerConnection | null = null
  let ice: RTCIceServer[] = []
  let current: Payload | null = null
  let pending: RTCIceCandidateInit[] = []
  const send = (kind: string, data: Record<string, unknown> | null) => {
    if (!current) return Promise.resolve()
    return window.__out({ ...current, kind, data })
  }
  window.__terminalSend = send
  window.__onSignal = async (p) => {
    t.kinds.push(p.kind)
    if (p.kind === 'ring') {
      ice = ((p.data?.iceServers as RTCIceServer[] | undefined) ?? []).map((s) => ({ ...s }))
      return
    }
    if (p.kind === 'offer') {
      current = { ...p, data: null }
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: camera })
      const conn = new RTCPeerConnection({ iceServers: ice })
      pc = conn
      for (const track of stream.getTracks()) conn.addTrack(track, stream)
      conn.ontrack = (e) => {
        if (e.track.kind === 'video') t.remoteVideo = true
      }
      conn.onicecandidate = (e) => {
        if (e.candidate) void send('candidate', e.candidate.toJSON() as Record<string, unknown>)
      }
      conn.oniceconnectionstatechange = () => {
        if (conn.iceConnectionState === 'connected' || conn.iceConnectionState === 'completed')
          t.connected = true
      }
      await conn.setRemoteDescription({ type: 'offer', sdp: String(p.data?.sdp ?? '') })
      const answer = await conn.createAnswer()
      await conn.setLocalDescription(answer)
      await send('answer', { type: 'answer', sdp: answer.sdp ?? '' })
      for (const c of pending) await conn.addIceCandidate(c)
      pending = []
      return
    }
    if (!current || p.callId !== current.callId) return
    if (p.kind === 'candidate') {
      const c = p.data as RTCIceCandidateInit
      if (pc?.remoteDescription) await pc.addIceCandidate(c)
      else pending.push(c)
    } else if (p.kind === 'hangup') {
      pc?.close()
      t.closed = true
    }
  }
}

/** 准备终端页并接上 device-sim 的信令桥。page 要在同源（安全上下文才有 getUserMedia） */
export async function attachTerminalPeer(
  page: Page,
  sim: ChildProcess,
  opts: { camera: boolean; url: string },
) {
  await page.exposeFunction('__out', (p: Payload) => {
    sim.stdin?.write(`${JSON.stringify(p)}\n`)
  })
  await page.addInitScript(terminalPeer, opts.camera)
  await page.goto(opts.url)
  if (!sim.stdout) throw new Error('device-sim 没有标准输出')
  createInterface({ input: sim.stdout }).on('line', (line) => {
    if (!line.startsWith('SIGNAL ')) return
    const payload = JSON.parse(line.slice(7)) as Payload
    void page.evaluate((p) => window.__onSignal(p), payload).catch(() => undefined)
  })
}

// ── @assist 两个文件共用 ──

const GATEWAY_URL = process.env.GATEWAY_URL ?? 'ws://127.0.0.1:8080/v1/device/connect'

export async function gatewayUp(): Promise<boolean> {
  try {
    return (await fetch(GATEWAY_URL.replace(/^ws/, 'http').replace(/\/v1\/.*$/, '/healthz'))).ok
  } catch {
    return false
  }
}

export const key = () => ({ 'idempotency-key': crypto.randomUUID() })

/** 上次中断留下的测试求助单（设备位名以「测试文本：」或「协议测试 」开头）标为误报 */
export async function closeLeftovers(page: Page) {
  const r = await page.request.get('/v1/assist/active')
  for (const req of (await r.json()) as Array<{
    id: string
    slotName: string | null
    deviceName: string
  }>) {
    const name = req.slotName ?? req.deviceName
    if (!name.startsWith('测试文本：') && !name.startsWith('协议测试 ')) continue
    await page.request.post(`/v1/assist/requests/${req.id}/false-alarm`, {
      headers: key(),
      data: { note: '测试文本：上次 e2e 中断留下的单' },
    })
  }
}

/** 建一个标了位置的测试设备位，返回激活码与名字 */
export async function createSlot(page: Page, projectId: string, label: string) {
  const spaces = (await (await page.request.get(`/v1/spaces?projectId=${projectId}`)).json())
    .items as Array<{ id: string; basemap: { width: number; height: number } | null }>
  const space = spaces.find((s) => s.basemap)
  const name = `测试文本：${label}-${Date.now().toString(36)}`
  const created = await page.request.post('/v1/device-slots', {
    headers: key(),
    data: {
      projectId,
      name,
      ...(space?.basemap
        ? {
            spaceId: space.id,
            position: {
              pixel: { x: space.basemap.width / 2, y: space.basemap.height / 2 },
              floor: 0,
            },
          }
        : {}),
    },
  })
  expect(created.ok(), `建设备位失败：${created.status()}`).toBe(true)
  return { name, code: (await created.json()).activationCode.code as string }
}
