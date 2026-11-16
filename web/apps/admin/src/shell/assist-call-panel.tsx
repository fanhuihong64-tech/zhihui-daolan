import type { AssistRequest } from '@zhijing/contract'
import { Button, cx, icon } from '@zhijing/ui'
import { Mic, MicOff, Phone, PhoneOff, Video } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useNow } from '../pages/assist/format.ts'
import {
  callSupported,
  hangupAssistCall,
  probeLocalDevices,
  resetAssistCall,
  setAssistCallMuted,
  startAssistCall,
  useAssistCall,
} from './assist-call.ts'
import {
  type CallMedia,
  callOptions,
  endReasonLabels,
  formatCallDuration,
  isLive,
  type LocalDevices,
  phaseLabels,
} from './assist-call-policy.ts'

/** 本机摄像头 / 麦克风（插拔时重查） */
function useLocalDevices(): LocalDevices | null {
  const [devices, setDevices] = useState<LocalDevices | null>(null)
  useEffect(() => {
    let alive = true
    const check = () =>
      void probeLocalDevices()
        .then((d) => alive && setDevices(d))
        .catch(() => alive && setDevices({ camera: false, microphone: false }))
    check()
    navigator.mediaDevices?.addEventListener?.('devicechange', check)
    return () => {
      alive = false
      navigator.mediaDevices?.removeEventListener?.('devicechange', check)
    }
  }, [])
  return devices
}

/**
 * 接听视频 / 接听语音两个按钮：待接时点了即接单（accept）并呼叫；处理中（自己接的视频 / 语音单）挂断后可再打。
 * 能不能点按终端能力档与本机设备（callOptions）。
 */
export function AssistCallButtons({
  request: r,
  accept,
  busy,
}: {
  request: AssistRequest
  accept?: ((media: CallMedia) => Promise<unknown>) | undefined
  busy: boolean
}) {
  const local = useLocalDevices()
  const { state } = useAssistCall()
  const options = callOptions(r.tier, local, callSupported())
  const elsewhere = isLive(state) && state.requestId !== r.id
  const start = (choice: CallMedia) =>
    void startAssistCall({
      requestId: r.id,
      tier: r.tier,
      choice,
      accept: accept ? () => accept(choice) : undefined,
    })
  const notes = [options.note, options.video.note, options.voice.note].filter(Boolean)
  const again = !accept
  return (
    <div className="flex flex-col gap-1">
      <div className="grid grid-cols-2 gap-2">
        <Button
          size="sm"
          variant={again ? 'secondary' : 'primary'}
          disabled={busy || elsewhere || !options.video.enabled}
          leading={<Video {...icon} aria-hidden />}
          onClick={() => start('video')}
        >
          {again ? '再接通视频' : '接听视频'}
        </Button>
        <Button
          size="sm"
          variant={again ? 'secondary' : 'primary'}
          disabled={busy || elsewhere || !options.voice.enabled}
          leading={<Phone {...icon} aria-hidden />}
          onClick={() => start('voice')}
        >
          {again ? '再接通语音' : '接听语音'}
        </Button>
      </div>
      {elsewhere ? (
        <p className="text-caption text-text-muted">你正在另一张单上通话，挂断后才能接这一通</p>
      ) : (
        notes.map((n) => (
          <p key={n} className="text-caption text-text-muted">
            {n}
          </p>
        ))
      )}
    </div>
  )
}

function StreamVideo({
  stream,
  label,
  className,
  mirrored,
}: {
  stream: MediaStream | null
  label: string
  className?: string
  mirrored?: boolean
}) {
  const ref = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    if (ref.current && ref.current.srcObject !== stream) ref.current.srcObject = stream
  }, [stream])
  return (
    // 声音由通话模块统一放（不在这里出声），画面静音
    <video
      ref={ref}
      aria-label={label}
      autoPlay
      playsInline
      muted
      className={cx('object-cover', mirrored && '-scale-x-100', className)}
    />
  )
}

