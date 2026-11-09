/**
 * 求助响铃：Web Audio 合成两声提示音（不带音频文件），有待接求助时每 4 秒响一次。
 * 浏览器在用户与页面交互前不让出声（自动播放策略）：这时 blocked = true，弹窗如实提示「点一下页面开启提示音」。
 */
import { useEffect, useState } from 'react'

const PERIOD_MS = 4000

function beep(ctx: AudioContext) {
  const t0 = ctx.currentTime
  for (const [i, freq] of [880, 660].entries()) {
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    const start = t0 + i * 0.3
    osc.frequency.value = freq
    gain.gain.setValueAtTime(0.0001, start)
    gain.gain.exponentialRampToValueAtTime(0.25, start + 0.02)
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.25)
    osc.connect(gain).connect(ctx.destination)
    osc.start(start)
    osc.stop(start + 0.26)
  }
}

/** ringing 为真时周期响铃；返回是否被浏览器拦下（需要一次点击） */
export function useAssistRing(ringing: boolean): { blocked: boolean } {
  const [blocked, setBlocked] = useState(false)
  useEffect(() => {
    if (!ringing || typeof window === 'undefined' || !('AudioContext' in window)) return
    const ctx = new AudioContext()
    let stopped = false
    const ring = () => {
      if (stopped) return
      if (ctx.state === 'running') {
        setBlocked(false)
        beep(ctx)
        return
      }
      void ctx.resume().then(
        () => {
          if (stopped) return
          setBlocked(ctx.state !== 'running')
          if (ctx.state === 'running') beep(ctx)
        },
        () => setBlocked(true),
      )
      // resume 在没有用户手势时可能一直挂着：短暂等待后仍未运行就当被拦下
      setTimeout(() => !stopped && setBlocked(ctx.state !== 'running'), 300)
    }
    const unlock = () => void ctx.resume().then(() => setBlocked(ctx.state !== 'running'))
    window.addEventListener('pointerdown', unlock)
    window.addEventListener('keydown', unlock)
    ring()
    const timer = setInterval(ring, PERIOD_MS)
    return () => {
      stopped = true
      clearInterval(timer)
      window.removeEventListener('pointerdown', unlock)
      window.removeEventListener('keydown', unlock)
      void ctx.close()
      setBlocked(false)
    }
  }, [ringing])
  return { blocked }
}
