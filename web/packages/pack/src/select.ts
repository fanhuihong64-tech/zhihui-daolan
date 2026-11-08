/**
 * 内容包 v1.1 的选取规则（docs/内容包格式.md §5.1）：语种回退链、讲解音频选择、设备层选用。
 * 终端（android core/content/GuideContent.kt、PackageStore.kt）逐条照抄，两边用测试向量 package-v1.json 的 v11 段对拍。
 */

import type {
  PackageDevice,
  PackageDeviceLayer,
  PackageLanguage,
  PackageMediaRef,
  PackagePhrase,
  PackagePoi,
  PackageText,
} from '@zhijing/contract'

export interface ChainSource {
  defaultLanguage: string
  fallbackLanguages: readonly string[]
  languageSettings?: readonly PackageLanguage[] | undefined
}

/**
 * 回退链：请求语种 → 它自己的回退语种（逐级，防环）→ 清单 fallbackLanguages → 默认语种。去重保序。
 * 链上都没有时调用方再取「任意有的」，并标注实际语种。
 */
export function languageChain(source: ChainSource, lang: string): string[] {
  const chain: string[] = []
  const push = (l: string | null | undefined) => {
    if (l && !chain.includes(l)) chain.push(l)
  }
  const settings = new Map((source.languageSettings ?? []).map((s) => [s.lang, s]))
  let cursor: string | null | undefined = lang
  while (cursor && !chain.includes(cursor)) {
    push(cursor)
    cursor = settings.get(cursor)?.fallbackLang
  }
  for (const l of source.fallbackLanguages) push(l)
  push(source.defaultLanguage)
  return chain
}

/** 终端首选 opus，H5 首选 mp3；同语种没有首选格式时用另一种 */
export type AudioTarget = 'terminal' | 'h5'

export interface PickedAudio {
  ref: PackageMediaRef
  /** 实际语种（回退时与请求语种不同，界面标注「本条暂无韩文」） */
  lang: string
  fallback: boolean
}

export function pickAudio(
  source: ChainSource,
  poi: Pick<PackagePoi, 'audio'>,
  lang: string,
  target: AudioTarget = 'terminal',
): PickedAudio | null {
  const order = target === 'terminal' ? ['opus', 'mp3'] : ['mp3', 'opus']
  const rank = (r: PackageMediaRef) => {
    const i = order.indexOf(r.format ?? formatOf(r.file))
    return i < 0 ? order.length : i
  }
  for (const l of languageChain(source, lang)) {
    const hit = poi.audio.filter((a) => a.lang === l).sort((a, b) => rank(a) - rank(b))[0]
    if (hit) return { ref: hit, lang: l, fallback: l !== lang }
  }
  return null
}

const formatOf = (file: string) => file.slice(file.lastIndexOf('.') + 1)

/**
 * 设备层选用：下发指令指定的设备位 → 清单里登记了本机 deviceId 的设备位 → 包根的 device.json（单设备打包）→ 无。
 * 返回要读的包内路径。
 */
export function pickDeviceLayer(
  manifest: {
    deviceLayers?: readonly PackageDeviceLayer[] | undefined
    files: ReadonlyArray<{ path: string }>
  },
  slotId: string | null | undefined,
  deviceId: string | null | undefined,
): string | null {
  const layers = manifest.deviceLayers ?? []
  const bySlot = slotId ? layers.find((l) => l.slotId === slotId) : undefined
  if (bySlot) return bySlot.file
  const byDevice = deviceId ? layers.find((l) => l.deviceIds.includes(deviceId)) : undefined
  if (byDevice) return byDevice.file
  return manifest.files.some((f) => f.path === 'device.json') ? 'device.json' : null
}

/** 终端定制：设备层带了 terminal 就整体用它，否则用清单的（不逐项合并：合并在发布时已经做完） */
export function pickTerminal<T>(
  manifest: { terminal: T },
  device: { terminal?: T | undefined } | null | undefined,
): T {
  return device?.terminal ?? manifest.terminal
}

/** 设备层文件路径 */
export const deviceLayerPath = (slotId: string) => `devices/${slotId}.json`

/** 没有设定位置的设备层仍然下发（屏幕方向、尺寸有用），终端不画朱砂标记 */
export function hasHere(d: PackageDevice | null | undefined) {
  return !!d && d.hereX != null && d.hereY != null
}

// ───────────────────────── v1.3 常用短语库 ─────────────────────────

export interface PickedText {
  text: string
  /** 实际语种（回退时与请求语种不同） */
  lang: string
  fallback: boolean
}

/**
 * 短语文字（也用于分类名称）：沿回退链取第一个有的；链上都没有再取任意有的（数组里第一条），并标回退。
 * 游客端：pickText(游客语种)；给工作人员看：pickText(默认语种)。
 */
export function pickText(
  source: ChainSource,
  texts: readonly PackageText[],
  lang: string,
): PickedText | null {
  for (const l of languageChain(source, lang)) {
    const hit = texts.find((t) => t.lang === l && t.text.trim())
    if (hit) return { text: hit.text, lang: l, fallback: l !== lang }
  }
  const any = texts.find((t) => t.text.trim())
  return any ? { text: any.text, lang: any.lang, fallback: true } : null
}

/**
 * 短语音频：跟着实际显示的那条文字的语种走（看到什么就听到什么，绝不出现「字幕是英文、读的是日文」）；
 * 该语种没有音频就不出播放（终端有本地 TTS 时现场合成，见 §4.8）。同语种里终端首选 opus、H5 首选 mp3。
 */
export function pickPhraseAudio(
  source: ChainSource,
  phrase: Pick<PackagePhrase, 'texts' | 'audio'>,
  lang: string,
  target: AudioTarget = 'terminal',
): PickedAudio | null {
  const shown = pickText(source, phrase.texts, lang)
  if (!shown) return null
  const order = target === 'terminal' ? ['opus', 'mp3'] : ['mp3', 'opus']
  const rank = (r: PackageMediaRef) => {
    const i = order.indexOf(r.format ?? formatOf(r.file))
    return i < 0 ? order.length : i
  }
  const hit = phrase.audio.filter((a) => a.lang === shown.lang).sort((a, b) => rank(a) - rank(b))[0]
  return hit ? { ref: hit, lang: shown.lang, fallback: shown.fallback } : null
}
