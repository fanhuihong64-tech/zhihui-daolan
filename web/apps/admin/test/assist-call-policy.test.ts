import { describe, expect, it } from 'vitest'
import {
  acceptsSignal,
  type CallEvent,
  type CallState,
  callOptions,
  callPlan,
  callReducer,
  formatCallDuration,
  idleCall,
  isLive,
  type NetSample,
  sampleFromStats,
  WEAK_NETWORK,
  weakIdle,
  weakStep,
} from '../src/shell/assist-call-policy.ts'

const REQ = '019a5d3e-8f00-7c3a-9b2e-4d5f6a7b8c9d'
const CALL = '019a5d3e-8f00-7c3a-9b2e-4d5f6a7b8c9e'
const both = { camera: true, microphone: true }

describe('callOptions：接听按钮按终端能力与本机设备启用', () => {
  it('视频终端 + 本机齐全：两个都能点', () => {
    const o = callOptions('video', both)
    expect(o.video).toEqual({ enabled: true, note: null, oneWay: false })
    expect(o.voice.enabled).toBe(true)
    expect(o.note).toBeNull()
  })
  it('语音终端（没摄像头）：视频可点但单向，说明游客只看得到你', () => {
    const o = callOptions('voice', both)
    expect(o.video.enabled).toBe(true)
    expect(o.video.oneWay).toBe(true)
    expect(o.video.note).toMatch(/游客能看到你/)
  })
  it('语音终端 + 本机没摄像头：视频禁用', () => {
    const o = callOptions('voice', { camera: false, microphone: true })
    expect(o.video.enabled).toBe(false)
    expect(o.video.note).toMatch(/都没有摄像头/)
    expect(o.voice.enabled).toBe(true)
  })
  it('本机没摄像头：视频禁用并说明降为语音', () => {
    const o = callOptions('video', { camera: false, microphone: true })
    expect(o.video.enabled).toBe(false)
    expect(o.video.note).toMatch(/降为语音/)
    expect(o.voice.enabled).toBe(true)
  })
  it('本机没麦克风：两个都禁用', () => {
    const o = callOptions('video', { camera: true, microphone: false })
    expect(o.video.enabled || o.voice.enabled).toBe(false)
    expect(o.note).toMatch(/没有可用的麦克风/)
  })
  it.each(['text', 'alarm'] as const)('终端档 %s：不能通话', (tier) => {
    const o = callOptions(tier, both)
    expect(o.video.enabled || o.voice.enabled).toBe(false)
    expect(o.note).toMatch(/不能通话/)
  })
  it('还没查到本机设备 / 浏览器不支持：禁用', () => {
    expect(callOptions('video', null).voice.enabled).toBe(false)
    expect(callOptions('video', both, false).note).toMatch(/浏览器不能通话/)
  })
})

describe('callPlan：实际通话方式', () => {
  it('视频对视频：双向', () => {
    expect(callPlan('video', 'video', true)).toEqual({
      media: 'video',
      sendVideo: true,
      recvVideo: true,
    })
  })
  it('终端没摄像头：只发管理员画面', () => {
    expect(callPlan('video', 'voice', true)).toEqual({
      media: 'video',
      sendVideo: true,
      recvVideo: false,
    })
  })
  it('管理员摄像头打不开：降为语音', () => {
    expect(callPlan('video', 'video', false).media).toBe('voice')
  })
  it('接听语音：不收发画面', () => {
    expect(callPlan('voice', 'video', true)).toEqual({
      media: 'voice',
      sendVideo: false,
      recvVideo: false,
    })
  })
})

const run = (events: CallEvent[], from: CallState = idleCall) => events.reduce(callReducer, from)
const start: CallEvent = { type: 'start', requestId: REQ, callId: CALL, choice: 'video', at: 1000 }
const video = { type: 'media', plan: callPlan('video', 'video', true) } as const