/** 通话区：状态、时长、画面、静音、挂断。只在这张单上有通话（或刚结束）时显示 */
export function AssistCallStage({ request: r }: { request: AssistRequest }) {
  const { state, local, remote } = useAssistCall()
  const live = isLive(state)
  const connected = state.phase === 'connected'
  const now = useNow(connected)
  if (state.requestId !== r.id || state.phase === 'idle') return null
  const plan = state.plan
  const video = plan?.media === 'video'
  const hasRemoteVideo = (remote?.getVideoTracks().length ?? 0) > 0
  const hasLocalVideo = (local?.getVideoTracks().length ?? 0) > 0
  const duration =
    state.connectedAt !== null
      ? formatCallDuration((state.endedAt ?? now) - state.connectedAt)
      : null
  const notes = [
    state.degraded === 'local' && '网络不好，已降为语音（双方停发画面）',
    state.degraded === 'remote' && '终端网络不好，已降为语音（双方停发画面）',
    state.cameraFallback && '这台电脑的摄像头打不开，已改为语音',
    video && plan && !plan.recvVideo && '终端没有摄像头：游客能看到你，你只听得到游客',
    state.unstable && '网络波动，正在恢复',
  ].filter((x): x is string => Boolean(x))

  return (
    <section
      aria-label="通话"
      data-testid="assist-call"
      data-phase={state.phase}
      className="flex flex-col gap-2 rounded-card border border-line-hairline p-3"
    >
      <div className="flex items-center gap-2 text-small">
        {video ? (
          <Video {...icon} aria-hidden className="shrink-0 text-text-secondary" />
        ) : (
          <Phone {...icon} aria-hidden className="shrink-0 text-text-secondary" />
        )}
        <span className="min-w-0 truncate">
          <span className="text-text-primary" data-testid="assist-call-phase">
            {phaseLabels[state.phase]}
          </span>
          <span className="text-text-muted"> · {video ? '视频' : '语音'}</span>
        </span>
        {duration && (
          <span
            className="ml-auto shrink-0 font-mono text-text-primary tabular-nums"
            data-testid="assist-call-duration"
          >
            {duration}
          </span>
        )}
      </div>

      {live && video && (
        <div className="relative aspect-video w-full overflow-hidden rounded-control bg-surface-inverse">
          {plan?.recvVideo && hasRemoteVideo ? (
            <StreamVideo stream={remote} label="终端画面" className="size-full" />
          ) : (
            <p className="flex size-full items-center justify-center px-4 text-center text-small text-text-inverse">
              {plan?.recvVideo ? '等终端画面' : '终端没有摄像头'}
            </p>
          )}
          {hasLocalVideo && (
            <StreamVideo
              stream={local}
              label="我的画面"
              mirrored
              className="absolute right-2 bottom-2 aspect-video w-1/3 rounded-control border border-line-strong bg-surface-inverse"
            />
          )}
        </div>
      )}

      {notes.map((n) => (
        <p key={n} className="text-caption text-text-secondary">
          {n}
        </p>
      ))}

      {live ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            aria-pressed={state.muted}
            leading={state.muted ? <MicOff {...icon} aria-hidden /> : <Mic {...icon} aria-hidden />}
            onClick={() => setAssistCallMuted(!state.muted)}
          >
            {state.muted ? '取消静音' : '静音'}
          </Button>
          <Button
            size="sm"
            variant="secondary"
            leading={<PhoneOff {...icon} aria-hidden />}
            onClick={() => void hangupAssistCall('local')}
          >
            挂断
          </Button>
          <span className="ml-auto text-caption text-text-muted">不录像</span>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-small text-text-secondary" data-testid="assist-call-ended">
            {state.endReason ? endReasonLabels[state.endReason] : '通话已结束'}
          </p>
          <Button size="sm" variant="ghost" className="ml-auto" onClick={resetAssistCall}>
            知道了
          </Button>
        </div>
      )}
    </section>
  )
}
