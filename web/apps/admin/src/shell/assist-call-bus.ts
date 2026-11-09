import type { AssistSignalPayload } from '@zhijing/contract'

/**
 * 通话信令总线：实时通道（kind = signal，只推给接单人）收到的终端信令从这里分发给通话模块。
 * realtime.ts 只负责转交，不认识通话状态；通话模块订阅后自己按 requestId / callId 过滤。
 */
export type AssistSignalListener = (signal: AssistSignalPayload, deviceId: string) => void

const listeners = new Set<AssistSignalListener>()

export function onAssistSignal(listener: AssistSignalListener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function receiveAssistSignal(signal: AssistSignalPayload, deviceId: string): void {
  for (const l of listeners) l(signal, deviceId)
}
