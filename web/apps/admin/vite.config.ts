import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, readFileSync } from 'node:fs'
import { join, normalize, resolve } from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

/** 开发与预览时把 /v1 代理到本地 API（ZJ_API_URL 可改），后台与 API 同源，不用处理跨域 */
const api = {
  '/v1': { target: process.env.ZJ_API_URL || 'http://localhost:3000', changeOrigin: true },
}

/**
 * 地图字形（MapLibre glyph PBF，思源黑体子集，@zhijing/fonts/glyphs）发布到 /glyphs/：
 * 开发与预览由中间件直接读包里的文件，构建时整目录拷进产物（私有化部署不访问外网字体服务）。
 */
const GLYPHS = resolve(import.meta.dirname, '../../packages/fonts/glyphs')
function glyphs(): Plugin {
  const serve = (
    req: { url?: string },
    res: {
      setHeader: (k: string, v: string) => void
      end: (b?: Buffer) => void
      statusCode: number
    },
    next: () => void,
  ) => {
    if (!req.url?.startsWith('/glyphs/')) return next()
    const rel = normalize(decodeURIComponent(req.url.slice('/glyphs/'.length).split('?')[0] ?? ''))
    const file = join(GLYPHS, rel)
    if (!file.startsWith(GLYPHS) || !existsSync(file) || !file.endsWith('.pbf')) {
      res.statusCode = 404
      return res.end()
    }
    res.setHeader('content-type', 'application/x-protobuf')
    res.setHeader('cache-control', 'public, max-age=31536000, immutable')
    res.end(readFileSync(file))
  }
  return {
    name: 'zj-glyphs',
    configureServer: (server) => void server.middlewares.use(serve),
    configurePreviewServer: (server) => void server.middlewares.use(serve),
    writeBundle: (options) => {
      if (options.dir) cpSync(GLYPHS, join(options.dir, 'glyphs'), { recursive: true })
    },
  }
}

/**
 * 构建提交（后台左下角显示，src/shell/build-info.ts）：镜像构建传 VITE_BUILD_COMMIT（GIT_SHA）；
 * 本地或 CI 没传时读 git；源码包里没有 .git 就留空，由版本号里的 dev-<提交> 兜底。
 */
function buildCommit(): string {
  const given = process.env.VITE_BUILD_COMMIT?.trim()
  if (given && given !== 'unknown') return given
  try {
    return execFileSync('git', ['rev-parse', '--short=7', 'HEAD'], {
      cwd: import.meta.dirname,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
      .toString()
      .trim()
  } catch {
    return ''
  }
}

// /_design 与 /_preview 只在开发环境（vite dev）与 --mode design 的预览构建里存在（见 src/router.tsx 与 .env.design）
export default defineConfig({
  plugins: [react(), tailwindcss(), glyphs()],
  define: {
    'import.meta.env.VITE_BUILD_COMMIT': JSON.stringify(buildCommit()),
    // 版本号唯一来源：部署构建由镜像参数 VITE_APP_VERSION 注入；本地/设计构建没传时
    // 回退到仓库根 package.json 的 version（发版时改这一处，见 docs/版本与发布规范.md）
    'import.meta.env.VITE_APP_VERSION': JSON.stringify(
      process.env.VITE_APP_VERSION?.trim() ||
        (
          JSON.parse(readFileSync(join(import.meta.dirname, '../../package.json'), 'utf8')) as {
            version: string
          }
        ).version,
    ),
  },
  server: { port: 5173, proxy: api },
  preview: { port: 4173, host: '127.0.0.1', proxy: api },
})
