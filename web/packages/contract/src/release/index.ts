/**
 * 发布与下发（M3 I1，docs/M3-实施计划.md §2 I1–I2）：
 * - 发布版本（release）= 一个项目某一刻内容的不可变快照（内容包 v1），带内容哈希与平台签名；
 *   每个版本有一个完整包，以及相对「仍在用的旧版本」的差分包。
 * - 下发（rollout）= 把某个版本推到一组设备：全部 / 设备组 / 单台；立即 / 定时 / 分批（按成功率自动暂停）。
 * - 回滚 = 以旧版本为目标的一次新下发（kind = rollback），历史不改写。
 */

import { z } from 'zod'
import { base } from '../api/base.js'
import { API_PREFIX, idSchema, timestampSchema } from '../conventions/index.js'
import { errorsFor } from '../errors/index.js'
import { packageSwitchWhenSchema } from '../package/index.js'

// ── 实体 ───────────────────────────────────────────────

export const releaseStatusSchema = z.enum(['building', 'ready', 'failed']).meta({
  id: 'ReleaseStatus',
  title: '版本状态',
  description: 'building 生成中；ready 可下发；failed 生成失败',
})

export const releaseCheckCodeSchema = z
  .enum([
    'no_space',
    'basemap_not_tiled',
    'basemap_file_missing',
    'no_pois',
    'poi_unplaced',
    'poi_missing_default_text',
    'poi_missing_language',
    'poi_missing_script',
    'audio_stale',
  ])
  .meta({ id: 'ReleaseCheckCode', title: '发布前检查项' })

export const releaseCheckIssueSchema = z
  .object({
    code: releaseCheckCodeSchema,
    severity: z
      .enum(['blocker', 'warning'])
      .meta({ description: 'blocker 不改好不能发布；warning 可以带着发布' }),
    message: z.string().meta({ description: '给人看的一句话，说清楚哪里有问题、怎么改' }),
    targetType: z.enum(['project', 'space', 'poi']).nullable(),
    targetId: idSchema.nullable(),
    targetName: z.string().nullable(),
  })
  .meta({ id: 'ReleaseCheckIssue', title: '发布前检查问题' })

export const releaseCheckReportSchema = z
  .object({
    projectId: idSchema,
    checkedAt: timestampSchema,
    blocking: z.boolean(),
    issues: z.array(releaseCheckIssueSchema),
    summary: z.object({
      spaces: z.int(),
      pois: z.int().meta({ description: '会进包的点位数（已落位、已上线）' }),
      languages: z.array(z.string()),
    }),
  })
  .meta({ id: 'ReleaseCheckReport', title: '发布前检查结果' })

export const releaseChangeItemSchema = z
  .object({ id: z.string(), name: z.string() })
  .meta({ id: 'ReleaseChangeItem', title: '变更条目' })

export const releaseTextChangesSchema = z
  .object({
    entries: z.int().meta({ description: '本版共有多少条「点位 × 语种」文本' }),
    added: z.int(),
    changed: z.int(),
    removed: z.int(),
    /** 文本条目的 UTF-8 字节数（标题、简介、正文、讲解稿） */
    bytes: z.int(),
    bytesBefore: z.int().nullable(),
  })
  .meta({ id: 'ReleaseTextChanges', title: '文本变化计数与大小' })

export const releaseAudioChangesSchema = z
  .object({
    entries: z.int().meta({ description: '本版共有多少条讲解音频（点位 × 语种 × 格式）' }),
    added: z.int(),
    changed: z.int(),
    removed: z.int(),
    bytes: z.int().meta({ description: '本版全部音频文件字节数' }),
    bytesBefore: z.int().nullable(),
    /** 相对上一版要新下载的音频字节数（哈希没变的不重下） */
    bytesNew: z.int(),
  })
  .meta({ id: 'ReleaseAudioChanges', title: '音频变化计数与大小' })

