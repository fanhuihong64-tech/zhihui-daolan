/**
 * 从 src/paths.ts 的几何与 @zhijing/tokens 的颜色生成「径印」的静态资产（在 web/ 下 pnpm gen，CI 检查漂移）：
 * - packages/icons/brand/*.svg：图形标、横版组合（浅/深/纯墨）、安卓自适应图标
 * - apps/admin/public：favicon.svg、manifest.webmanifest（PNG 由 scripts/export-png.sh 另行导出）
 * - android/app/src/main/res：自适应图标前景/单色矢量、背景色、启动页图标与主题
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

/* ---------- android/app/src/main/res ---------- */
const res = (path: string, body: string) =>
  write(resolve(repo, 'android/app/src/main/res', path), body)
const argb = (hex: string) => `#FF${hex.slice(1).toUpperCase()}`
const r = (n: number) => Number(n.toFixed(4))
const group = (inner: string, tx: number, ty: number, s: number) =>
  `    <group\n        android:scaleX="${r(s)}"\n        android:scaleY="${r(s)}"\n        android:translateX="${r(tx)}"\n        android:translateY="${r(ty)}">\n${inner}    </group>\n`
const trailVector = (fill: string) =>
  `        <path\n            android:pathData="${MARK.trail.replace(/([A-Z])/g, ' $1').trim()}"\n            android:strokeColor="${fill}"\n            android:strokeWidth="${MARK.strokeWidth}"\n            android:strokeLineJoin="miter"\n            android:strokeLineCap="butt" />\n` +
  `        <path\n            android:pathData="M${MARK.dot.cx - MARK.dot.r},${MARK.dot.cy} a${MARK.dot.r},${MARK.dot.r} 0 1,0 ${MARK.dot.r * 2},0 a${MARK.dot.r},${MARK.dot.r} 0 1,0 ${-MARK.dot.r * 2},0"\n            android:fillColor="${fill}" />\n`
const vector = (inner: string) =>
  `<?xml version="1.0" encoding="utf-8"?>\n<!-- ${HEADER} -->\n<vector xmlns:android="http://schemas.android.com/apk/res/android"\n    android:width="108dp"\n    android:height="108dp"\n    android:viewportWidth="108"\n    android:viewportHeight="108">\n${inner}</vector>\n`

res(
  'drawable/ic_launcher_foreground.xml',
  vector(group(trailVector(argb(onSeal)), ADAPTIVE.tx, ADAPTIVE.ty, ADAPTIVE.scale)),
)
res(
  'drawable/ic_launcher_monochrome.xml',
  vector(group(trailVector('#FF000000'), ADAPTIVE.tx, ADAPTIVE.ty, ADAPTIVE.scale)),
)
// 启动页图标：印面 54 居中（Android 12 SplashScreen 会裁成直径 72 的圆，印面四角在圆内）
const S = 54
const off = (ADAPTIVE.size - S) / 2
const k = S / MARK.size
const sealVector = (face: string, mark: string) =>
  `        <path\n            android:pathData="M${MARK.radius},0 H${MARK.size - MARK.radius} A${MARK.radius},${MARK.radius} 0 0,1 ${MARK.size},${MARK.radius} V${MARK.size - MARK.radius} A${MARK.radius},${MARK.radius} 0 0,1 ${MARK.size - MARK.radius},${MARK.size} H${MARK.radius} A${MARK.radius},${MARK.radius} 0 0,1 0,${MARK.size - MARK.radius} V${MARK.radius} A${MARK.radius},${MARK.radius} 0 0,1 ${MARK.radius},0 Z"\n            android:fillColor="${argb(face)}" />\n` +
  trailVector(argb(mark))
// 朱砂印只给启动页；墨白页面用墨色印面白字，深色页面用反白（浅印面、黛蓝字）
res('drawable/splash_mark.xml', vector(group(sealVector(seal, onSeal), off, off, k)))
res('drawable/splash_mark_ink.xml', vector(group(sealVector(ink, onSeal), off, off, k)))
res(
  'drawable/splash_mark_inverse.xml',
  vector(group(sealVector(D.text.primary, L.brand.night), off, off, k)),
)

const xml = (body: string) => `<?xml version="1.0" encoding="utf-8"?>\n<!-- ${HEADER} -->\n${body}`
res(
  'values/brand_colors.xml',
  xml(
    `<resources>\n    <!-- 印面朱砂：图标背景 -->\n    <color name="ic_launcher_background">${argb(seal)}</color>\n    <!-- 终端深色底（黛蓝）：启动页 -->\n    <color name="zj_brand_night">${argb(L.brand.night)}</color>\n    <color name="zj_brand_night_raised">${argb(L.brand.nightRaised)}</color>\n</resources>\n`,
  ),
)
const adaptiveXml = xml(
  `<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n    <background android:drawable="@color/ic_launcher_background" />\n    <foreground android:drawable="@drawable/ic_launcher_foreground" />\n    <monochrome android:drawable="@drawable/ic_launcher_monochrome" />\n</adaptive-icon>\n`,
)
res('mipmap-anydpi-v26/ic_launcher.xml', adaptiveXml)
res('mipmap-anydpi-v26/ic_launcher_round.xml', adaptiveXml)
res(
  'values/themes_splash.xml',
  xml(
    `<resources>\n    <!-- Android 12+ SplashScreen：黛蓝底，「径印」居中；需要 androidx.core:core-splashscreen -->\n    <style name="Theme.Zhijing.Starting" parent="Theme.SplashScreen">\n        <item name="windowSplashScreenBackground">@color/zj_brand_night</item>\n        <item name="windowSplashScreenAnimatedIcon">@drawable/splash_mark</item>\n        <item name="postSplashScreenTheme">@style/Theme.Zhijing</item>\n    </style>\n</resources>\n`,
  ),
)
