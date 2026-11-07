/**
 * 契约级统一约定（M0 实施计划 §4.2）。所有实体与接口从这里取字段定义，
 * 保证 ID、时间、分页、幂等、乐观并发在全平台只有一种写法。
 */

import {
  DEFAULT_PAGE_LIMIT,
  IDEMPOTENCY_HEADER,
  IDEMPOTENCY_TTL_SECONDS,
  MAX_PAGE_LIMIT,
  UUID_V7_PATTERN,
} from '@zhijing/core'
import { z } from 'zod'

/** 接口路径统一前缀；不兼容变更时升到 /v2。 */
export const API_PREFIX = '/v1'

/** UUIDv7：有序、可排序、对索引友好。 */
export const idSchema = z
  .string()
  .regex(UUID_V7_PATTERN, '必须是 UUIDv7')
  .meta({ description: 'UUIDv7 标识', example: '019a5d3e-8f00-7c3a-9b2e-4d5f6a7b8c9d' })

/** UTC ISO 8601 时间（带 Z）。展示时按项目时区换算。 */
export const timestampSchema = z.iso
  .datetime({ offset: false })
  .meta({ description: 'UTC ISO 8601 时间', example: '2026-11-07T09:00:00.000Z' })

/** IANA 时区名，如 Asia/Shanghai。 */
export const timeZoneSchema = z
  .string()
  .min(1)
  .max(64)
  .meta({ description: 'IANA 时区', example: 'Asia/Shanghai' })

/**
 * 乐观并发：可编辑对象都带 version，每次成功修改 +1。
 * 修改请求必须带上读到的 expectedVersion，不一致时返回 VERSION_CONFLICT。
 */
export const versionSchema = z
  .int()
  .nonnegative()
  .meta({ description: '乐观并发版本号，每次修改 +1' })

export const expectedVersionSchema = versionSchema.meta({
  description: '客户端读到的版本号；与服务端不一致时返回 VERSION_CONFLICT',
})

/** 可编辑实体共有的审计字段。 */
export const auditFieldsSchema = z.object({
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
  version: versionSchema,
})

/** 幂等键：所有写接口通过 Idempotency-Key 请求头接收，24 小时内重复提交返回同一结果。 */
export const IDEMPOTENCY = {
  header: IDEMPOTENCY_HEADER,
  ttlSeconds: IDEMPOTENCY_TTL_SECONDS,
} as const

export const idempotencyKeySchema = z
  .string()
  .regex(/^[A-Za-z0-9_\-:.]{8,128}$/, '8–128 位字母、数字或 _ - : .')
  .meta({ description: '幂等键，客户端为每个新操作生成一次，重试时复用' })

/** 游标分页请求。limit 缺省 20，上限 100。 */
export const cursorPageInputSchema = z.object({
  cursor: z.string().min(1).max(512).optional().meta({ description: '上一页返回的 nextCursor' }),
  limit: z
    .int()
    .min(1)
    .max(MAX_PAGE_LIMIT)
    .default(DEFAULT_PAGE_LIMIT)
    .meta({
      description: `每页条数，1–${MAX_PAGE_LIMIT}，默认 ${DEFAULT_PAGE_LIMIT}`,
    }),
})

/** 游标分页响应：items + nextCursor（没有下一页时为 null）。 */
export function cursorPageSchema<T extends z.ZodType>(item: T) {
  return z.object({
    items: z.array(item),
    nextCursor: z.string().nullable().meta({ description: '下一页游标；没有下一页时为 null' }),
  })
}

export type CursorPageInput = z.infer<typeof cursorPageInputSchema>