export const releaseChangesSchema = z
  .object({
    previousSeq: z.int().nullable().meta({ description: '对比的上一版；首个版本为 null' }),
    poisAdded: z.array(releaseChangeItemSchema),
    poisModified: z.array(releaseChangeItemSchema),
    poisRemoved: z.array(releaseChangeItemSchema),
    filesAdded: z.int(),
    filesChanged: z.int(),
    filesRemoved: z.int(),
    bytesBefore: z.int().nullable(),
    bytesAfter: z.int(),
    texts: releaseTextChangesSchema
      .nullable()
      .meta({ description: '多语言文本（点位 × 语种）的变化；内容包 v1.1 之前的版本为 null' }),
    audio: releaseAudioChangesSchema
      .nullable()
      .meta({ description: '讲解音频（点位 × 语种 × 格式）的变化；v1.1 之前的版本为 null' }),
  })
  .meta({ id: 'ReleaseChanges', title: '相对上一版的变更摘要' })

export const releaseArtifactSchema = z
  .object({
    id: idSchema,
    kind: z.enum(['full', 'delta']),
    baseReleaseId: idSchema.nullable(),
    baseSeq: z.int().nullable(),
    size: z.int(),
    sha256: z.string(),
  })
  .meta({ id: 'ReleaseArtifact', title: '版本产物（完整包 / 差分包）' })

export const releaseSchema = z
  .object({
    id: idSchema,
    projectId: idSchema,
    seq: z.int().meta({ description: '项目内递增的版本号（v1、v2…）' }),
    status: releaseStatusSchema,
    stage: z
      .string()
      .nullable()
      .meta({ description: '生成中的阶段：collect / sign / full / delta' }),
    contentHash: z.string().nullable(),
    keyId: z.string().nullable(),
    notes: z.string(),
    error: z.string().nullable(),
    createdAt: timestampSchema,
    createdBy: idSchema.nullable(),
    createdByName: z.string().nullable(),
    builtAt: timestampSchema.nullable(),
    stats: z
      .object({
        spaces: z.int(),
        pois: z.int(),
        files: z.int(),
        bytes: z.int(),
        languages: z.array(z.string()),
      })
      .nullable(),
    changes: releaseChangesSchema.nullable(),
    warnings: z.array(releaseCheckIssueSchema),
    artifacts: z.array(releaseArtifactSchema),
    activeDevices: z.int().meta({ description: '当前正运行这个版本的设备数' }),
  })
  .meta({ id: 'Release', title: '发布版本' })

export const rolloutTargetKindSchema = z
  .enum(['all', 'group', 'device'])
  .meta({ id: 'RolloutTargetKind', title: '下发范围' })
export const rolloutStrategySchema = z.enum(['immediate', 'scheduled', 'staged']).meta({
  id: 'RolloutStrategy',
  title: '下发策略',
  description:
    'immediate 立即；scheduled 到点开始；staged 分批（每批按百分比，失败率超阈值自动暂停）',
})
export const rolloutStatusSchema = z
  .enum(['scheduled', 'running', 'paused', 'completed', 'cancelled'])
  .meta({ id: 'RolloutStatus', title: '下发状态' })
export const rolloutTargetStatusSchema = z
  .enum([
    'pending',
    'queued',
    'downloading',
    'verifying',
    'waiting_idle',
    'switching',
    'active',
    'failed',
    'cancelled',
    'superseded',
  ])
  .meta({
    id: 'RolloutTargetStatus',
    title: '设备同步状态',
    description:
      'pending 本批还没轮到；queued 指令已排队（离线设备上线补发）；downloading 下载中；verifying 校验；waiting_idle 已校验等空闲再切换；switching 切换；active 已切换；failed 失败（带原因）；cancelled 下发被取消；superseded 被更新的下发接替',
  })

export const rolloutTargetSchema = z
  .object({
    deviceId: idSchema,
    deviceName: z.string(),
    online: z.boolean(),
    batch: z.int(),
    status: rolloutTargetStatusSchema,
    progress: z.int().min(0).max(100),
    bytes: z.int(),
    total: z.int(),
    via: z.enum(['delta', 'full', 'none']).nullable(),
    errorCode: z.string().nullable(),
    errorMessage: z.string().nullable(),
    attempts: z.int(),
    updatedAt: timestampSchema,
  })
  .meta({ id: 'RolloutTarget', title: '下发目标设备' })

export const rolloutCountsSchema = z
  .object({
    total: z.int(),
    pending: z.int(),
    inFlight: z.int().meta({ description: '已排队、下载、校验、等待空闲、切换中' }),
    active: z.int(),
    failed: z.int(),
    cancelled: z.int(),
  })
  .meta({ id: 'RolloutCounts', title: '下发计数' })

