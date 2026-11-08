import type { AssistRequest, AssistStatus } from '@zhijing/contract'
import { useEffect, useState } from 'react'

/** 秒数 → 「45 秒」「3 分 05 秒」「2 小时 10 分」（求助是分秒级的事，比设备离线时长更细） */
export function formatSeconds(total: number): string {
  const s = Math.max(0, Math.floor(total))
  if (s < 60) return `${s} 秒`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m} 分 ${String(s % 60).padStart(2, '0')} 秒`
  const h = Math.floor(m / 60)
  return `${h} 小时 ${m % 60} 分`
}

/** 已等多久：从后台收到算（离线补发时游客实际等得更久，另行标注按下时间） */
export function waitedSeconds(req: Pick<AssistRequest, 'receivedAt'>, now: number): number {
  return (now - Date.parse(req.receivedAt)) / 1000
}

/** 每秒走一次的「现在」，给已等时长用；off 时不走 */
export function useNow(on = true, everyMs = 1000): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!on) return
    setNow(Date.now())
    const t = setInterval(() => setNow(Date.now()), everyMs)
    return () => clearInterval(t)
  }, [on, everyMs])
  return now
}

/** 状态徽标语气：待接是紧急（朱砂）；处理中中性；已解决石绿；误报灰 */
export const statusTone: Record<AssistStatus, 'accent' | 'neutral' | 'success'> = {
  pending: 'accent',
  handling: 'neutral',
  resolved: 'success',
  false_alarm: 'neutral',
}
