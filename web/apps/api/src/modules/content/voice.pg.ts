/**
 * 讲解音频生成管线（多语言与语音 §4.4–§4.7）：提供方配置与加密密钥、估算、批量生成（去重、限速、重试退避、熔断、
 * 额度统计与 80% 预警）、ffmpeg 后处理、对象存储、SSE 进度、试听候选与锁定。
 * 提供方：部署配置了 Edge 朗读边车（TTS_EDGE_URL）就默认用 Edge（免费 · 非官方接口）；租户在后台切到 Azure 且
 * Azure 已配置密钥时用 Azure。选择记在 speech_provider_configs 的 edge-readaloud 行（enabled = 用 Edge），
 * 这一行同时承载 Edge 的熔断状态与用量统计。都没有时一切照常：generate 返回 outcome = unconfigured，界面给出开通说明。
 */
import type { AudioAsset, TtsJob } from '@zhijing/contract'
import { scriptSource, uuidv7 } from '@zhijing/core'
import {
  type AudioAssetRow,
  and,
  appendToOutbox,
  asc,
  audioAssets,
  type Database,
  desc,
  eq,
  inArray,
  isNull,
  lexiconEntries,
  poiTexts,
  speechProviderConfigs,
  sql,
  tenantSecrets,
  ttsJobItems,
  ttsJobs,
  ttsUsage,
  withTenant,
} from '@zhijing/db'
import type { ObjectStorage } from '@zhijing/storage'
import { contractError } from '../../auth/errors.js'
import { buildEvent } from '../../events.js'
import { SecretBox } from './secret-box.js'
import {
  AzureSpeechProvider,
  billedChars,
  buildSsml,
  EdgeProvider,
  type ProcessedAudio,
  postprocess,
  synthHash,
  TtsError,
  type TtsProvider,
  voiceSettingsFor,
} from './speech.js'
import { storeAsset } from './store.js'
import {
  type ContentActor,
  type ContentService,
  overridesOf,
  type VoiceOverride,
} from './texts.pg.js'

/** 令牌桶限速（每个提供方每秒请求数）；生产用 Redis 共享，单测与单实例用进程内 */
export interface RateLimiter {
  acquire(key: string, perSecond: number): Promise<void>
}

export class MemoryRateLimiter implements RateLimiter {
  readonly #next = new Map<string, number>()
  async acquire(key: string, perSecond: number) {
    const now = Date.now()
    const at = Math.max(now, this.#next.get(key) ?? 0)
    this.#next.set(key, at + 1000 / Math.max(0.1, perSecond))
    if (at > now) await new Promise((r) => setTimeout(r, at - now))
  }
}

/** 多实例共享：按秒窗口计数（INCR + EXPIRE），超出则等到下一秒 */
export class RedisRateLimiter implements RateLimiter {
  constructor(
    readonly redis: {
      incr(k: string): Promise<number>
      expire(k: string, s: number): Promise<unknown>
    },
  ) {}
  async acquire(key: string, perSecond: number) {
    for (let guard = 0; guard < 600; guard++) {
      const second = Math.floor(Date.now() / 1000)
      const k = `zj:tts:rate:${key}:${second}`
      const n = await this.redis.incr(k)
      if (n === 1) await this.redis.expire(k, 2)
      if (n <= perSecond) return
      await new Promise((r) => setTimeout(r, 1000 - (Date.now() % 1000) + 5))
    }
  }
}

export type ProviderFactory = (config: {
  kind: string
  cloud: 'global' | 'china'
  region: string
  endpoint: string | null
  key: string
}) => TtsProvider

export type ProviderKind = 'azure-speech' | 'edge-readaloud'

/** kind = edge-readaloud 时 endpoint 是边车地址、key 为空 */
const defaultFactory: ProviderFactory = (c) =>
  c.kind === 'edge-readaloud'
    ? new EdgeProvider({ url: c.endpoint ?? '' })
    : new AzureSpeechProvider({
        cloud: c.cloud,
        region: c.region,
        endpoint: c.endpoint,
        key: c.key,
      })

/** Edge 边车的令牌桶初始值：社区接口，别打太猛（边车自己还有并发上限） */
const EDGE_RATE_LIMIT = { rps: 3, concurrency: 4 }

/** 重试上限（初始值）：可重试错误最多 5 次，pg-boss 指数退避 */
export const TTS_MAX_ATTEMPTS = 5
/** 熔断：连续失败 5 次（初始值）后暂停 5 分钟 */
const CIRCUIT_FAILURES = 5
const CIRCUIT_OPEN_MS = 5 * 60_000

const period = (d = new Date()) => d.toISOString().slice(0, 7)

type LangRow = Awaited<ReturnType<ContentService['languagesOf']>>[number]

/** textPlan 的结果：项目语种设置、读音词典、提供方种类（去重键含它） */
export interface TextPlan {
  providerKind: ProviderKind
  langs: LangRow[]
  lexicon: (typeof lexiconEntries.$inferSelect)[]
}

/** 一段文字的合成目标（与讲解音频 targets 的单条同构） */
export interface TextTarget {
  lang: string
  synth: string
  ssml: string
  chars: number
  voice: ReturnType<typeof voiceSettingsFor>
  loudness: number
  formats: string[]
}

export interface SynthesisResult {
  kind: string
  opus: { id: string; sha256: string; byteSize: number }
  mp3: { id: string; sha256: string; byteSize: number }
  processed: ProcessedAudio
  billed: number
}

export class VoiceService {
  readonly #db: Database
  readonly #storage: ObjectStorage
  readonly #content: ContentService
  readonly #secrets: SecretBox
  readonly #factory: ProviderFactory
  readonly #limiter: RateLimiter
  readonly #testTone: boolean
  readonly #edgeUrl: string | null
  readonly #fetch: typeof fetch
  /** 生成批次建好后把单条任务交给队列（server.ts 接 pg-boss；单测直接 drain） */
  enqueue: ((items: { tenantId: string; itemId: string; key: string }[]) => Promise<void>) | null =
    null

  constructor(deps: {
    db: Database
    storage: ObjectStorage
    content: ContentService
    secret: string
    factory?: ProviderFactory
    limiter?: RateLimiter
    /** 端到端冒烟：没配提供方时自动配一个测试音调提供方（factory 也应换成 TestToneProvider；生产环境不允许） */
    testTone?: boolean
    /** Edge 朗读边车地址（TTS_EDGE_URL）；配置了就默认用 Edge */
    edgeUrl?: string | null | undefined
    /** 探活用（单测可换） */
    fetch?: typeof fetch
  }) {
    this.#fetch = deps.fetch ?? fetch
    this.#db = deps.db
    this.#storage = deps.storage
    this.#content = deps.content
    this.#secrets = new SecretBox(deps.secret)
    this.#factory = deps.factory ?? defaultFactory
    this.#limiter = deps.limiter ?? new MemoryRateLimiter()
    this.#testTone = deps.testTone ?? false
    this.#edgeUrl = deps.edgeUrl?.trim() || null
  }

