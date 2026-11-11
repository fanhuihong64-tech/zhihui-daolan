import { describe, expect, it } from 'vitest'
import {
  RENAME_REASON,
  renameSpaceInput,
  SPACE_NAME_MAX,
} from '../src/pages/space-editor/space-tree-logic.ts'

const space = { id: 'sp_1', version: 3, name: { zh: '北区', en: 'North' } }

describe('空间树就地改名', () => {
  it('去掉首尾空白，按当前版本发 space.update，英文名原样带上', () => {
    expect(renameSpaceInput(space, '  北区游客中心 ')).toEqual({
      ok: true,
      input: { id: 'sp_1', expectedVersion: 3, name: { zh: '北区游客中心', en: 'North' } },
    })
  })
  it('没有英文名时只发中文名', () => {
    const r = renameSpaceInput({ id: 'sp_2', version: 0, name: { zh: '主馆' } }, '主馆一层')
    expect(r).toEqual({
      ok: true,
      input: { id: 'sp_2', expectedVersion: 0, name: { zh: '主馆一层' } },
    })
  })
  it('空名称不发请求，并有提示文案', () => {
    expect(renameSpaceInput(space, '   ')).toEqual({ ok: false, reason: 'empty' })
    expect(RENAME_REASON.empty).toBe('空间名称不能为空')
  })
  it('超过上限不发请求', () => {
    expect(renameSpaceInput(space, '区'.repeat(SPACE_NAME_MAX))).toMatchObject({ ok: true })
    expect(renameSpaceInput(space, '区'.repeat(SPACE_NAME_MAX + 1))).toEqual({
      ok: false,
      reason: 'too_long',
    })
  })
  it('和原名相同（含只多了空白）视为没改，直接退出编辑', () => {
    expect(renameSpaceInput(space, '北区 ')).toEqual({ ok: false, reason: 'unchanged' })
  })
})