export const rolloutSchema = z
  .object({
    id: idSchema,
    projectId: idSchema,
    releaseId: idSchema,
    releaseSeq: z.int(),
    kind: z.enum(['deploy', 'rollback']),
    targetKind: rolloutTargetKindSchema,
    targetGroupId: idSchema.nullable(),
    targetDeviceId: idSchema.nullable(),
    targetLabel: z.string().meta({ description: '「全部设备」「设备组 东门」「游客中心 01」' }),
    strategy: rolloutStrategySchema,
    scheduledAt: timestampSchema.nullable(),
    batchPercent: z.int().nullable(),
    failureThreshold: z.int().meta({ description: '本批失败率（%）超过它自动暂停' }),
    switchWhen: packageSwitchWhenSchema,
    maxBytesPerSecond: z.int().nullable(),
    status: rolloutStatusSchema,
    pausedReason: z.string().nullable(),
    currentBatch: z.int(),
    batches: z.int(),
    createdAt: timestampSchema,
    createdBy: idSchema.nullable(),
    createdByName: z.string().nullable(),
    completedAt: timestampSchema.nullable(),
    counts: rolloutCountsSchema,
  })
  .meta({ id: 'Rollout', title: '下发' })

export const rolloutDetailSchema = rolloutSchema
  .extend({ targets: z.array(rolloutTargetSchema) })
  .meta({ id: 'RolloutDetail', title: '下发详情（含每台设备）' })

export const deviceGroupSchema = z
  .object({
    id: idSchema,
    projectId: idSchema,
    name: z.string(),
    deviceIds: z.array(idSchema),
    createdAt: timestampSchema,
    version: z.int(),
  })
  .meta({ id: 'DeviceGroup', title: '设备组' })

export type ReleaseStatus = z.infer<typeof releaseStatusSchema>
export type ReleaseCheckIssue = z.infer<typeof releaseCheckIssueSchema>
export type ReleaseCheckReport = z.infer<typeof releaseCheckReportSchema>
export type ReleaseChanges = z.infer<typeof releaseChangesSchema>
export type Release = z.infer<typeof releaseSchema>
export type ReleaseArtifact = z.infer<typeof releaseArtifactSchema>
export type Rollout = z.infer<typeof rolloutSchema>
export type RolloutDetail = z.infer<typeof rolloutDetailSchema>
export type RolloutTarget = z.infer<typeof rolloutTargetSchema>
export type RolloutStatus = z.infer<typeof rolloutStatusSchema>
export type RolloutTargetStatus = z.infer<typeof rolloutTargetStatusSchema>
export type RolloutStrategy = z.infer<typeof rolloutStrategySchema>
export type DeviceGroup = z.infer<typeof deviceGroupSchema>

/** 进行中的目标状态（已发出、未完结） */
export const ROLLOUT_IN_FLIGHT: readonly RolloutTargetStatus[] = [
  'queued',
  'downloading',
  'verifying',
  'waiting_idle',
  'switching',
]

/** 终端回执的错误键 → 给人看的原因与下一步（内容包格式 §7） */
export const SYNC_ERROR_TEXT: Record<string, string> = {
  DOWNLOAD_FAILED: '下载失败（网络中断或超时），已重试 3 次；检查终端网络后点「重试」',
  DISK_FULL: '终端存储空间不够；清理空间或换更大的存储卡后点「重试」',
  HASH_MISMATCH: '下载的文件校验不对（传输损坏）；点「重试」重新下载',
  SIGNATURE_INVALID: '签名校验没通过，终端拒收；确认终端内置的发布公钥与平台一致',
  KEY_UNKNOWN: '终端不认识这把发布密钥；升级终端应用（内置新公钥）后重试',
  DELTA_BASE_MISMATCH: '终端当前版本与差分基线不符；重试时会改用完整包',
  FORMAT_UNSUPPORTED: '终端应用太旧，不认识这个内容包格式；先升级终端应用',
  PATH_INVALID: '包里有非法路径，终端拒收；联系平台排查生成过程',
  FILE_MISSING: '包里缺文件，终端拒收；重新生成版本后再下发',
  EXPIRED: '设备超过 7 天没上线，指令过期；设备上线后点「重试」',
  SWITCH_FAILED: '新版本加载失败，终端已自动回到上一版；查看终端日志',
}

