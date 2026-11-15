import { describe, expect, it } from 'vitest'
import { androidVersionCode, formatZjVersion, parseSemver } from '../src/version.js'

describe('formatZjVersion', () => {
  it('新号：修补为 0 只显示主.次', () => {
    expect(formatZjVersion('1.0.0')).toBe('ZJ1.0')
    expect(formatZjVersion('1.2.0')).toBe('ZJ1.2')
    expect(formatZjVersion('v1.2.0')).toBe('ZJ1.2')
    expect(formatZjVersion('1.0')).toBe('ZJ1.0')
  })
  it('新号：紧急修补带第三位', () => {
    expect(formatZjVersion('1.0.1')).toBe('ZJ1.0.1')
    expect(formatZjVersion('2.3.4')).toBe('ZJ2.3.4')
  })
  it('老号（0.x）照原样，绝不加 ZJ', () => {
    expect(formatZjVersion('0.8.0')).toBe('0.8.0')
    expect(formatZjVersion('0.7.2')).toBe('0.7.2')
    expect(formatZjVersion('v0.8.0')).toBe('0.8.0')
  })
  it('未发版构建（-dev 后缀）保留后缀，不冒充正式版', () => {
    expect(formatZjVersion('1.0.0-dev')).toBe('ZJ1.0-dev')
    expect(formatZjVersion('1.0.1-dev')).toBe('ZJ1.0.1-dev')
    expect(formatZjVersion('0.8.0-dev')).toBe('0.8.0-dev')
    expect(formatZjVersion('dev')).toBeNull()
  })
  it('空值与非法串返回 null', () => {
    expect(formatZjVersion('')).toBeNull()
    expect(formatZjVersion(null)).toBeNull()
    expect(formatZjVersion(undefined)).toBeNull()
    expect(formatZjVersion('dev')).toBeNull()
    expect(formatZjVersion('0.8.0 (80000452)')).toBeNull()
    expect(formatZjVersion('1.0.0.1')).toBeNull()
    expect(formatZjVersion('x.y.z')).toBeNull()
  })
})

describe('androidVersionCode', () => {
  it('ZJ1.0 首个构建 = 1000000，大于 0.8.0 时代的 800662', () => {
    expect(androidVersionCode({ major: 1, minor: 0, patch: 0 }, 0)).toBe(1_000_000)
    expect(androidVersionCode({ major: 1, minor: 0, patch: 0 }, 0)).toBeGreaterThan(800_662)
    expect(androidVersionCode({ major: 1, minor: 2, patch: 1 }, 37)).toBe(1_020_137)
  })
  it('超界返回 null，不静默进位', () => {
    expect(androidVersionCode({ major: 1, minor: 100, patch: 0 }, 0)).toBeNull()
    expect(androidVersionCode({ major: 1, minor: 0, patch: 0 }, 100)).toBeNull()
    expect(androidVersionCode({ major: 1, minor: 0, patch: 0 }, -1)).toBeNull()
  })
  it('parseSemver 与之衔接', () => {
    const v = parseSemver('1.0.0')
    expect(v).toEqual({ major: 1, minor: 0, patch: 0 })
    expect(androidVersionCode(v as never, 0)).toBe(1_000_000)
  })
})
