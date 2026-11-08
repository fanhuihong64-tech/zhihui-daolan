import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { TtsJob } from '@zhijing/contract'
import { LANGUAGE_INFO } from '@zhijing/core'
import { useCallback, useEffect, useState } from 'react'
import { api } from '../../api/client.ts'

export const voiceKeys = {
  health: ['voice', 'health'] as const,
  jobs: (projectId: string, poiId?: string) => ['voice', 'jobs', projectId, poiId ?? ''] as const,
  voices: (locale: string) => ['voice', 'voices', locale] as const,
  poi: (poiId: string) => ['content', 'poi', poiId] as const,
}

const RUNNING: readonly TtsJob['status'][] = ['queued', 'running']
export const isRunning = (job: TtsJob | null | undefined) =>
  Boolean(job && RUNNING.includes(job.status))

/** 一个批次的完成数（合成 + 复用 + 失败） */
export const finished = (j: { done: number; skipped: number; failed: number }) =>
  j.done + j.skipped + j.failed

/**
 * 跟住最近一个生成批次：进页先读最近批次（离开页面再回来照样接上），还在跑就订阅 SSE 进度；
 * 跑完刷新内容（点位格子与内容表）。start() 接新发起的批次。
 */
export function useVoiceJob(projectId: string | undefined, poiId?: string) {
  const qc = useQueryClient()
  const recent = useQuery({
    queryKey: voiceKeys.jobs(projectId ?? '', poiId),
    queryFn: () => api.voice.jobs({ projectId: projectId as string, ...(poiId ? { poiId } : {}) }),
    enabled: Boolean(projectId),
  })
  const [job, setJob] = useState<TtsJob | null>(null)
  const latest = recent.data?.items[0] ?? null
  useEffect(() => {
    if (latest && (!job || latest.id !== job.id) && new Date(latest.createdAt) >= since(job))
      setJob(latest)
  }, [latest, job])

  const refresh = useCallback(async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['content'] }),
      qc.invalidateQueries({ queryKey: ['voice', 'jobs'] }),
    ])
  }, [qc])

  const running = isRunning(job)
  useEffect(() => {
    if (!job || !running) return
    const controller = new AbortController()
    let last = finished(job)
    void (async () => {
      try {
        for await (const next of await api.voice.progress(
          { id: job.id },
          { signal: controller.signal },
        )) {
          setJob(next)
          // 每完成一批刷新一次格子，让时长与试听随进度出现
          if (finished(next) !== last || !isRunning(next)) {
            last = finished(next)
            await qc.invalidateQueries({ queryKey: ['content'] })
          }
          if (!isRunning(next)) await refresh()
        }
      } catch {}
    })()
    return () => controller.abort()
  }, [job?.id, running, job, qc, refresh])

  return { job, running, start: setJob, loading: recent.isPending }
}

function since(job: TtsJob | null) {
  return job ? new Date(job.createdAt) : new Date(0)
}

/** 语种 → 声音区域（zh-Hans → zh-CN） */
export function voiceLocaleOf(lang: { lang: string; voiceLocale: string | null }) {
  return lang.voiceLocale ?? LANGUAGE_INFO[lang.lang]?.voiceLocale ?? lang.lang
}

/** 声音名 → 简称：zh-CN-XiaoxiaoNeural → Xiaoxiao；zh-CN-liaoning-XiaobeiNeural → Xiaobei */
export function voiceShortName(name: string) {
  const last = name.split('-').at(-1) ?? name
  return last.replace(/(Multilingual)?Neural$/, '') || name
}

export const GENDER: Record<string, string> = { female: '女声', male: '男声', neutral: '中性' }

/** 该语种可选的声音（来自朗读服务，按区域；朗读服务不可用时为空，界面只显示当前声音） */
export function useVoices(locale: string, enabled = true) {
  return useQuery({
    queryKey: voiceKeys.voices(locale),
    queryFn: () => api.voice.voices({ locale }),
    enabled,
    staleTime: 60 * 60 * 1000,
  })
}

/** Edge 朗读可用性（一分钟内不重复探） */
export function useVoiceHealth() {
  return useQuery({
    queryKey: voiceKeys.health,
    queryFn: () => api.voice.health({}),
    staleTime: 60 * 1000,
  })
}

/** 错误键 → 人话 */
export function ttsErrorText(key: string | null | undefined) {
  switch (key) {
    case 'TTS_NOT_CONFIGURED':
      return 'Edge 朗读服务没有启用'
    case 'TTS_QUOTA_EXCEEDED':
      return '额度用完'
    case 'TTS_BAD_SSML':
      return '讲解稿里有朗读服务读不了的写法'
    case 'TTS_RATE_LIMITED':
      return '请求太快，稍后重试'
    case null:
    case undefined:
      return '生成失败'
    default:
      return '朗读服务暂时不可用，稍后重试'
  }
}