// ── 接口 ───────────────────────────────────────────────

const releaseNotes = z.string().trim().max(500).default('')

export const release = {
  list: base
    .meta({ permission: 'release.version.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/releases`,
      summary: '版本列表（新的在前）',
      tags: ['release'],
    })
    .errors(errorsFor('PROJECT_NOT_FOUND'))
    .input(z.object({ projectId: idSchema, limit: z.int().min(1).max(100).default(30) }))
    .output(
      z.object({ items: z.array(releaseSchema) }).meta({ id: 'ReleaseList', title: '版本列表' }),
    ),

  get: base
    .meta({ permission: 'release.version.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/releases/{id}`,
      summary: '版本详情',
      tags: ['release'],
    })
    .errors(errorsFor('RELEASE_NOT_FOUND'))
    .input(z.object({ id: idSchema }))
    .output(releaseSchema),

  check: base
    .meta({ permission: 'release.version.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/release-checks`,
      summary: '发布前检查',
      description:
        '点位缺坐标、缺默认语种文本、底图未切片、文件缺失……用人话列出；blocker 会阻断发布。',
      tags: ['release'],
    })
    .errors(errorsFor('PROJECT_NOT_FOUND'))
    .input(z.object({ projectId: idSchema }))
    .output(releaseCheckReportSchema),

  create: base
    .meta({ permission: 'release.version.publish', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/releases`,
      summary: '发布：生成新版本快照',
      description:
        '先跑发布前检查（有 blocker 返回 RELEASE_CHECK_FAILED）；通过后建 building 版本，后台任务生成签名完整包与差分包，进度经实时通道推送。',
      tags: ['release'],
    })
    .errors(errorsFor('PROJECT_NOT_FOUND', 'RELEASE_CHECK_FAILED', 'RELEASE_IN_PROGRESS'))
    .input(z.object({ projectId: idSchema, notes: releaseNotes }))
    .output(releaseSchema),
}

const rolloutCreateInput = z.object({
  releaseId: idSchema,
  targetKind: rolloutTargetKindSchema.default('all'),
  targetGroupId: idSchema.nullable().optional(),
  targetDeviceId: idSchema.nullable().optional(),
  strategy: rolloutStrategySchema.default('immediate'),
  scheduledAt: timestampSchema.nullable().optional(),
  batchPercent: z.int().min(1).max(100).nullable().optional(),
  failureThreshold: z.int().min(0).max(100).default(20),
  switchWhen: packageSwitchWhenSchema.default('immediate'),
  maxBytesPerSecond: z.int().min(16_384).nullable().optional(),
})

const idInput = z.object({ id: idSchema })

export const rollout = {
  list: base
    .meta({ permission: 'release.rollout.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/rollouts`,
      summary: '下发列表（新的在前）',
      tags: ['release'],
    })
    .errors(errorsFor('PROJECT_NOT_FOUND'))
    .input(
      z.object({
        projectId: idSchema,
        releaseId: idSchema.optional(),
        limit: z.int().min(1).max(100).default(20),
      }),
    )
    .output(
      z.object({ items: z.array(rolloutSchema) }).meta({ id: 'RolloutList', title: '下发列表' }),
    ),

  get: base
    .meta({ permission: 'release.rollout.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/rollouts/{id}`,
      summary: '下发详情（每台设备进度）',
      tags: ['release'],
    })
    .errors(errorsFor('ROLLOUT_NOT_FOUND'))
    .input(idInput)
    .output(rolloutDetailSchema),

  create: base
    .meta({ permission: 'release.rollout.manage', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/rollouts`,
      summary: '下发版本到设备',
      description:
        '同一台设备上进行中的旧下发会被接替（superseded）。离线设备上线后补发，7 天内有效。',
      tags: ['release'],
    })
    .errors(
      errorsFor(
        'RELEASE_NOT_FOUND',
        'RELEASE_NOT_READY',
        'DEVICE_GROUP_NOT_FOUND',
        'DEVICE_NOT_FOUND',
        'ROLLOUT_NO_TARGETS',
      ),
    )
    .input(rolloutCreateInput)
    .output(rolloutDetailSchema),

  pause: base
    .meta({ permission: 'release.rollout.manage', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/rollouts/{id}/pause`,
      summary: '暂停下发（已发出的设备照常完成）',
      tags: ['release'],
    })
    .errors(errorsFor('ROLLOUT_NOT_FOUND', 'ROLLOUT_STATE_INVALID'))
    .input(idInput)
    .output(rolloutDetailSchema),

  resume: base
    .meta({ permission: 'release.rollout.manage', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/rollouts/{id}/resume`,
      summary: '继续下发',
      tags: ['release'],
    })
    .errors(errorsFor('ROLLOUT_NOT_FOUND', 'ROLLOUT_STATE_INVALID'))
    .input(idInput)
    .output(rolloutDetailSchema),

  cancel: base
    .meta({ permission: 'release.rollout.manage', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/rollouts/{id}/cancel`,
      summary: '取消下发（未切换的设备保持原版本）',
      tags: ['release'],
    })
    .errors(errorsFor('ROLLOUT_NOT_FOUND', 'ROLLOUT_STATE_INVALID'))
    .input(idInput)
    .output(rolloutDetailSchema),

  retry: base
    .meta({ permission: 'release.rollout.manage', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/rollouts/{id}/retry`,
      summary: '重试失败的设备',
      tags: ['release'],
    })
    .errors(errorsFor('ROLLOUT_NOT_FOUND', 'ROLLOUT_STATE_INVALID'))
    .input(z.object({ id: idSchema, deviceIds: z.array(idSchema).max(1000).optional() }))
    .output(rolloutDetailSchema),

  rollback: base
    .meta({ permission: 'release.rollout.rollback', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/rollouts/rollback`,
      summary: '一键回滚',
      description:
        '以上一版（或指定的旧版本）为目标对全部设备新建一次下发；终端本地还留着上一版时直接切回。',
      tags: ['release'],
    })
    .errors(
      errorsFor(
        'PROJECT_NOT_FOUND',
        'RELEASE_NOT_FOUND',
        'RELEASE_NOT_READY',
        'NO_PREVIOUS_RELEASE',
        'ROLLOUT_NO_TARGETS',
      ),
    )
    .input(z.object({ projectId: idSchema, toReleaseId: idSchema.optional() }))
    .output(rolloutDetailSchema),
}

