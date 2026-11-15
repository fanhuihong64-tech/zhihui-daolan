import type { I18nText, ProjectLanguage } from '@zhijing/contract'

/**
 * 类型名称多语种（二期 2C）的纯逻辑：哪些语种能填、缺几个、失焦时怎么组装整包 name、失败后怎么回退。
 * 组件只负责把这些算出来的东西摆出来。
 *
 * 契约现状：`poi_types.name` 是 `{ zh, en? }`（i18nTextSchema），服务端整包替换、zod 丢弃其他键。
 * 所以这里只开放契约真正能存下的语种；后端放宽后往 TYPE_NAME_LANGS 里补键，界面自动多一列。
 */
export const TYPE_NAME_LANGS = ['en'] as const
export type TypeNameLang = (typeof TYPE_NAME_LANGS)[number]

/** 内容语种 zh-Hans / zh-Hant 与名称字段 zh 对齐用主语言子标签 */
export function primaryLang(lang: string): string {
  return lang.split('-')[0] ?? lang
}

type LanguageLike = Pick<ProjectLanguage, 'lang' | 'enabled'>

/** 项目启用的语种里，除中文以外还有别的（否则这块换成「添加语种」空状态） */
export function hasOtherLanguage(languages: readonly LanguageLike[]): boolean {
  return languages.some((l) => l.enabled && primaryLang(l.lang) !== 'zh')
}

/** 这里能编辑、能存下的类型名语种：项目启用 ∩ 契约接受，按项目语种顺序去重 */
export function editableNameLangs(languages: readonly LanguageLike[]): TypeNameLang[] {
  const out: TypeNameLang[] = []
  for (const l of languages) {
    if (!l.enabled) continue
    const key = primaryLang(l.lang)
    if (!(TYPE_NAME_LANGS as readonly string[]).includes(key)) continue
    if (!out.includes(key as TypeNameLang)) out.push(key as TypeNameLang)
  }
  return out
}

/** 空格（或只有空白）算缺译；全部填满时卡头的数字消失 */
export function missingNameCount(
  types: readonly { name: I18nText }[],
  langs: readonly TypeNameLang[],
): number {
  let n = 0
  for (const t of types) {
    for (const lang of langs) if (!t.name[lang]?.trim()) n += 1
  }
  return n
}

/**
 * 保存时组装整包 name：服务端整包替换，必须带上其他语种；
 * 这一格清空就把该语种键去掉（契约里可选语种不接受空串）。
 */
export function nameWith(base: I18nText, lang: string, value: string): I18nText {
  const next: Record<string, string> = { ...base }
  const text = value.trim()
  if (text) next[lang] = text
  else delete next[lang]
  return next as I18nText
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
