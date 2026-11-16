import type { PoiTypeName, ProjectLanguage } from '@zhijing/contract'

/**
 * 类型名称多语种（二期 2C）的纯逻辑：哪些语种能填、缺几个、失焦时怎么组装整包 name、失败后怎么回退。
 * 组件只负责把这些算出来的东西摆出来。
 *
 * 契约 `poiTypeNameSchema`：zh 必填，其他语种键可选（en、ja、ko……）；繁体中文单独存 zh-Hant。
 * 服务端按语种合并：入参带上的语种覆盖，传 null 删这个语种，没带的保持原值。
 */
export type TypeNameLang = string

/** 内容语种 zh-Hans / zh-Hant 与名称字段对齐用主语言子标签 */
export function primaryLang(lang: string): string {
  return lang.split('-')[0] ?? lang
}

/** 内容语种 → 类型名里的键：zh-Hans 用 zh，zh-Hant 单独用 zh-Hant，其他用主语言子标签 */
export function nameKeyOf(lang: string): string {
  return lang === 'zh-Hant' ? 'zh-Hant' : primaryLang(lang)
}

type LanguageLike = Pick<ProjectLanguage, 'lang' | 'enabled'>

/** 项目启用的语种里，除中文以外还有别的（否则这块换成「添加语种」空状态） */
export function hasOtherLanguage(languages: readonly LanguageLike[]): boolean {
  return languages.some((l) => l.enabled && nameKeyOf(l.lang) !== 'zh')
}

/** 这里能编辑的类型名语种：项目启用的全部语种（中文那一列只读），按项目语种顺序去重 */
export function editableNameLangs(languages: readonly LanguageLike[]): TypeNameLang[] {
  const out: TypeNameLang[] = []
  for (const l of languages) {
    if (!l.enabled) continue
    const key = nameKeyOf(l.lang)
    if (key === 'zh') continue
    if (!out.includes(key)) out.push(key)
  }
  return out
}

/**
 * 布局按块的实际宽度换，不按语种个数：每个语种格至少 200px 才排成 t2s 的「一类型一行 + 列头」表格式，
 * 放不下才换成一类型一张卡（语种在卡内竖排）。
 * 用 ResizeObserver 而不是 CSS container query：宽度阈值随可编辑语种数变化（3 个语种约 812px、6 个约 1436px），
 * container query 写不出这种随数量变化的阈值；而且布局还要改卡片结构（列头收起、语种标签挪到格左），
 * ResizeObserver + 这个纯函数能在 jsdom 单测里直接验证 1440 / 684 / 358 三档，不依赖浏览器排版引擎。
 */
export type TypeNamesLayout = 'row' | 'cards'

/** 行式布局里每个语种格的最小宽度（再窄就把日文/韩文挤成截断） */
export const TYPE_NAME_CELL_MIN_WIDTH = 200
/** 行式布局的类型名列宽、格间距、类型名与语种格之间的间距，以及一点安全余量 */
const ROW_ID_WIDTH = 160
const ROW_CELL_GAP = 8
const ROW_ID_GAP = 12
const ROW_SLACK = 24

/** 块宽 [width] 放得下 [langCount] 个语种格时用行式，否则用卡片 */
export function layoutForWidth(width: number, langCount: number): TypeNamesLayout {
  if (langCount <= 0 || width <= 0) return 'row'
  const needed =
    ROW_ID_WIDTH +
    langCount * TYPE_NAME_CELL_MIN_WIDTH +
    Math.max(0, langCount - 1) * ROW_CELL_GAP +
    ROW_ID_GAP +
    ROW_SLACK
  return width >= needed ? 'row' : 'cards'
}

/** 空格（或只有空白）算缺译；全部填满时卡头的数字消失 */
export function missingNameCount(
  types: readonly { name: PoiTypeName }[],
  langs: readonly TypeNameLang[],
): number {
  let n = 0
  for (const t of types) {
    for (const lang of langs) {
      const value = t.name[lang]
      if (typeof value !== 'string' || !value.trim()) n += 1
    }
  }
  return n
}

/**
 * 保存时组装要发的 name：带上已有的全部语种（与老客户端的全量请求一致），这一格覆盖；
 * 清空就传 null 让服务端删掉这个语种。服务端按语种合并，别的语种不会因为这里没带而被抹掉。
 */
export function nameWith(base: PoiTypeName, lang: string, value: string): PoiTypeName {
  const next: Record<string, string | null | undefined> = { ...base }
  const text = value.trim()
  next[lang] = text ? text : null
  return next as PoiTypeName
}

/** 失焦时值没变就不发请求（清空也算变化，需要真正删掉） */
export function shouldSaveName(current: string | undefined, draft: string): boolean {
  return draft.trim() !== (current ?? '').trim()
}

export type NameCellStatus = 'idle' | 'saving' | 'saved' | 'error'

export interface NameCellState {
  value: string
  status: NameCellStatus
}

/** 保存成功：显示服务端接受的值 + 小勾 */
export function afterSaveSuccess(value: string): NameCellState {
  return { value: value.trim(), status: 'saved' }
}

/** 保存失败：格子退回上一次存下来的名字，边框与叹号说出失败，不弹提示框 */
export function afterSaveFailure(saved: string | undefined): NameCellState {
  return { value: saved?.trim() ?? '', status: 'error' }
}
