import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, normalize, resolve } from 'node:path'
import { brotliCompressSync, gzipSync } from 'node:zlib'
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
 * 构建期预压缩（B2-3）：给 .js/.css/.html/.svg 旁置 .gz 与 .br，
 * Caddy 以 file_server precompressed 直接发送（见 infra/docker/admin/Caddyfile），
 * 正式环境不再运行时现压，主脚本走 brotli 比 gzip 再小约 16%。
 */
function precompress(): Plugin {
  return {
    name: 'zj-precompress',
    apply: 'build',
    writeBundle: (options) => {
      if (!options.dir) return
      const walk = (dir: string): void => {
        for (const name of readdirSync(dir)) {
          const file = join(dir, name)
          if (statSync(file).isDirectory()) walk(file)
          else if (/\.(js|css|html|svg)$/.test(name) && statSync(file).size > 1_024) {
            const raw = readFileSync(file)
            writeFileSync(`${file}.gz`, gzipSync(raw, { level: 9 }))
            writeFileSync(`${file}.br`, brotliCompressSync(raw))
          }
        }
      }
      walk(options.dir)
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
/**
 * 登录首屏字体预载（返工三 Q2-4）：Geist 可变字体（拉丁字形，约 68KB）原本要等
 * 登录页渲染、CSS 解析出 @font-face 后才开始下载（实测晚到约 1.5s 才发起），
 * 字体到达前登录表单要么用后备字体渲染要么等它。构建时从产物里找到实际文件名
 * （带哈希、每版不同），在 index.html 的 </head> 前注入 preload，让它与入口脚本
 * 同波下载。文件名以 geist-variable-*.woff2 匹配，找不到就不注入（不阻塞构建）。
 */
function fontPreload(): Plugin {
  return {
    name: 'zj-font-preload',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler: (html, ctx) => {
        const font = Object.values(ctx.bundle ?? {}).find(
          (b) => b.type === 'asset' && /(^|\/)geist-variable-[^/]+\.woff2$/.test(b.fileName),
        )
        if (!font) return html
        const link = `<link rel="preload" as="font" type="font/woff2" crossorigin href="/${font.fileName}">`
        return html.replace('</head>', `    ${link}\n  </head>`)
      },
    },
  }
}

/**
 * 登录首屏分包预载（R2 返工四）：Vite 默认只给入口脚本的静态依赖注入
 * modulepreload；login-route 与根布局 providers 是懒分包，原先要等路由
 * 走到那一步（会话检查回来、根组件开始加载）才发起请求，白等一个往返。
 * 构建时从产物里找到这两批分包及其静态依赖（imports 展开两层：providers
 * 的直接依赖 provider-base 还带着 tokens 与几个 dist 小包，它们不回来
 * providers 同样执行不了），给 index.html 注入 modulepreload，让它们与
 * 入口脚本同波下载、会话一回来就能渲染。只跟静态 imports，不跟
 * dynamicImports——providers 动态引的 motion 分包是登录后完整版
 * Provider 才用的，登录页用轻量版，预载它会把登录 JS 撑大。这些文件
 * 登录本来就要下，只是提前，总量不变；入口脚本本体已由 script 标签
 * 加载，不重复注入。
 */
function loginChunkPreload(): Plugin {
  return {
    name: 'zj-login-chunk-preload',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler: (html, ctx) => {
        const chunks = Object.values(ctx.bundle ?? {}).filter((b) => b.type === 'chunk')
        const byFile = new Map(chunks.map((c) => [c.fileName, c]))
        const wanted = new Set<string>()
        let frontier = chunks
          .filter((c) => /(^|\/)(login-route|providers)-[^/]+\.js$/.test(c.fileName))
          .map((c) => c.fileName)
        for (let depth = 0; depth <= 2 && frontier.length > 0; depth += 1) {
          const next: string[] = []
          for (const f of frontier) {
            if (wanted.has(f)) continue
            wanted.add(f)
            next.push(...(byFile.get(f)?.imports ?? []))
          }
          frontier = next
        }
        const entry = chunks.find((c) => c.isEntry)
        if (entry) wanted.delete(entry.fileName)
        if (wanted.size === 0) return html
        const links = [...wanted]
          .sort()
          .map((f) => `<link rel="modulepreload" crossorigin href="/${f}">`)
          .join('\n    ')
        return html.replace('</head>', `    ${links}\n  </head>`)
      },
    },
  }
}

/** 仓库版本（web/package.json 的 version，版本号唯一来源） */
const repoVersion = (
  JSON.parse(readFileSync(join(import.meta.dirname, '../../package.json'), 'utf8')) as {
    version: string
  }
).version.trim()

export default defineConfig({
  plugins: [react(), tailwindcss(), glyphs(), precompress(), fontPreload(), loginChunkPreload()],
  define: {
    'import.meta.env.VITE_BUILD_COMMIT': JSON.stringify(buildCommit()),
    // 版本号唯一来源：部署构建由镜像参数 VITE_APP_VERSION 注入；本地/设计构建没传时
    // 回退到仓库根 package.json 的 version 并加 -dev 后缀（R8 返工：未发版构建显示
    // ZJ1.0-dev，不许冒充正式版；发版口径见 docs/版本与发布规范.md）
    'import.meta.env.VITE_APP_VERSION': JSON.stringify(
      process.env.VITE_APP_VERSION?.trim() || `${repoVersion}-dev`,
    ),
    // 仓库版本单独注入：部署脚本传 `dev-<提交>` 时，左下角用这个号显示 ZJ1.0.2
    // （不再只剩一个 dev），见 src/shell/build-info.ts 的 describeBuild
    'import.meta.env.VITE_REPO_VERSION': JSON.stringify(repoVersion),
  },
  server: { port: 5173, proxy: api },
  preview: { port: 4173, host: '127.0.0.1', proxy: api },
})