  // ───────────────────────── 密钥（AES-256-GCM，见 secret-box.ts） ─────────────────────────

  #encrypt(plain: string) {
    return this.#secrets.seal(plain)
  }

  #decrypt(text: string) {
    return this.#secrets.open(text)
  }

  // ───────────────────────── 提供方 ─────────────────────────

  async #config(tenantId: string, kind: ProviderKind = 'azure-speech') {
    const [row] = await withTenant(this.#db, tenantId, (tx) =>
      tx
        .select({ config: speechProviderConfigs, secret: tenantSecrets })
        .from(speechProviderConfigs)
        .leftJoin(tenantSecrets, eq(tenantSecrets.id, speechProviderConfigs.secretId))
        .where(and(eq(speechProviderConfigs.kind, kind), isNull(speechProviderConfigs.deletedAt))),
    )
    return row ?? null
  }

  /**
   * 生成时实际用哪个提供方：Edge 边车已部署且本租户没切走（没有 edge 行或 enabled）→ Edge；
   * 否则 Azure 已配置且启用 → Azure；切到 Azure 但 Azure 不可用 → 仍用 Edge；都没有 → null。
   */
  async #active(tenantId: string) {
    const [azure, edge] = await Promise.all([
      this.#config(tenantId, 'azure-speech'),
      this.#config(tenantId, 'edge-readaloud'),
    ])
    const azureReady = Boolean(azure?.config.enabled && azure.secret && azure.config.region)
    const edgeWanted = edge?.config.enabled ?? true
    // 切到了 Azure 但 Azure 后来不可用（密钥被删、停用）时回落到 Edge，不让生成断掉
    const kind: ProviderKind | null =
      this.#edgeUrl && (edgeWanted || !azureReady)
        ? 'edge-readaloud'
        : azureReady
          ? 'azure-speech'
          : null
    return { kind, azure, edge, azureReady }
  }

  /** Edge 行：记录选择、熔断与用量；第一次用 Edge 时建（默认启用，不计额度） */
  async #ensureEdgeRow(tenantId: string, enabled?: boolean) {
    await withTenant(this.#db, tenantId, async (tx) => {
      const [existing] = await tx
        .select({ id: speechProviderConfigs.id })
        .from(speechProviderConfigs)
        .where(
          and(
            eq(speechProviderConfigs.kind, 'edge-readaloud'),
            isNull(speechProviderConfigs.deletedAt),
          ),
        )
      if (existing) {
        if (enabled !== undefined)
          await tx
            .update(speechProviderConfigs)
            .set({ enabled })
            .where(eq(speechProviderConfigs.id, existing.id))
        return
      }
      await tx
        .insert(speechProviderConfigs)
        .values({
          tenantId,
          kind: 'edge-readaloud',
          cloud: 'global',
          enabled: enabled ?? true,
          monthlyFreeChars: 0,
          rateLimit: EDGE_RATE_LIMIT,
        })
        .onConflictDoNothing()
    })
    return this.#config(tenantId, 'edge-readaloud')
  }

  async #provider(
    tenantId: string,
  ): Promise<{ provider: TtsProvider; config: typeof speechProviderConfigs.$inferSelect } | null> {
    const active = await this.#active(tenantId)
    if (active.kind === 'edge-readaloud' && this.#edgeUrl) {
      const row = active.edge ?? (await this.#ensureEdgeRow(tenantId))
      if (!row) return null
      return {
        provider: this.#factory({
          kind: 'edge-readaloud',
          cloud: 'global',
          region: '',
          endpoint: this.#edgeUrl,
          key: '',
        }),
        config: row.config,
      }
    }
    let row = active.azure
    if (!row && this.#testTone && !active.kind) {
      await this.configure(
        { tenantId, userId: null, scope: undefined },
        {
          cloud: 'global',
          region: 'testtone',
          key: 'test-tone-not-a-real-key',
          enabled: true,
          monthlyFreeChars: 500_000,
          alertRatio: 0.8,
        },
      )
      row = await this.#config(tenantId)
    }
    if (!row?.config.enabled || !row.secret || !row.config.region) return null
    return {
      provider: this.#factory({
        kind: row.config.kind,
        cloud: row.config.cloud as 'global' | 'china',
        region: row.config.region,
        endpoint: row.config.endpoint,
        key: this.#decrypt(row.secret.ciphertext),
      }),
      config: row.config,
    }
  }

  /** 生成用的提供方种类（去重键里含它）；测试音调模式没配任何提供方时按 Azure 算 */
  async #activeKind(tenantId: string): Promise<ProviderKind | null> {
    const active = await this.#active(tenantId)
    return active.kind ?? (this.#testTone ? 'azure-speech' : null)
  }

  /** 生成会用的提供方种类（短语库等其他调用方用来算去重键与展示）；没有可用提供方时 null */
  async activeKind(tenantId: string): Promise<ProviderKind | null> {
    return this.#activeKind(tenantId)
  }

  /**
   * 任意一段文字（常用短语等）的合成计划：项目语种设置、读音词典、提供方种类各取一次，之后逐条用 textTarget 现算。
   * 与讲解音频同一套 SSML、读音词典与去重键，所以同样的话、同样的音色在两边只合成一次的规则一致。
   */
  async textPlan(actor: ContentActor, projectId: string): Promise<TextPlan> {
    const project = await this.#content.project(actor, projectId)
    const langs = await this.#content.languagesOf(actor.tenantId, projectId, project.languages)
    // 未配置时按 Edge（默认提供方）算，与讲解音频的估算口径一致
    const providerKind = (await this.#activeKind(actor.tenantId)) ?? 'edge-readaloud'
    const lexicon = await withTenant(this.#db, actor.tenantId, (tx) =>
      tx
        .select()
        .from(lexiconEntries)
        .where(and(eq(lexiconEntries.projectId, projectId), isNull(lexiconEntries.deletedAt))),
    )
    return { providerKind, langs, lexicon }
  }

  textTarget(plan: TextPlan, lang: string, text: string): TextTarget | null {
    const settings = plan.langs.find((l) => l.lang === lang)
    if (!settings || !text.trim()) return null
    const voice = voiceSettingsFor(settings)
    const built = buildSsml(text, voice, plan.lexicon.filter((e) => e.lang === lang) as never)
    return {
      lang,
      synth: synthHash(plan.providerKind, voice, built.ssmlHash, settings.loudnessTarget),
      ssml: built.ssml,
      chars: billedChars(built.ssml),
      voice,
      loudness: settings.loudnessTarget,
      formats: settings.formats,
    }
  }

  /**
   * 合成一条并落存储：熔断检查 → 限速 → 合成 → ffmpeg 后处理（修边、响度归一、opus + mp3）→ 对象存储 → 用量与 80% 预警
   * → 清熔断计数。提供方或后处理失败时累加熔断计数并抛 TtsError（调用方决定重试还是记失败）。没有可用提供方返回 null。
   * 讲解音频的队列 worker（processItem）与常用短语库共用这一段。
   */
  async synthesize(
    tenantId: string,
    target: { ssml: string; loudness: number; lang: string },
  ): Promise<SynthesisResult | null> {
    const p = await this.#provider(tenantId)
    if (!p) return null
    return this.#synthesizeWith(tenantId, p, target)
  }

  async #synthesizeWith(
    tenantId: string,
    p: { provider: TtsProvider; config: typeof speechProviderConfigs.$inferSelect },
    target: { ssml: string; loudness: number; lang: string },
  ): Promise<SynthesisResult> {
    return this.#guarded(tenantId, p, target.ssml, async (result) => {
      const processed = await postprocess(result.audio, target.loudness, result.container ?? 'wav')
      const opus = await storeAsset(
        this.#db,
        this.#storage,
        tenantId,
        processed.opus,
        'audio/ogg',
        '.opus',
        `${target.lang}.opus`,
      )
      const mp3 = await storeAsset(
        this.#db,
        this.#storage,
        tenantId,
        processed.mp3,
        'audio/mpeg',
        '.mp3',
        `${target.lang}.mp3`,
      )
      return { kind: p.config.kind, opus, mp3, processed, billed: result.billedChars }
    })
  }

  /**
   * 调一次提供方，前后包上熔断检查、限速、用量统计与熔断计数（讲解音频、短语音频、实时译音共用）。
   * after 失败（如后处理）与提供方失败一样累加熔断计数并抛 TtsError。
   */
  async #guarded<T>(
    tenantId: string,
    p: { provider: TtsProvider; config: typeof speechProviderConfigs.$inferSelect },
    ssml: string,
    after: (result: Awaited<ReturnType<TtsProvider['synthesize']>>) => Promise<T>,
  ): Promise<T> {
    const circuit = p.config.circuit
    if (circuit.openUntil && new Date(circuit.openUntil) > new Date())
      throw new TtsError('TTS_PROVIDER_DOWN', '熔断中')
    try {
      await this.#limiter.acquire(`${tenantId}:${p.provider.id}`, p.config.rateLimit.rps)
      const result = await p.provider.synthesize({ ssml })
      const value = await after(result)
      await this.#usage(tenantId, p.config, result.billedChars)
      await withTenant(this.#db, tenantId, (tx) =>
        tx
          .update(speechProviderConfigs)
          .set({ circuit: { failures: 0, openUntil: null } })
          .where(eq(speechProviderConfigs.id, p.config.id)),
      )
      return value
    } catch (error) {
      const tts =
        error instanceof TtsError
          ? error
          : new TtsError('TTS_PROVIDER_DOWN', (error as Error).message)
      const failures = circuit.failures + 1
      await withTenant(this.#db, tenantId, (tx) =>
        tx
          .update(speechProviderConfigs)
          .set({
            circuit: {
              failures,
              openUntil:
                failures >= CIRCUIT_FAILURES
                  ? new Date(Date.now() + CIRCUIT_OPEN_MS).toISOString()
                  : null,
            },
          })
          .where(eq(speechProviderConfigs.id, p.config.id)),
      )
      throw tts
    }
  }

  /**
   * 现场朗读一句（实时语音翻译的译音，§6.3 组合档的 TTS 段）：与讲解音频同一个提供方、同一套 SSML 与读音词典、
   * 熔断与限速、响度归一，但只出 MP3、不落对象存储、不建资源记录（§6.6 实时对话内容不留存）；照常计入用量。
   * 项目没有这个语种或没有可用提供方时返回 null（调用方只出文字）。
   */
  async speak(
    actor: ContentActor,
    projectId: string,
    lang: string,
    text: string,
  ): Promise<{ audio: Uint8Array; durationMs: number; provider: string } | null> {
    const plan = await this.textPlan(actor, projectId)
    const target = this.textTarget(plan, lang, text)
    if (!target) return null
    const p = await this.#provider(actor.tenantId)
    if (!p) return null
    return this.#guarded(actor.tenantId, p, target.ssml, async (result) => {
      const processed = await postprocess(result.audio, target.loudness, result.container ?? 'wav')
      return { audio: processed.mp3, durationMs: processed.durationMs, provider: p.config.kind }
    })
  }

  async status(actor: ContentActor) {
    const { kind, azure: row, edge } = await this.#active(actor.tenantId)
    const usages = await withTenant(this.#db, actor.tenantId, (tx) =>
      tx
        .select()
        .from(ttsUsage)
        .where(
          and(
            eq(ttsUsage.period, period()),
            inArray(ttsUsage.provider, ['azure-speech', 'edge-readaloud']),
          ),
        ),
    )
    const usage = usages.find((u) => u.provider === 'azure-speech')
    const edgeUsage = usages.find((u) => u.provider === 'edge-readaloud')
    const free = row?.config.monthlyFreeChars ?? 500_000
    const configured = Boolean(row?.secret && row.config.region)
    return {
      ready: kind !== null,
      active: kind,
      experimentalAllowed: false,
      providers: [
        {
          kind: 'azure-speech' as const,
          configured,
          enabled: row?.config.enabled ?? false,
          experimental: false,
          official: true,
          free: false,
          cloud: (row?.config.cloud as 'global' | 'china' | undefined) ?? null,
          region: row?.config.region ?? null,
          endpoint: row?.config.endpoint ?? null,
          keyLast4: row?.secret?.last4 ?? null,
          monthlyFreeChars: free,
          alertRatio: row?.config.alertRatio ?? 0.8,
          usage: {
            period: period(),
            chars: usage?.chars ?? 0,
            requests: usage?.requests ?? 0,
            ratio: free ? Math.round(((usage?.chars ?? 0) / free) * 1000) / 1000 : 0,
          },
        },
        {
          // 免费 · 非官方接口：边车地址属于部署配置，不对租户展示
          kind: 'edge-readaloud' as const,
          configured: Boolean(this.#edgeUrl),
          enabled: Boolean(this.#edgeUrl) && (edge?.config.enabled ?? true),
          experimental: false,
          official: false,
          free: true,
          cloud: null,
          region: null,
          endpoint: null,
          keyLast4: null,
          monthlyFreeChars: 0,
          alertRatio: 0.8,
          usage: {
            period: period(),
            chars: edgeUsage?.chars ?? 0,
            requests: edgeUsage?.requests ?? 0,
            ratio: 0,
          },
        },
      ],
    }
  }

  /**
   * Edge 朗读可用性：没部署边车 → not_deployed；探 /healthz（3 秒）不通 → unreachable；连续失败熔断中 → circuit_open。
   * 界面只展示 Edge（Azure 只在后端保留，不在界面暴露）。
   */
  async health(actor: ContentActor) {
    const checkedAt = new Date().toISOString()
    const base = { version: null, retryAt: null, checkedAt }
    // 端到端冒烟（非生产）：没有边车时用测试音调合成，按可用算
    if (!this.#edgeUrl && this.#testTone)
      return { ...base, version: 'test-tone', available: true, reason: null, detail: null }
    if (!this.#edgeUrl)
      return {
        ...base,
        available: false,
        reason: 'not_deployed' as const,
        detail: '部署时没有启用 Edge 朗读服务（TTS_EDGE_URL），请运维按部署说明打开',
      }
    const edge = await this.#config(actor.tenantId, 'edge-readaloud')
    const openUntil = edge?.config.circuit.openUntil
      ? new Date(edge.config.circuit.openUntil)
      : null
    let version: string | null = null
    let reachable = false
    try {
      const res = await this.#fetch(`${this.#edgeUrl.replace(/\/$/, '')}/healthz`, {
        signal: AbortSignal.timeout(3000),
      })
      if (res.ok) {
        const body = (await res.json().catch(() => ({}))) as { edgeTts?: string }
        version = body.edgeTts ?? null
        reachable = true
      }
    } catch {}
    if (!reachable)
      return {
        ...base,
        available: false,
        reason: 'unreachable' as const,
        detail: '连不上 Edge 朗读服务，请检查服务是否在运行',
      }
    if (openUntil && openUntil > new Date())
      return {
        ...base,
        version,
        available: false,
        reason: 'circuit_open' as const,
        detail: '最近连续合成失败，已暂停，到点自动重试；多半是微软改了接口，升级朗读服务即可恢复',
        retryAt: openUntil.toISOString(),
      }
    return { ...base, version, available: true, reason: null, detail: null }
  }

  /** 选择提供方：所选不可用时 TTS_NOT_CONFIGURED；选择记在 edge 行的 enabled 上 */
  async select(actor: ContentActor, kind: ProviderKind) {
    const active = await this.#active(actor.tenantId)
    if (kind === 'edge-readaloud' && !this.#edgeUrl) throw contractError('TTS_NOT_CONFIGURED')
    if (kind === 'azure-speech') {
      const azure = active.azure
      if (!azure?.secret || !azure.config.region) throw contractError('TTS_NOT_CONFIGURED')
      if (!azure.config.enabled)
        await withTenant(this.#db, actor.tenantId, (tx) =>
          tx
            .update(speechProviderConfigs)
            .set({ enabled: true })
            .where(eq(speechProviderConfigs.id, azure.config.id)),
        )
    }
    await this.#ensureEdgeRow(actor.tenantId, kind === 'edge-readaloud')
    await withTenant(this.#db, actor.tenantId, async (tx) => {
      const { appendAudit } = await import('../../auth/access.js')
      await appendAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'voice.provider_selected',
        targetType: 'tenant',
        targetId: actor.tenantId,
        before: { kind: active.kind },
        after: { kind },
        ...(actor.traceId ? { traceId: actor.traceId } : {}),
      })
    })
    return this.status(actor)
  }

  async configure(
    actor: ContentActor,
    input: {
      cloud: 'global' | 'china'
      region: string
      endpoint?: string | undefined
      key?: string | undefined
      enabled: boolean
      monthlyFreeChars: number
      alertRatio: number
    },
  ) {
    await withTenant(this.#db, actor.tenantId, async (tx) => {
      const [existing] = await tx
        .select()
        .from(speechProviderConfigs)
        .where(
          and(
            eq(speechProviderConfigs.kind, 'azure-speech'),
            isNull(speechProviderConfigs.deletedAt),
          ),
        )
      let secretId = existing?.secretId ?? null
      if (input.key) {
        const values = {
          ciphertext: this.#encrypt(input.key),
          last4: input.key.slice(-4),
          rotatedAt: new Date(),
        }
        if (secretId)
          await tx.update(tenantSecrets).set(values).where(eq(tenantSecrets.id, secretId))
        else {
          const [s] = await tx
            .insert(tenantSecrets)
            .values({
              tenantId: actor.tenantId,
              kind: 'azure-speech-key',
              label: 'Azure 语音密钥',
              createdBy: actor.userId,
              ...values,
            })
            .returning({ id: tenantSecrets.id })
          secretId = s?.id ?? null
        }
      }
      const values = {
        cloud: input.cloud,
        region: input.region,
        endpoint: input.endpoint ?? null,
        enabled: input.enabled,
        monthlyFreeChars: input.monthlyFreeChars,
        alertRatio: input.alertRatio,
        secretId,
        circuit: { failures: 0, openUntil: null },
      }
      if (existing)
        await tx
          .update(speechProviderConfigs)
          .set(values)
          .where(eq(speechProviderConfigs.id, existing.id))
      else
        await tx
          .insert(speechProviderConfigs)
          .values({ tenantId: actor.tenantId, kind: 'azure-speech', ...values })
      const { appendAudit } = await import('../../auth/access.js')
      await appendAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'voice.provider_configured',
        targetType: 'tenant',
        targetId: actor.tenantId,
        after: {
          kind: 'azure-speech',
          cloud: input.cloud,
          region: input.region,
          keyChanged: Boolean(input.key),
        },
        ...(actor.traceId ? { traceId: actor.traceId } : {}),
      })
    })
    return this.status(actor)
  }

  async voices(actor: ContentActor, locale?: string) {
    const p = await this.#provider(actor.tenantId)
    if (!p) return []
    try {
      return await p.provider.listVoices(locale)
    } catch (error) {
      if (error instanceof TtsError) throw contractError(error.key)
      throw error
    }
  }

  // ───────────────────────── 范围、估算、生成 ─────────────────────────

  async targets(
    actor: ContentActor,
    scope: {
      projectId: string
      mode: 'selected' | 'stale' | 'missing' | 'all'
      poiIds?: string[] | undefined
      langs?: string[] | undefined
      force?: boolean | undefined
    },
    overrides: { voice?: string | undefined; rate?: number | undefined } = {},
  ) {
    const project = await this.#content.project(actor, scope.projectId)
    const langs = await this.#content.languagesOf(
      actor.tenantId,
      scope.projectId,
      project.languages,
    )
    const enabled = langs.filter((l) => l.enabled && (!scope.langs || scope.langs.includes(l.lang)))
    // 去重键含提供方：换提供方后旧音频显示为过期；未配置时按 Edge（默认提供方）估算
    const providerKind = (await this.#activeKind(actor.tenantId)) ?? 'edge-readaloud'
    return withTenant(this.#db, actor.tenantId, async (tx) => {
      const texts = await tx
        .select()
        .from(poiTexts)
        .where(
          and(
            eq(poiTexts.projectId, scope.projectId),
            isNull(poiTexts.deletedAt),
            inArray(poiTexts.lang, enabled.length ? enabled.map((l) => l.lang) : ['-']),
            scope.poiIds?.length ? inArray(poiTexts.poiId, scope.poiIds) : undefined,
          ),
        )
      const lexicon = await tx
        .select()
        .from(lexiconEntries)
        .where(and(eq(lexiconEntries.projectId, scope.projectId), isNull(lexiconEntries.deletedAt)))
      const current = texts.length
        ? await tx
            .select()
            .from(audioAssets)
            .where(
              and(
                inArray(
                  audioAssets.poiTextId,
                  texts.map((t) => t.id),
                ),
                isNull(audioAssets.deletedAt),
              ),
            )
        : []
      // 没有显式给声音时，沿用这一条之前单独选过的声音
      const sticky: Map<string, VoiceOverride> =
        overrides.voice === undefined ? await overridesOf(tx, current) : new Map()
      const out: {
        textId: string
        lang: string
        synth: string
        ssml: string
        lexiconHash: string
        ssmlHash: string
        chars: number
        formats: string[]
        voice: ReturnType<typeof voiceSettingsFor>
        loudness: number
        reuse: boolean
      }[] = []
      for (const t of texts) {
        const script = scriptSource(t)
        if (!script) continue
        const settings = enabled.find((l) => l.lang === t.lang)
        if (!settings) continue
        const stuck = sticky.get(t.id)
        const voice = voiceSettingsFor({
          ...settings,
          voice: overrides.voice ?? stuck?.voice ?? settings.voice,
          rate: overrides.rate ?? stuck?.rate ?? settings.rate,
        })
        const built = buildSsml(script, voice, lexicon.filter((e) => e.lang === t.lang) as never)
        const synth = synthHash(providerKind, voice, built.ssmlHash, settings.loudnessTarget)
        const mine = current.filter((a) => a.poiTextId === t.id)
        const cur = mine.filter((a) => a.isCurrent)
        if (cur.some((a) => a.locked)) continue
        const isCurrentFresh =
          cur.length > 0 && cur.every((a) => a.synthHash === synth && a.status === 'ready')
        const fresh = isCurrentFresh && !scope.force
        if (scope.mode === 'missing' && cur.length) continue
        if (scope.mode === 'stale' && (!cur.length || fresh)) continue
        if (scope.mode === 'all' && fresh) continue
        if (scope.mode === 'selected' && fresh) continue
        out.push({
          textId: t.id,
          lang: t.lang,
          synth,
          ssml: built.ssml,
          lexiconHash: built.lexiconHash,
          ssmlHash: built.ssmlHash,
          chars: billedChars(built.ssml),
          formats: settings.formats,
          voice,
          loudness: settings.loudnessTarget,
          reuse: false,
        })
      }
      // 去重：同租户已有同样去重键的 ready 音频 → 直接复用，不发请求
      const synths = [...new Set(out.map((o) => o.synth))]
      const ready = synths.length
        ? await tx
            .select({ synth: audioAssets.synthHash })
            .from(audioAssets)
            .where(and(inArray(audioAssets.synthHash, synths), eq(audioAssets.status, 'ready')))
        : []
      const readySet = new Set(scope.force ? [] : ready.map((r) => r.synth))
      const firstOf = new Set<string>()
      for (const o of out) {
        if (readySet.has(o.synth) || firstOf.has(o.synth)) o.reuse = true
        firstOf.add(o.synth)
      }
      return out
    })
  }

  async estimate(actor: ContentActor, scope: Parameters<VoiceService['targets']>[1]) {
    const targets = await this.targets(actor, scope)
    const status = await this.status(actor)
    const current = status.providers.find((p) => p.kind === status.active)
    const toSynthesize = targets.filter((t) => !t.reuse)
    const chars = toSynthesize.reduce((s, t) => s + t.chars, 0)
    const used = current?.usage.chars ?? 0
    // Edge 朗读不计额度：freeChars = 0、永不超额
    const free = current && !current.free ? current.monthlyFreeChars : 0
    return {
      items: targets.length,
      toSynthesize: toSynthesize.length,
      deduped: targets.length - toSynthesize.length,
      chars,
      usedChars: used,
      freeChars: free,
      wouldExceed: free > 0 && used + chars > free,
      provider: status.active,
    }
  }

  async generate(
    actor: ContentActor,
    input: Parameters<VoiceService['targets']>[1] & {
      voice?: string | undefined
      rate?: number | undefined
    },
  ) {
    const estimate = await this.estimate(actor, input)
    const provider = await this.#provider(actor.tenantId)
    if (!provider) return { outcome: 'unconfigured' as const, job: null, estimate }
    const targets = await this.targets(actor, input, { voice: input.voice, rate: input.rate })
    if (!targets.length) return { outcome: 'nothing' as const, job: null, estimate }
    const jobId = uuidv7()
    const items = targets.map((t) => ({ id: uuidv7(), textId: t.textId, synth: t.synth }))
    await withTenant(this.#db, actor.tenantId, async (tx) => {
      await tx.insert(ttsJobs).values({
        id: jobId,
        tenantId: actor.tenantId,
        projectId: input.projectId,
        scope: {
          ...input,
          voice: input.voice ?? null,
          rate: input.rate ?? null,
          voiceIsDefault: input.voice !== undefined && (await this.#isDefaultVoice(actor, input)),
        },
        requestedBy: actor.userId,
        provider: provider.config.kind,
        total: items.length,
        charsEstimated: estimate.chars,
      })
      for (let i = 0; i < items.length; i += 500)
        await tx.insert(ttsJobItems).values(
          items.slice(i, i + 500).map((it) => ({
            id: it.id,
            tenantId: actor.tenantId,
            jobId,
            poiTextId: it.textId,
            format: 'opus',
            synthHash: it.synth,
          })),
        )
      await appendToOutbox(tx, [
        buildEvent('content.voice.job_created', {
          tenantId: actor.tenantId,
          traceId: actor.traceId,
          payload: { jobId, projectId: input.projectId, items: items.length },
        }),
      ])
    })
    return { outcome: 'queued' as const, job: await this.job(actor, jobId), estimate }
  }

  /** 给的声音是不是这些语种的默认声音（是 → 恢复跟随默认，不记为单独选的声音） */
  async #isDefaultVoice(
    actor: ContentActor,
    input: { projectId: string; langs?: string[] | undefined; voice?: string | undefined },
  ) {
    const project = await this.#content.project(actor, input.projectId)
    const langs = await this.#content.languagesOf(
      actor.tenantId,
      input.projectId,
      project.languages,
    )
    const scoped = langs.filter((l) => l.enabled && (!input.langs || input.langs.includes(l.lang)))
    return scoped.length > 0 && scoped.every((l) => voiceSettingsFor(l).voice === input.voice)
  }

  /** Outbox 事件 → 队列：每条一个任务，singletonKey = 内容 ID + 去重键（并发提交同一条不会重复合成） */
  async dispatchJob(tenantId: string, jobId: string) {
    const items = await withTenant(this.#db, tenantId, (tx) =>
      tx
        .select({ id: ttsJobItems.id, textId: ttsJobItems.poiTextId, synth: ttsJobItems.synthHash })
        .from(ttsJobItems)
        .where(and(eq(ttsJobItems.jobId, jobId), eq(ttsJobItems.status, 'queued'))),
    )
    if (this.enqueue)
      await this.enqueue(
        items.map((i) => ({ tenantId, itemId: i.id, key: `${i.textId}:${i.synth}` })),
      )
    return items.length
  }

  /** 单测与无队列环境：把排队中的条目逐条跑完 */
  async drain(tenantId: string, jobId: string) {
    const items = await withTenant(this.#db, tenantId, (tx) =>
      tx
        .select({ id: ttsJobItems.id })
        .from(ttsJobItems)
        .where(and(eq(ttsJobItems.jobId, jobId), eq(ttsJobItems.status, 'queued')))
        .orderBy(asc(ttsJobItems.id)),
    )
    for (const item of items) {
      for (let attempt = 1; attempt <= TTS_MAX_ATTEMPTS; attempt++) {
        try {
          await this.processItem(tenantId, item.id, attempt)
          break
        } catch (error) {
          if (attempt === TTS_MAX_ATTEMPTS) throw error
        }
      }
    }
  }

  async #finishItem(
    tenantId: string,
    itemId: string,
    jobId: string,
    status: 'done' | 'skipped' | 'failed',
    patch: { errorKey?: string | null; audioAssetId?: string | null; billed?: number } = {},
  ) {
    await withTenant(this.#db, tenantId, async (tx) => {
      await tx
        .update(ttsJobItems)
        .set({
          status,
          errorKey: patch.errorKey ?? null,
          audioAssetId: patch.audioAssetId ?? null,
          updatedAt: new Date(),
        })
        .where(eq(ttsJobItems.id, itemId))
      const col =
        status === 'done' ? ttsJobs.done : status === 'skipped' ? ttsJobs.skipped : ttsJobs.failed
      await tx
        .update(ttsJobs)
        .set({
          [status]: sql`${col} + 1`,
          charsBilled: sql`${ttsJobs.charsBilled} + ${patch.billed ?? 0}`,
          status: sql`case when ${ttsJobs.done} + ${ttsJobs.skipped} + ${ttsJobs.failed} + 1 >= ${ttsJobs.total} then 'done' else 'running' end`,
          finishedAt: sql`case when ${ttsJobs.done} + ${ttsJobs.skipped} + ${ttsJobs.failed} + 1 >= ${ttsJobs.total} then now() else null end`,
          startedAt: sql`coalesce(${ttsJobs.startedAt}, now())`,
        } as never)
        .where(eq(ttsJobs.id, jobId))
    })
  }

  /**
   * 处理一条（队列 worker，至少一次）：已完成的跳过；同去重键已有 ready 音频 → 复制引用；否则限速 → 合成 → 后处理 → 存储。
   * 可重试错误抛出交给 pg-boss 退避；不可重试的写 error_key；额度用尽 → 批次暂停（不是失败）。
   */
  async processItem(
    tenantId: string,
    itemId: string,
    attempt = 1,
  ): Promise<'done' | 'skipped' | 'failed' | 'paused' | 'noop'> {
    const [ctx] = await withTenant(this.#db, tenantId, (tx) =>
      tx
        .select({ item: ttsJobItems, job: ttsJobs, text: poiTexts })
        .from(ttsJobItems)
        .innerJoin(ttsJobs, eq(ttsJobs.id, ttsJobItems.jobId))
        .innerJoin(poiTexts, eq(poiTexts.id, ttsJobItems.poiTextId))
        .where(eq(ttsJobItems.id, itemId)),
    )
    if (
      !ctx ||
      ctx.item.status === 'done' ||
      ctx.item.status === 'skipped' ||
      ctx.item.status === 'failed'
    )
      return 'noop'
    if (ctx.job.status === 'cancelled') return 'noop'
    const { item, job, text } = ctx
    const actor: ContentActor = { tenantId, userId: job.requestedBy, scope: undefined }
    const scope = job.scope as {
      voice?: string | null
      rate?: number | null
      force?: boolean
    }
    const targets = await this.targets(
      actor,
      {
        projectId: job.projectId,
        mode: 'all',
        poiIds: [text.poiId],
        langs: [text.lang],
        force: scope.force,
      },
      { voice: scope.voice ?? undefined, rate: scope.rate ?? undefined },
    )
    const target = targets.find((t) => t.textId === text.id && t.synth === item.synthHash)
    if (!target) {
      // 稿子在排队期间又变了（或已是最新）：这一条作废，新的批次会处理
      await this.#finishItem(tenantId, itemId, job.id, 'skipped')
      return 'skipped'
    }
    // 去重：同租户同去重键的 ready 音频
    const reuse = await withTenant(this.#db, tenantId, (tx) =>
      tx
        .select()
        .from(audioAssets)
        .where(
          and(
            eq(audioAssets.synthHash, item.synthHash),
            eq(audioAssets.status, 'ready'),
            isNull(audioAssets.deletedAt),
          ),
        ),
    )
    if (reuse.length && !scope.force) {
      const ids = await this.#setAudio(tenantId, job, text.id, text.lang, target, reuse, null)
      await this.#finishItem(tenantId, itemId, job.id, 'skipped', { audioAssetId: ids[0] ?? null })
      return 'skipped'
    }
    const p = await this.#provider(tenantId)
    if (!p) {
      await this.#finishItem(tenantId, itemId, job.id, 'failed', { errorKey: 'TTS_NOT_CONFIGURED' })
      return 'failed'
    }
    const circuit = p.config.circuit
    if (circuit.openUntil && new Date(circuit.openUntil) > new Date())
      throw new TtsError('TTS_PROVIDER_DOWN', '熔断中')
    await withTenant(this.#db, tenantId, (tx) =>
      tx
        .update(ttsJobItems)
        .set({ status: 'running', attempts: attempt, updatedAt: new Date() })
        .where(eq(ttsJobItems.id, itemId)),
    )
    let synthesized: SynthesisResult
    try {
      synthesized = await this.#synthesizeWith(tenantId, p, {
        ssml: target.ssml,
        loudness: target.loudness,
        lang: text.lang,
      })
    } catch (error) {
      const tts =
        error instanceof TtsError
          ? error
          : new TtsError('TTS_PROVIDER_DOWN', (error as Error).message)
      if (tts.key === 'TTS_QUOTA_EXCEEDED') {
        await withTenant(this.#db, tenantId, async (tx) => {
          await tx
            .update(ttsJobItems)
            .set({ status: 'queued', errorKey: tts.key })
            .where(eq(ttsJobItems.id, itemId))
          await tx.update(ttsJobs).set({ status: 'paused_quota' }).where(eq(ttsJobs.id, job.id))
        })
        return 'paused'
      }
      if (tts.retryable && attempt < TTS_MAX_ATTEMPTS) {
        await withTenant(this.#db, tenantId, (tx) =>
          tx
            .update(ttsJobItems)
            .set({ status: 'queued', errorKey: tts.key })
            .where(eq(ttsJobItems.id, itemId)),
        )
        throw tts
      }
      await this.#finishItem(tenantId, itemId, job.id, 'failed', { errorKey: tts.key })
      return 'failed'
    }
    const { processed } = synthesized
    const produced = [
      { format: 'opus', assetId: synthesized.opus.id },
      { format: 'mp3', assetId: synthesized.mp3.id },
    ].filter((f) => target.formats.includes(f.format))
    const ids = await this.#setAudio(
      tenantId,
      job,
      text.id,
      text.lang,
      target,
      produced.map((f) => ({
        ...f,
        durationMs: processed.durationMs,
        loudnessLufs: processed.loudnessLufs,
        truePeakDb: processed.truePeakDb,
        peaks: processed.peaks,
      })),
      synthesized.kind,
    )
    await this.#finishItem(tenantId, itemId, job.id, 'done', {
      audioAssetId: ids[0] ?? null,
      billed: synthesized.billed,
    })
    return 'done'
  }

  async #setAudio(
    tenantId: string,
    job: typeof ttsJobs.$inferSelect,
    textId: string,
    lang: string,
    target: Awaited<ReturnType<VoiceService['targets']>>[number],
    files: {
      format: string
      assetId: string | null
      durationMs: number | null
      loudnessLufs: number | null
      truePeakDb: number | null
      peaks: number[] | null
    }[],
    provider: string | null,
  ) {
    return withTenant(this.#db, tenantId, async (tx) => {
      const ids: string[] = []
      for (const f of files) {
        if (!target.formats.includes(f.format)) continue
        await tx
          .update(audioAssets)
          .set({ isCurrent: false })
          .where(
            and(
              eq(audioAssets.poiTextId, textId),
              eq(audioAssets.format, f.format),
              eq(audioAssets.isCurrent, true),
            ),
          )
        const [row] = await tx
          .insert(audioAssets)
          .values({
            tenantId,
            projectId: job.projectId,
            poiTextId: textId,
            lang,
            origin: 'tts',
            provider: provider ?? 'azure-speech',
            voice: target.voice.voice,
            voiceLocale: target.voice.voiceLocale,
            rate: target.voice.rate,
            pitch: target.voice.pitch,
            lexiconHash: target.lexiconHash,
            ssmlHash: target.ssmlHash,
            synthHash: target.synth,
            format: f.format,
            assetId: f.assetId,
            durationMs: f.durationMs,
            loudnessLufs: f.loudnessLufs,
            truePeakDb: f.truePeakDb,
            peaks: f.peaks,
            status: 'ready',
            isCurrent: true,
            jobId: job.id,
          })
          .onConflictDoUpdate({
            target: [
              audioAssets.tenantId,
              audioAssets.poiTextId,
              audioAssets.synthHash,
              audioAssets.format,
            ],
            set: {
              isCurrent: true,
              status: 'ready',
              assetId: f.assetId,
              deletedAt: null,
              jobId: job.id,
            },
          })
          .returning({ id: audioAssets.id })
        if (row) ids.push(row.id)
      }
      return ids
    })
  }

  async #usage(tenantId: string, config: typeof speechProviderConfigs.$inferSelect, chars: number) {
    await withTenant(this.#db, tenantId, async (tx) => {
      const [row] = await tx
        .insert(ttsUsage)
        .values({ tenantId, period: period(), provider: config.kind, chars, requests: 1 })
        .onConflictDoUpdate({
          target: [ttsUsage.tenantId, ttsUsage.period, ttsUsage.provider],
          set: {
            chars: sql`${ttsUsage.chars} + ${chars}`,
            requests: sql`${ttsUsage.requests} + 1`,
          },
        })
        .returning()
      if (!row || row.alertedAt || !config.monthlyFreeChars) return
      const ratio = row.chars / config.monthlyFreeChars
      if (ratio < config.alertRatio) return
      await tx.update(ttsUsage).set({ alertedAt: new Date() }).where(eq(ttsUsage.id, row.id))
      await appendToOutbox(tx, [
        buildEvent('content.voice.quota_warning', {
          tenantId,
          payload: {
            provider: config.kind,
            period: row.period,
            chars: row.chars,
            freeChars: config.monthlyFreeChars,
            ratio: Math.round(ratio * 1000) / 1000,
          },
        }),
      ])
    })
  }

  // ───────────────────────── 读取 ─────────────────────────

  async job(actor: ContentActor, id: string): Promise<TtsJob> {
    const [row] = await withTenant(this.#db, actor.tenantId, (tx) =>
      tx.select().from(ttsJobs).where(eq(ttsJobs.id, id)),
    )
    if (!row) throw contractError('AUDIO_NOT_FOUND')
    await this.#content.project(actor, row.projectId)
    const failures = await withTenant(this.#db, actor.tenantId, (tx) =>
      tx
        .select()
        .from(ttsJobItems)
        .where(and(eq(ttsJobItems.jobId, id), eq(ttsJobItems.status, 'failed')))
        .limit(200),
    )
    const counts = await withTenant(this.#db, actor.tenantId, (tx) =>
      tx
        .select({
          lang: poiTexts.lang,
          status: ttsJobItems.status,
          n: sql<number>`count(*)::int`,
        })
        .from(ttsJobItems)
        .innerJoin(poiTexts, eq(poiTexts.id, ttsJobItems.poiTextId))
        .where(eq(ttsJobItems.jobId, id))
        .groupBy(poiTexts.lang, ttsJobItems.status),
    )
    const project = await this.#content.project(actor, row.projectId)
    const order = (
      await this.#content.languagesOf(actor.tenantId, row.projectId, project.languages)
    ).map((l) => l.lang)
    const byLang = new Map<
      string,
      { lang: string; total: number; done: number; skipped: number; failed: number }
    >()
    for (const c of counts) {
      const b = byLang.get(c.lang) ?? { lang: c.lang, total: 0, done: 0, skipped: 0, failed: 0 }
      b.total += c.n
      if (c.status === 'done' || c.status === 'skipped' || c.status === 'failed') b[c.status] += c.n
      byLang.set(c.lang, b)
    }
    const rank = (l: string) => (order.indexOf(l) === -1 ? 999 : order.indexOf(l))
    const scopePois = (row.scope as { poiIds?: string[] } | null)?.poiIds
    return {
      id: row.id,
      projectId: row.projectId,
      provider: row.provider,
      status: row.status as TtsJob['status'],
      total: row.total,
      done: row.done,
      skipped: row.skipped,
      failed: row.failed,
      charsEstimated: row.charsEstimated,
      charsBilled: row.charsBilled,
      createdAt: row.createdAt.toISOString(),
      finishedAt: row.finishedAt?.toISOString() ?? null,
      failures: failures.map((f) => ({
        poiTextId: f.poiTextId,
        format: f.format as 'opus',
        errorKey: f.errorKey,
      })),
      byLang: [...byLang.values()].sort((a, b) => rank(a.lang) - rank(b.lang)),
      poiIds: scopePois?.length ? scopePois : null,
    }
  }

  /** 最近的生成批次（新的在前，最多 10 个）；给 poiId 只看包含它的 */
  async jobs(actor: ContentActor, projectId: string, poiId?: string) {
    await this.#content.project(actor, projectId)
    const rows = await withTenant(this.#db, actor.tenantId, (tx) =>
      tx
        .select({ id: ttsJobs.id })
        .from(ttsJobs)
        .where(
          and(
            eq(ttsJobs.projectId, projectId),
            poiId
              ? sql`exists (select 1 from ${ttsJobItems} i join ${poiTexts} t on t.id = i.poi_text_id where i.job_id = ${ttsJobs.id} and t.poi_id = ${poiId})`
              : undefined,
          ),
        )
        .orderBy(desc(ttsJobs.createdAt))
        .limit(10),
    )
    return Promise.all(rows.map((r) => this.job(actor, r.id)))
  }

  #toAudio(a: AudioAssetRow): AudioAsset {
    return {
      id: a.id,
      poiTextId: a.poiTextId,
      lang: a.lang,
      format: a.format as AudioAsset['format'],
      origin: a.origin as AudioAsset['origin'],
      provider: a.provider,
      voice: a.voice,
      rate: a.rate,
      status: a.status as AudioAsset['status'],
      isCurrent: a.isCurrent,
      locked: a.locked,
      assetId: a.assetId,
      durationMs: a.durationMs,
      loudnessLufs: a.loudnessLufs,
      peaks: a.peaks,
      errorKey: a.errorKey,
      createdAt: a.createdAt.toISOString(),
    }
  }

  async audios(actor: ContentActor, poiTextId: string) {
    const [text] = await withTenant(this.#db, actor.tenantId, (tx) =>
      tx.select().from(poiTexts).where(eq(poiTexts.id, poiTextId)),
    )
    if (!text) throw contractError('POI_TEXT_NOT_FOUND')
    await this.#content.project(actor, text.projectId)
    const rows = await withTenant(this.#db, actor.tenantId, (tx) =>
      tx
        .select()
        .from(audioAssets)
        .where(and(eq(audioAssets.poiTextId, poiTextId), isNull(audioAssets.deletedAt)))
        .orderBy(desc(audioAssets.createdAt)),
    )
    return rows.map((r) => this.#toAudio(r))
  }

  async #audio(actor: ContentActor, id: string) {
    const [row] = await withTenant(this.#db, actor.tenantId, (tx) =>
      tx
        .select()
        .from(audioAssets)
        .where(and(eq(audioAssets.id, id), isNull(audioAssets.deletedAt))),
    )
    if (!row) throw contractError('AUDIO_NOT_FOUND')
    await this.#content.project(actor, row.projectId)
    return row
  }

  async setCurrent(actor: ContentActor, id: string) {
    const row = await this.#audio(actor, id)
    const [updated] = await withTenant(this.#db, actor.tenantId, async (tx) => {
      await tx
        .update(audioAssets)
        .set({ isCurrent: false })
        .where(
          and(
            eq(audioAssets.poiTextId, row.poiTextId),
            eq(audioAssets.format, row.format),
            eq(audioAssets.isCurrent, true),
          ),
        )
      return tx
        .update(audioAssets)
        .set({ isCurrent: true })
        .where(eq(audioAssets.id, id))
        .returning()
    })
    return this.#toAudio(updated as AudioAssetRow)
  }

  async lock(actor: ContentActor, id: string, locked: boolean) {
    const row = await this.#audio(actor, id)
    // 同一条内容的各格式一起锁
    await withTenant(this.#db, actor.tenantId, (tx) =>
      tx
        .update(audioAssets)
        .set({ locked })
        .where(
          and(eq(audioAssets.poiTextId, row.poiTextId), eq(audioAssets.synthHash, row.synthHash)),
        ),
    )
    return this.#toAudio({ ...row, locked })
  }
}
