import { describe, expect, it } from 'vitest'
import {
  buildCursorPage,
  clampLimit,
  DEFAULT_PAGE_LIMIT,
  decodeCursor,
  encodeCursor,
  MAX_PAGE_LIMIT,
} from '../src/index.js'

describe('游标分页', () => {
  it('游标编解码可往返，支持中文', () => {
    const cursor = encodeCursor({ id: 'abc', name: '展厅一', n: 3 })
    expect(cursor).toMatch(/^[A-Za-z0-9_-]+$/)
    expect(decodeCursor(cursor)).toEqual({ ok: true, value: { id: 'abc', name: '展厅一', n: 3 } })
  })

  it('非法游标返回 INVALID_CURSOR 而不是抛异常', () => {
    expect(decodeCursor('***')).toEqual({ ok: false, error: 'INVALID_CURSOR' })
    expect(decodeCursor(encodeCursor({}).concat('%'))).toEqual({
      ok: false,
      error: 'INVALID_CURSOR',
    })
    expect(decodeCursor('WzEsMl0')).toEqual({ ok: false, error: 'INVALID_CURSOR' }) // [1,2]
  })

  it('limit 收敛到合法区间', () => {
    expect(clampLimit(undefined)).toBe(DEFAULT_PAGE_LIMIT)
    expect(clampLimit(0)).toBe(1)
    expect(clampLimit(10_000)).toBe(MAX_PAGE_LIMIT)
    expect(clampLimit(7.9)).toBe(7)
  })

  it('多取一行判断是否有下一页', () => {
    const rows = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]
    const page = buildCursorPage(rows, 2, (last) => ({ id: last.id }))
    expect(page.items).toEqual([{ id: 'a' }, { id: 'b' }])
    expect(page.nextCursor).not.toBeNull()
    expect(decodeCursor(page.nextCursor as string)).toEqual({ ok: true, value: { id: 'b' } })

    const lastPage = buildCursorPage(rows.slice(2), 2, (last) => ({ id: last.id }))
    expect(lastPage).toEqual({ items: [{ id: 'c' }], nextCursor: null })
  })
})
