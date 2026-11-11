import { describe, expect, it } from 'vitest'
import { buildLabel, describeBuild } from '../src/shell/build-info.ts'

describe('describeBuild', () => {
  it('发版标签去掉 v，提交截 7 位', () => {
    expect(describeBuild('v0.8.0', '2d3974c1e0aa')).toEqual({ version: '0.8.0', commit: '2d3974c' })
  })
  it('没给版本或镜像默认值记为 dev', () => {
    expect(describeBuild(undefined, undefined)).toEqual({ version: 'dev', commit: null })
    expect(describeBuild('0.0.0-dev', 'unknown')).toEqual({ version: 'dev', commit: null })
  })
  it('部署脚本的 dev-<提交> 版本：提交从版本里取', () => {
    expect(describeBuild('dev-4868abd', '')).toEqual({ version: 'dev', commit: '4868abd' })
    expect(describeBuild('dev-4868abd', 'ABCDEF1234')).toEqual({
      version: 'dev',
      commit: 'abcdef1',
    })
  })
  it('非十六进制的提交不显示', () => {
    expect(describeBuild('0.8.1', 'main')).toEqual({ version: '0.8.1', commit: null })
  })
  it('显示行', () => {
    expect(buildLabel({ version: '0.8.0', commit: '2d3974c' })).toBe('后台 0.8.0 · 2d3974c')
    expect(buildLabel({ version: 'dev', commit: null })).toBe('后台 dev')
  })
})
