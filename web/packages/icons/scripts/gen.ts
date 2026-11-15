/**
 * 从 src/paths.ts 的几何与 @zhijing/tokens 的颜色生成「径印」的静态资产（在 web/ 下 pnpm gen，CI 检查漂移）：
 * - packages/icons/brand/*.svg：图形标、横版组合（浅/深/纯墨）
 * - apps/admin/public：favicon.svg、manifest.webmanifest（PNG 由 scripts/export-png.sh 另行导出）
 *
 * 安卓品牌资源（android/app/src/main/res 下的 ic_launcher_*、ic_splash_mark、brand_colors.xml、
 * themes_splash.xml 与 mipmap-anydpi、mipmap-anydpi-v26 下的 ic_launcher.xml）不在这里生成：换标后是手工维护的
 * 设计稿（来源 ref/logo-a2.png 母版，渐变与路径几何都与 src/paths.ts 不同）。改安卓图标请直接
 * 改那些资源文件，不要在这里补生成逻辑，也不要让 pnpm gen 覆盖它们。
 */

import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { color } from '@zhijing/tokens'
import { INLINE, LOCKUP, MARK, WORDMARK_EN, WORDMARK_ZH } from '../src/paths.ts'

const here = dirname(fileURLToPath(import.meta.url))
const pkg = resolve(here, '..')
const web = resolve(pkg, '../..')
const repo = resolve(web, '..')
const HEADER = '由 web/packages/icons/scripts/gen.ts 生成（在 web/ 下运行 pnpm gen），勿手改'

const L = color.light
const D = color.dark
const seal = L.brand.seal
const onSeal = L.brand.onSeal
const ink = L.text.primary

function write(path: string, body: string) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, body.endsWith('\n') ? body : `${body}\n`)
  console.log(`✓ ${path.slice(repo.length + 1)}`)
}

const svg = (w: number, h: number, body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="知径"><title>知径</title><!-- ${HEADER} -->${body}</svg>`

const sealBody = (fill: string, trail: string) =>
  `<rect width="${MARK.size}" height="${MARK.size}" rx="${MARK.radius}" fill="${fill}"/>` +
  `<path d="${MARK.trail}" fill="none" stroke="${trail}" stroke-width="${MARK.strokeWidth}" stroke-linejoin="miter" stroke-linecap="butt"/>` +
  `<circle cx="${MARK.dot.cx}" cy="${MARK.dot.cy}" r="${MARK.dot.r}" fill="${trail}"/>`

const trailOnly = (stroke: string) =>
  `<path d="${MARK.trail}" fill="none" stroke="${stroke}" stroke-width="${MARK.strokeWidth}" stroke-linejoin="miter"/>` +
  `<circle cx="${MARK.dot.cx}" cy="${MARK.dot.cy}" r="${MARK.dot.r}" fill="${stroke}"/>`

/** 自适应图标：108 画布，把 48 的印面坐标放大 1.5 倍映射到中央 72（小径与印章里同位），整条小径落在直径 66 的安全圆内 */
const ADAPTIVE = { size: 108, tx: 18, ty: 18, scale: 1.5 }

const lockup = (sealFill: string, zh: string, en: string) =>
  svg(
    LOCKUP.width,
    LOCKUP.height,
    `<g>${sealBody(sealFill, onSeal)}</g><path d="${WORDMARK_ZH}" fill="${zh}"/><path d="${WORDMARK_EN}" fill="${en}"/>`,
  )

/* ---------- packages/icons/brand ---------- */
const brand = (name: string, body: string) => write(resolve(pkg, 'brand', name), body)
brand('mark.svg', svg(48, 48, sealBody(seal, onSeal)))
brand('mark-mono.svg', svg(48, 48, sealBody(ink, onSeal)))
brand('lockup-light.svg', lockup(seal, L.text.primary, L.text.muted))
brand('lockup-dark.svg', lockup(seal, D.text.primary, D.text.muted))
brand('lockup-mono.svg', lockup(ink, ink, ink))
brand(
  'inline-light.svg',
  svg(
    INLINE.width,
    INLINE.height,
    `<g>${sealBody(seal, onSeal)}</g><path d="${WORDMARK_ZH}" fill="${L.text.primary}" transform="${INLINE.wordmarkTransform}"/>`,
  ),
)
const adaptive = (bg: string, fg: string) =>
  svg(
    ADAPTIVE.size,
    ADAPTIVE.size,
    `<rect width="${ADAPTIVE.size}" height="${ADAPTIVE.size}" fill="${bg}"/><g transform="translate(${ADAPTIVE.tx} ${ADAPTIVE.ty}) scale(${ADAPTIVE.scale})">${trailOnly(fg)}</g>`,
  )
brand('appicon-adaptive.svg', adaptive(seal, onSeal))

/* ---------- apps/admin/public ---------- */
const pub = (name: string, body: string) => write(resolve(web, 'apps/admin/public', name), body)
pub('favicon.svg', svg(48, 48, sealBody(seal, onSeal)))
pub(
  'manifest.webmanifest',
  `${JSON.stringify(
    {
      name: '知径 Zhijing',
      short_name: '知径',
      description: '导览系统后台',
      lang: 'zh-CN',
      start_url: '/',
      display: 'standalone',
      background_color: L.surface.page,
      theme_color: L.surface.page,
      icons: [
        { src: '/favicon.svg', type: 'image/svg+xml', sizes: 'any' },
        { src: '/icon-192.png', type: 'image/png', sizes: '192x192' },
        { src: '/icon-512.png', type: 'image/png', sizes: '512x512' },
        {
          src: '/icon-maskable-512.png',
          type: 'image/png',
          sizes: '512x512',
          purpose: 'maskable',
        },
      ],
    },
    null,
    2,
  )}\n`,
)

/*
 * 安卓品牌资源（android/app/src/main/res 下的 ic_launcher_*、ic_splash_mark、brand_colors.xml、
 * themes_splash.xml 与 mipmap-anydpi、mipmap-anydpi-v26 下的 ic_launcher.xml）不在这里生成：换标后是手工维护的设计稿，
 * 渐变与路径几何来自 ref/logo-a2.png 母版，与 src/paths.ts 的几何不同。要改就改那些资源文件。
 */