describe('callReducer：通话状态机', () => {
  it('接听 → 呼叫 → 应答 → 通话中，记下接通时间', () => {
    const s = run([
      start,
      video,
      { type: 'offer_sent' },
      { type: 'answer' },
      { type: 'ice', state: 'checking', at: 2000 },
      { type: 'ice', state: 'connected', at: 3000 },
    ])
    expect(s.phase).toBe('connected')
    expect(s.connectedAt).toBe(3000)
    // 再次 connected（重连恢复）不改接通时间
    const again = run(
      [
        { type: 'ice', state: 'disconnected', at: 4000 },
        { type: 'ice', state: 'connected', at: 5000 },
      ],
      s,
    )
    expect(again.connectedAt).toBe(3000)
    expect(again.unstable).toBe(false)
  })
  it('掉线标不稳定，失败即结束', () => {
    const s = run([
      start,
      video,
      { type: 'offer_sent' },
      { type: 'answer' },
      { type: 'ice', state: 'connected', at: 3000 },
      { type: 'ice', state: 'disconnected', at: 4000 },
    ])
    expect(s.unstable).toBe(true)
    const f = callReducer(s, { type: 'ice', state: 'failed', at: 9000 })
    expect(f.phase).toBe('ended')
    expect(f.endReason).toBe('network')
  })
  it('打着电话时不能再开一通', () => {
    const s = run([start])
    expect(callReducer(s, { ...start, callId: REQ }).callId).toBe(CALL)
  })
  it('摄像头打不开记为改成语音', () => {
    const s = run([start, { type: 'media', plan: callPlan('video', 'video', false) }])
    expect(s.cameraFallback).toBe(true)
    expect(s.plan?.media).toBe('voice')
  })
  it('降级：视频改语音只发生一次，语音通话不降', () => {
    const s = run([start, video, { type: 'offer_sent' }, { type: 'degrade', by: 'local' }])
    expect(s.degraded).toBe('local')
    expect(s.plan).toEqual({ media: 'voice', sendVideo: false, recvVideo: false })
    expect(callReducer(s, { type: 'degrade', by: 'remote' }).degraded).toBe('local')
    const voice = run([
      { ...start, choice: 'voice' },
      { type: 'media', plan: callPlan('voice', 'video', true) },
      { type: 'degrade', by: 'remote' },
    ])
    expect(voice.degraded).toBeNull()
  })
  it('挂断、单子关闭 → 结束；结束后可重置再打', () => {
    const s = run([start, video, { type: 'offer_sent' }, { type: 'end', reason: 'closed', at: 7 }])
    expect(s.phase).toBe('ended')
    expect(s.endReason).toBe('closed')
    expect(isLive(s)).toBe(false)
    // 结束后再收到事件不复活
    expect(callReducer(s, { type: 'ice', state: 'connected', at: 8 }).phase).toBe('ended')
    expect(callReducer(s, { type: 'answer' }).phase).toBe('ended')
    expect(callReducer(s, { type: 'reset' })).toEqual(idleCall)
    expect(callReducer(s, start).phase).toBe('preparing')
  })
  it('没应答前的乱序事件不推进', () => {
    const s = run([start, { type: 'answer' }, { type: 'ice', state: 'connected', at: 1 }])
    expect(s.phase).toBe('preparing')
  })
  it('静音只在通话里有效', () => {
    expect(callReducer(idleCall, { type: 'mute', muted: true }).muted).toBe(false)
    expect(run([start, { type: 'mute', muted: true }]).muted).toBe(true)
  })
})

describe('acceptsSignal：只认这通电话的信令', () => {
  const s = run([start, video, { type: 'offer_sent' }])
  it('requestId 与 callId 对上才收', () => {
    expect(acceptsSignal(s, { requestId: REQ, callId: CALL, kind: 'answer' })).toBe(true)
    expect(acceptsSignal(s, { requestId: REQ, callId: REQ, kind: 'answer' })).toBe(false)
    expect(acceptsSignal(s, { requestId: CALL, callId: CALL, kind: 'candidate' })).toBe(false)
  })
  it('ring、offer 不认；没在打电话不认', () => {
    expect(acceptsSignal(s, { requestId: REQ, callId: CALL, kind: 'ring' })).toBe(false)
    expect(acceptsSignal(s, { requestId: REQ, callId: CALL, kind: 'offer' })).toBe(false)
    expect(acceptsSignal(idleCall, { requestId: REQ, callId: CALL, kind: 'hangup' })).toBe(false)
  })
})

