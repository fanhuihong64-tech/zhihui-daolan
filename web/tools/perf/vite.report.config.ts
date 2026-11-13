/**
 * 包体分析配置（B2-3）：在 admin 自己的 vite 配置上加一个只读的收集插件，
 * 把每个 chunk 的模块构成（按包聚合）写到 tools/perf/results/bundle-modules.json。
 * 由 bundle-report.ts 以 `vite build --config` 方式调用，产物出到 dist-report（用完即删）。
 */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { defineConfig, mergeConfig, type Plugin } from 'vite'
import base from '../../apps/admin/vite.config.ts'

interface ChunkStat {
  file: string
  bytes: number
  imports: string[]
  modules: Array<{ id: string; bytes: number }>
}

const chunks: ChunkStat[] = []

const collector: Plugin = {
  name: 'zj-bundle-collect',
  generateBundle(_options, bundle) {
    for (const item of Object.values(bundle)) {
      if (item.type !== 'chunk') continue
      chunks.push({
        file: item.fileName,
        bytes: item.code.length,
        imports: item.imports,
        modules: Object.entries(item.modules).map(([id, m]) => ({ id, bytes: m.renderedLength })),
      })
    }
    const out = join(process.cwd(), '..', '..', 'tools', 'perf', 'results', 'bundle-modules.json')
    writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), chunks }, null, 2))
  },
}

export default mergeConfig(
  base as never,
  defineConfig({
    build: { outDir: 'dist-report', rollupOptions: { plugins: [collector] } },
    logLevel: 'silent',
  }),
)
