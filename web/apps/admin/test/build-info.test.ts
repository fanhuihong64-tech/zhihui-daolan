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
  it('仓库版本可见时：dev-<提交> 显示仓库版本，提交照取', () => {
    expect(describeBuild('dev-abc1234', '', '1.0.2')).toEqual({
      version: 'ZJ1.0.2',
      commit: 'abc1234',
    })
    expect(describeBuild('dev-abc1234', 'ABCDEF1234', '1.0.2')).toEqual({
      version: 'ZJ1.0.2',
      commit: 'abcdef1',
    })
    expect(describeBuild('dev-abc1234', '', 'v0.8.0')).toEqual({
      version: '0.8.0',
      commit: 'abc1234',
    })
  })
  it('没注入版本时回退仓库版本并标 -dev；仓库版本也没有才显示 dev', () => {
    expect(describeBuild(undefined, undefined, '1.0.2')).toEqual({
      version: 'ZJ1.0.2-dev',
      commit: null,
    })
    expect(describeBuild('0.0.0-dev', 'unknown', '1.0.2')).toEqual({
      version: 'ZJ1.0.2-dev',
      commit: null,
    })
    expect(describeBuild('dev', undefined, '1.0.2').version).toBe('ZJ1.0.2-dev')
    expect(describeBuild(undefined, undefined).version).toBe('dev')
  })
  it('显式正式版本优先于仓库版本', () => {
    expect(describeBuild('v1.0.2', undefined, '1.0.0')).toEqual({
      version: 'ZJ1.0.2',
      commit: null,
    })
    expect(describeBuild('1.0.2', 'ABCDEF1234', '1.0.0')).toEqual({
      version: 'ZJ1.0.2',
      commit: 'abcdef1',
    })
    expect(buildLabel(describeBuild('dev-abc1234', '', '1.0.2'))).toBe('后台 ZJ1.0.2 · abc1234')
  })
  it('未注入版本的回退值（版本号-dev）显示为 ZJ 格式带 -dev', () => {
    expect(describeBuild('1.0.0-dev', '8925401abc')).toEqual({
      version: 'ZJ1.0-dev',
      commit: '8925401',
    })
    expect(describeBuild('1.0.0', '8925401abc').version).toBe('ZJ1.0')
  })
  it('非十六进制的提交不显示', () => {
    expect(describeBuild('0.8.1', 'main')).toEqual({ version: '0.8.1', commit: null })
  })
  it('显示行', () => {
    expect(buildLabel({ version: '0.8.0', commit: '2d3974c' })).toBe('后台 0.8.0 · 2d3974c')
    expect(buildLabel({ version: 'dev', commit: null })).toBe('后台 dev')
  })
  it('ZJ 系列（B2-2）：1.0.0 起显示 ZJ 号，老版本照原样', () => {
    expect(describeBuild('1.0.0', '2d3974c1e0aa')).toEqual({ version: 'ZJ1.0', commit: '2d3974c' })
    expect(describeBuild('v1.2.0', undefined)).toEqual({ version: 'ZJ1.2', commit: null })
    expect(describeBuild('1.0.1', undefined)).toEqual({ version: 'ZJ1.0.1', commit: null })
    expect(describeBuild('0.8.0', undefined)).toEqual({ version: '0.8.0', commit: null })
    expect(buildLabel(describeBuild('1.0.0', '2d3974c1e0aa'))).toBe('后台 ZJ1.0 · 2d3974c')
  })
})
