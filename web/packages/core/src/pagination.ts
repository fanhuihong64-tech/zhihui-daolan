/**
 * 游标分页：请求带 `cursor` + `limit`，响应带 `items` + `nextCursor`。
 * 游标是对调用方不透明的 base64url(JSON)，通常装着最后一行的排序键（如 UUIDv7 ID）。
 * 不用 offset：大表翻到深页也只走索引范围扫描。
 */

import { decodeBase64Url, encodeBase64Url } from './base64url.js'
import { err, ok, type Result } from './result.js'

export const DEFAULT_PAGE_LIMIT = 20
export const MAX_PAGE_LIMIT = 100

export interface CursorPageRequest {
  cursor?: string | undefined
  limit?: number | undefined
}

export interface CursorPage<T> {
  items: T[]
  /** 还有下一页时为下一页游标，否则为 null。 */
  nextCursor: string | null
}

export type CursorPayload = Record<string, string | number | boolean | null>

export function encodeCursor(payload: CursorPayload): string {
  return encodeBase64Url(JSON.stringify(payload))
}

export function decodeCursor<T extends CursorPayload = CursorPayload>(
  cursor: string,
): Result<T, 'INVALID_CURSOR'> {
  try {
    const value: unknown = JSON.parse(decodeBase64Url(cursor))
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      return err('INVALID_CURSOR')
    }
    return ok(value as T)
  } catch {
    return err('INVALID_CURSOR')
  }
}

/** 把调用方给的 limit 收敛到 [1, MAX_PAGE_LIMIT]，缺省用默认值。 */
export function clampLimit(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) return DEFAULT_PAGE_LIMIT
  return Math.min(MAX_PAGE_LIMIT, Math.max(1, Math.trunc(limit)))
}

/**
 * 组装一页结果。查询时多取一行（limit + 1）：多出来的那行只用来判断"还有没有下一页"。
 * `toCursor` 从本页最后一行生成下一页游标。
 */
export function buildCursorPage<T>(
  rows: readonly T[],
  limit: number,
  toCursor: (last: T) => CursorPayload,
): CursorPage<T> {
  const hasMore = rows.length > limit
  const items = hasMore ? rows.slice(0, limit) : rows.slice()
  const last = items.at(-1)
  return {
    items,
    nextCursor: hasMore && last !== undefined ? encodeCursor(toCursor(last)) : null,
  }
}