const groupName = z.string().trim().min(1).max(60)

export const deviceGroup = {
  list: base
    .meta({ permission: 'release.rollout.read' })
    .route({
      method: 'GET',
      path: `${API_PREFIX}/device-groups`,
      summary: '设备组列表',
      tags: ['release'],
    })
    .errors(errorsFor('PROJECT_NOT_FOUND'))
    .input(z.object({ projectId: idSchema }))
    .output(
      z
        .object({ items: z.array(deviceGroupSchema) })
        .meta({ id: 'DeviceGroupList', title: '设备组列表' }),
    ),

  create: base
    .meta({ permission: 'release.rollout.manage', idempotent: true })
    .route({
      method: 'POST',
      path: `${API_PREFIX}/device-groups`,
      summary: '新建设备组',
      tags: ['release'],
    })
    .errors(errorsFor('PROJECT_NOT_FOUND', 'DEVICE_NOT_FOUND'))
    .input(
      z.object({ projectId: idSchema, name: groupName, deviceIds: z.array(idSchema).max(2000) }),
    )
    .output(deviceGroupSchema),

  update: base
    .meta({ permission: 'release.rollout.manage', idempotent: true })
    .route({
      method: 'PATCH',
      path: `${API_PREFIX}/device-groups/{id}`,
      summary: '修改设备组',
      tags: ['release'],
    })
    .errors(errorsFor('DEVICE_GROUP_NOT_FOUND', 'DEVICE_NOT_FOUND', 'VERSION_CONFLICT'))
    .input(
      z.object({
        id: idSchema,
        expectedVersion: z.int().nonnegative(),
        name: groupName.optional(),
        deviceIds: z.array(idSchema).max(2000).optional(),
      }),
    )
    .output(deviceGroupSchema),

  delete: base
    .meta({ permission: 'release.rollout.manage', idempotent: true })
    .route({
      method: 'DELETE',
      path: `${API_PREFIX}/device-groups/{id}`,
      summary: '删除设备组',
      tags: ['release'],
    })
    .errors(errorsFor('DEVICE_GROUP_NOT_FOUND'))
    .input(idInput)
    .output(z.object({ id: idSchema })),
}
