import { QUEUES } from '@zhijing/db'

/**
 * 后台任务登记表（B3-4，代码里，不是数据库）。
 *
 * 登记的是「跑在 api 进程里的后台活」：pg-boss 队列、pg-boss 定时任务、setInterval 循环。
 * 巡检按这张表判断「该跑的活有没有在跑」，后台「运行状态」也按它列出任务。
 * 新加任务必须在这里登记，否则巡检看不见、后台不显示。
 */

export type BrainTaskKind = 'queue' | 'cron' | 'loop'

export interface BrainTask {
  /** 稳定标识（指标标签、Redis 键都用它，别改） */
  key: string
  /** 人话名字 */
  name: string
  kind: BrainTaskKind
  /** 队列名（kind = queue / cron 时与 pg-boss 队列同名） */
  queue?: string
  /** 期望多久成功一次（秒）。队列是「有积压时」的上限，定时/循环是周期 */
  expectedEverySeconds: number
  /** 单次超时（秒），与队列配置或循环的实际耗时上限一致 */
  timeoutSeconds: number
  /** 重试策略（人话） */
  retry: string
  /** 是否 CPU 重活（统一并发 1） */
  cpuHeavy: boolean
  /** 只在有积压时检查「多久没跑」（事件驱动队列，空队列不算异常） */
  backlogOnly?: boolean
  description: string
}

export const BRAIN_TASKS: readonly BrainTask[] = [
  {
    key: 'domain-events',
    name: '领域事件投递',
    kind: 'queue',
    queue: QUEUES.domainEvents,
    expectedEverySeconds: 30,
    timeoutSeconds: 60,
    retry: '最多 8 次，指数退避',
    cpuHeavy: false,
    backlogOnly: true,
    description: 'Outbox 投递来的领域事件（内容变更、设备上下线、发布状态）',
  },
  {
    key: 'maintenance',
    name: '定时清理',
    kind: 'cron',
    queue: QUEUES.maintenance,
    expectedEverySeconds: 900,
    timeoutSeconds: 300,
    retry: '1 次',
    cpuHeavy: false,
    description: '清理已投递的 outbox、过期幂等键与过期设备凭据墓碑',
  },
  {
    key: 'basemap-tiles',
    name: '底图切片',
    kind: 'queue',
    queue: QUEUES.basemapTiles,
    expectedEverySeconds: 300,
    timeoutSeconds: 3600,
    retry: '2 次，间隔 30 秒',
    cpuHeavy: true,
    backlogOnly: true,
    description: '上传底图后切成瓦片；大图要几分钟',
  },
  {
    key: 'tts-synthesize',
    name: '讲解音频合成',
    kind: 'queue',
    queue: QUEUES.ttsSynthesize,
    expectedEverySeconds: 120,
    timeoutSeconds: 600,
    retry: '4 次，指数退避',
    cpuHeavy: false,
    backlogOnly: true,
    description: '一条语言内容一个任务，调用朗读边车合成音频',
  },
  {
    key: 'phrase-synthesize',
    name: '短语音频合成',
    kind: 'queue',
    queue: QUEUES.phraseSynthesize,
    expectedEverySeconds: 120,
    timeoutSeconds: 600,
    retry: '4 次，指数退避',
    cpuHeavy: false,
    backlogOnly: true,
    description: '常用短语库一条「短语 × 语种」一个任务',
  },
  {
    key: 'release-build',
    name: '发布版本生成',
    kind: 'queue',
    queue: QUEUES.releaseBuild,
    expectedEverySeconds: 120,
    timeoutSeconds: 3600,
    retry: '1 次，间隔 30 秒',
    cpuHeavy: true,
    backlogOnly: true,
    description: '收集内容、签名、生成完整包与差分包',
  },
  {
    key: 'release-schedule',
    name: '定时发布',
    kind: 'queue',
    queue: QUEUES.releaseSchedule,
    expectedEverySeconds: 60,
    timeoutSeconds: 900,
    retry: '不重试（失败落在业务表）',
    cpuHeavy: false,
    backlogOnly: true,
    description: '排程到点唤醒执行一条待发布',
  },
  {
    key: 'media-transcode',
    name: '视频转码',
    kind: 'queue',
    queue: QUEUES.mediaTranscode,
    expectedEverySeconds: 300,
    timeoutSeconds: 3600,
    retry: '1 次',
    cpuHeavy: true,
    backlogOnly: true,
    description: '视频转 H.264 1080p',
  },
  {
    key: 'assist-escalate',
    name: '求助超时升级',
    kind: 'queue',
    queue: QUEUES.assistEscalate,
    expectedEverySeconds: 60,
    timeoutSeconds: 30,
    retry: '3 次，间隔 5 秒',
    cpuHeavy: false,
    backlogOnly: true,
    description: '建单 60 秒无人接则升级通知更多人',
  },
  {
    key: 'route-recompute',
    name: '路网自动重算',
    kind: 'queue',
    queue: QUEUES.routeRecompute,
    expectedEverySeconds: 120,
    timeoutSeconds: 120,
    retry: '2 次，间隔 10 秒',
    cpuHeavy: true,
    backlogOnly: true,
    description: '设备位 / 点位挪动、路网保存后重挂漂移入口并重算路线',
  },
  {
    key: 'health-patrol',
    name: '健康巡检',
    kind: 'cron',
    queue: QUEUES.healthPatrol,
    expectedEverySeconds: 300,
    timeoutSeconds: 120,
    retry: '1 次，间隔 30 秒',
    cpuHeavy: false,
    description: '知径智慧导览大脑：每 5 分钟检查数据库、队列、存储、下发与路网',
  },
  {
    key: 'release-tick',
    name: '精确推进',
    kind: 'loop',
    expectedEverySeconds: 60,
    timeoutSeconds: 60,
    retry: '下一拍重来',
    cpuHeavy: false,
    description: '每秒推进排程下发、自动重发退避（带运行中守卫，不会重叠）',
  },
  {
    key: 'device-maintenance',
    name: '设备与发布维护',
    kind: 'loop',
    expectedEverySeconds: 60,
    timeoutSeconds: 300,
    retry: '下一轮重来',
    cpuHeavy: false,
    description: '每 60 秒清扫过期指令、重发、求助升级兜底与统计汇总',
  },
  {
    key: 'outbox-relay',
    name: 'Outbox 投递',
    kind: 'loop',
    expectedEverySeconds: 60,
    timeoutSeconds: 60,
    retry: '下一轮重来',
    cpuHeavy: false,
    description: '把 outbox 里未投递的事件写入 pg-boss 与 Redis 实时频道',
  },
]

export const BRAIN_TASK_BY_KEY = new Map(BRAIN_TASKS.map((task) => [task.key, task]))

/** 有死信队列的队列（死信条数 > 0 时巡检报警，可重新入队） */
export const DEAD_LETTER_QUEUES: readonly { queue: string; label: string; retryTo: string }[] = [
  { queue: QUEUES.domainEventsDead, label: '领域事件', retryTo: QUEUES.domainEvents },
  { queue: QUEUES.ttsSynthesizeDead, label: '讲解音频合成', retryTo: QUEUES.ttsSynthesize },
  { queue: QUEUES.phraseSynthesizeDead, label: '短语音频合成', retryTo: QUEUES.phraseSynthesize },
]

/** 所有登记过的队列（含死信），巡检一次性取积压 */
export function registeredQueues(): string[] {
  const names = new Set<string>()
  for (const task of BRAIN_TASKS) if (task.queue) names.add(task.queue)
  for (const dead of DEAD_LETTER_QUEUES) names.add(dead.queue)
  return [...names]
}
