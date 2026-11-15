import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import {
  isStaleBuildError,
  reloadForNewBuild,
  STALE_RELOAD_COOLDOWN_MS,
  STALE_RELOAD_KEY,
} from '../src/shell/stale-build.ts'

function memoryStore(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial))
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    data,
  }
}

describe('isStaleBuildError', () => {
  it.each([
    // 云端实际报来的：服务器把缺的页面包回退成 index.html
    "'text/html' is not a valid JavaScript MIME type for module script 'https://example.test/assets/roles-C8nsLvv3.js'.",
    'Failed to fetch dynamically imported module: https://example.test/assets/org-AbC123.js',
    'error loading dynamically imported module: https://example.test/assets/org-AbC123.js',
    'Importing a module script failed.',
    'Unable to preload CSS for /assets/customize-x1.css',
  ])('认出页面包载入失败：%s', (message) => {
    expect(isStaleBuildError(new Error(message))).toBe(true)
    expect(isStaleBuildError({ message })).toBe(true)
  })

  it.each([
    new Error("Cannot read properties of undefined (reading 'map')"),
    new TypeError('Failed to fetch'),
    'boom',
    null,
    undefined,
  ])('其它错误不算：%s', (error) => {
    expect(isStaleBuildError(error)).toBe(false)
  })
})

describe('reloadForNewBuild', () => {
  it('第一次出现就刷新，并记下时间', () => {
    const store = memoryStore()
    const reload = vi.fn()
    expect(reloadForNewBuild(store, 1_000_000, reload)).toBe(true)
    expect(reload).toHaveBeenCalledOnce()
    expect(store.data.get(STALE_RELOAD_KEY)).toBe('1000000')
  })

  it('冷却期内再出现不再刷新（服务器真缺文件时不会无限刷新）', () => {
    const store = memoryStore({ [STALE_RELOAD_KEY]: '1000000' })
    const reload = vi.fn()
    expect(reloadForNewBuild(store, 1_000_000 + STALE_RELOAD_COOLDOWN_MS - 1, reload)).toBe(false)
    expect(reload).not.toHaveBeenCalled()
  })

  it('冷却期过后再发版，仍能自动刷新', () => {
    const store = memoryStore({ [STALE_RELOAD_KEY]: '1000000' })
    const reload = vi.fn()
    expect(reloadForNewBuild(store, 1_000_000 + STALE_RELOAD_COOLDOWN_MS, reload)).toBe(true)
    expect(reload).toHaveBeenCalledOnce()
  })

  it('记录损坏或时钟回拨时照常刷新', () => {
    const reload = vi.fn()
    expect(reloadForNewBuild(memoryStore({ [STALE_RELOAD_KEY]: 'x' }), 5, reload)).toBe(true)
    expect(reloadForNewBuild(memoryStore({ [STALE_RELOAD_KEY]: '9999' }), 5, reload)).toBe(true)
    expect(reload).toHaveBeenCalledTimes(2)
  })

  it('没有 sessionStorage 或写不进去时不刷新，交给错误页', () => {
    const reload = vi.fn()
    expect(reloadForNewBuild(undefined, 1, reload)).toBe(false)
    const full = {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError')
      },
    }
    expect(reloadForNewBuild(full, 1, reload)).toBe(false)
    expect(reload).not.toHaveBeenCalled()
  })
})

/** 部署入口的 Caddy：缺的带哈希资源必须 404，不能回退成 index.html（云端事故的根因） */
describe('部署入口 Caddyfile', () => {
  const infra = join(import.meta.dirname, '..', '..', '..', 'infra', 'docker')
  it.each(['admin', 'h5'])('%s：/assets 只出文件、缺了 404 且不长缓存，页面地址每次确认', (app) => {
    const conf = readFileSync(join(infra, app, 'Caddyfile'), 'utf8')
    const start = conf.indexOf('handle /assets/* {')
    expect(start).toBeGreaterThan(-1)
    const assetsBlock = conf.slice(start, conf.indexOf('file_server', start))
    expect(assetsBlock).not.toContain('try_files')
    expect(assetsBlock).toMatch(
      /@found file\s+header @found Cache-Control "public, max-age=31536000, immutable"/,
    )
    expect(assetsBlock).toMatch(/@missing not file\s+header @missing Cache-Control "no-store"/)
    expect(conf).toMatch(/header Cache-Control "no-cache"\s+try_files \{path\} \/index\.html/)
  })
})
