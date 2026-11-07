import type { Intent } from '@zhijing/contract'
import type { FrecencyReader } from './types.js'

/**
 * 个性化排序（frecency = 频率 × 新近度，参考浏览器地址栏的做法）。
 * 每次执行记一次：次数 + 最后使用时间 + 那次的意图（用于空输入时的"最近使用"）。
 * 存储由调用方提供（后台按用户存 localStorage），键里不放个人信息以外的东西。
 */
export interface FrecencyEntry {
  key: string
  count: number
  /** 毫秒时间戳 */
  last: number
  intent: Intent
}

export interface FrecencyStorage {
  load(): FrecencyEntry[]
  save(entries: FrecencyEntry[]): void
}

const DAY = 86_400_000
const MAX_ENTRIES = 200

/** 意图的身份：动作 + 槽位里的实体 ID 与取值（不含置信分等） */
export function intentKey(intent: Pick<Intent, 'action' | 'slots'>): string {
  const s = intent.slots
  const parts = [
    intent.action,
    s.project?.id,
    s.space?.id,
    s.poi?.id,
    s.device?.id,
    s.member?.id,
    s.role?.id,
    s.status,
    s.value,
  ]
  return parts
    .map((p) => p ?? '')
    .join('|')
    .replace(/\|+$/, '')
}

/** 新近度权重：一天内 1、一周内 0.7、一月内 0.5、更早 0.3 */
export function recencyWeight(ageMs: number): number {
  if (ageMs < DAY) return 1
  if (ageMs < 7 * DAY) return 0.7
  if (ageMs < 30 * DAY) return 0.5
  return 0.3
}

export class FrecencyStore implements FrecencyReader {
  readonly #storage: FrecencyStorage
  #entries: Map<string, FrecencyEntry>

  constructor(storage: FrecencyStorage) {
    this.#storage = storage
    this.#entries = new Map(storage.load().map((e) => [e.key, e]))
  }

  /** 0–1：log 压缩的次数 × 新近度 */
  score(key: string, now: Date): number {
    const e = this.#entries.get(key)
    if (!e) return 0
    const raw = e.count * recencyWeight(now.getTime() - e.last)
    return Math.min(1, Math.log2(1 + raw) / 5)
  }

  record(intent: Intent, now: Date): void {
    const key = intentKey(intent)
    const prev = this.#entries.get(key)
    this.#entries.set(key, {
      key,
      count: (prev?.count ?? 0) + 1,
      last: now.getTime(),
      intent: { ...intent, sources: ['history'] },
    })
    if (this.#entries.size > MAX_ENTRIES) {
      const sorted = [...this.#entries.values()].sort(
        (a, b) => this.score(b.key, now) - this.score(a.key, now),
      )
      this.#entries = new Map(sorted.slice(0, MAX_ENTRIES).map((e) => [e.key, e]))
    }
    this.#storage.save([...this.#entries.values()])
  }

  /** 最近常用的意图，按 frecency 从高到低 */
  recent(now: Date, limit = 5): Intent[] {
    return [...this.#entries.values()]
      .sort((a, b) => this.score(b.key, now) - this.score(a.key, now))
      .slice(0, limit)
      .map((e) => e.intent)
  }
}

/** 内存存储（测试与无 localStorage 的环境） */
export function memoryStorage(initial: FrecencyEntry[] = []): FrecencyStorage {
  let data = initial
  return {
    load: () => data,
    save: (entries) => {
      data = entries
    },
  }
}