describe('弱网判定', () => {
  const sample = (at: number, lost: number, got: number, rttMs: number | null = 50): NetSample => ({
    at,
    packetsLost: lost,
    packetsReceived: got,
    rttMs,
  })
  const feed = (samples: NetSample[]) => {
    let s = weakIdle
    const out: boolean[] = []
    for (const x of samples) {
      const r = weakStep(s, x)
      s = r.state
      out.push(r.weak)
    }
    return out
  }
  it('丢包超阈值持续 6 秒才判弱网', () => {
    // 每秒收 80 丢 20（20%）
    const xs = Array.from({ length: 8 }, (_, i) => sample(i * 1000, i * 20, i * 80))
    expect(feed(xs)).toEqual([false, false, false, false, false, false, false, true])
  })
  it('中间好一次重新计时', () => {
    const xs = [
      sample(0, 0, 0),
      sample(1000, 20, 80),
      sample(2000, 40, 160),
      sample(3000, 40, 260), // 这一秒没丢
      sample(4000, 60, 340),
      sample(9000, 160, 740),
    ]
    const r = feed(xs)
    expect(r.slice(0, 5).some(Boolean)).toBe(false)
    expect(r[5]).toBe(false) // 4000 起坏，到 9000 只有 5 秒
  })
  it('RTT 高也算', () => {
    const xs = Array.from({ length: 7 }, (_, i) => sample(i * 1000, 0, i * 100, 1200))
    expect(feed(xs).at(-1)).toBe(true)
  })
  it('第一笔与没有新包时丢包率为 null', () => {
    const a = weakStep(weakIdle, sample(0, 5, 100))
    expect(a.loss).toBeNull()
    const b = weakStep(a.state, sample(1000, 5, 100))
    expect(b.loss).toBeNull()
    const c = weakStep(b.state, sample(2000, 15, 190))
    expect(c.loss).toBeCloseTo(0.1)
  })
  it('阈值可改', () => {
    const r = weakStep({ prev: sample(0, 0, 0), badSince: 0 }, sample(2000, 10, 90), {
      ...WEAK_NETWORK,
      lossRatio: 0.05,
      holdMs: 2000,
    })
    expect(r.weak).toBe(true)
  })
})

describe('sampleFromStats', () => {
  it('合计音视频收包与丢包，取选中候选对的往返时延', () => {
    const s = sampleFromStats(
      [
        { type: 'inbound-rtp', kind: 'audio', packetsLost: 3, packetsReceived: 100 },
        { type: 'inbound-rtp', kind: 'video', packetsLost: 7, packetsReceived: 400 },
        { type: 'candidate-pair', state: 'succeeded', nominated: false, currentRoundTripTime: 0.9 },
        { type: 'candidate-pair', state: 'succeeded', nominated: true, currentRoundTripTime: 0.12 },
        { type: 'outbound-rtp', packetsSent: 999 },
      ],
      42,
    )
    expect(s).toEqual({ at: 42, packetsLost: 10, packetsReceived: 500, rttMs: 120 })
  })
  it('没有选中对时退到其他往返时延；全没有为 null；负丢包按 0', () => {
    expect(
      sampleFromStats([{ type: 'remote-inbound-rtp', roundTripTime: 0.3 }], 1).rttMs,
    ).toBeCloseTo(300)
    const s = sampleFromStats([{ type: 'inbound-rtp', packetsLost: -2, packetsReceived: 5 }], 1)
    expect(s).toEqual({ at: 1, packetsLost: 0, packetsReceived: 5, rttMs: null })
  })
})

describe('formatCallDuration', () => {
  it.each([
    [0, '00:00'],
    [5_400, '00:05'],
    [125_000, '02:05'],
    [3_725_000, '1:02:05'],
    [-10, '00:00'],
  ])('%i 毫秒 → %s', (ms, text) => expect(formatCallDuration(ms)).toBe(text))
})
