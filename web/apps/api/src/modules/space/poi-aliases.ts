/**
 * 搜索别名的自动生成（点位编辑器「零学习」）：名称 → 全拼、首字母、去掉通用后缀的叫法。
 * 例：韶山烈士陵园 → shaoshanlieshilingyuan、sslsly、韶山烈士；再给「韶山烈士」的全拼与首字母。
 *
 * 只做规则，不接任何翻译/AI；拼音用 @zhijing/pack 的同一份表（编号生成也是它）。
 * 用户手加的别名不受影响；用户删掉的自动别名，只要名称不变就不会被加回来（update 只在改名时重算）。
 */
import { pinyinKeys } from '@zhijing/pack'

/** 通用后缀：从长到短匹配，避免「馆」先把「纪念馆」吃掉 */
const SUFFIXES = [
  '游客集散中心',
  '游客服务中心',
  '游客中心',
  '服务中心',
  '纪念馆',
  '博物馆',
  '展览馆',
  '美术馆',
  '图书馆',
  '文化馆',
  '体育馆',
  '售票处',
  '停车场',
  '观景台',
  '陵园',
  '景区',
  '公园',
  '广场',
  '车站',
  '码头',
  '厕所',
  '洗手间',
  '卫生间',
  '展馆',
  '馆',
  '中心',
] as const

/** 去掉通用后缀（至少留两个字，留不够就不截） */
export function stripGenericSuffix(name: string): string {
  const zh = name.trim()
  for (const suffix of SUFFIXES) {
    if (!zh.endsWith(suffix)) continue
    const head = zh.slice(0, -suffix.length).trim()
    if (head.length >= 2) return head
  }
  return zh
}

/**
 * 名称自动带的搜索别名：全拼、首字母、去后缀的叫法（连同它的全拼与首字母）。
 * 去重、去空白、保持顺序；没有汉字时只返回名称本身不是「别名」的东西（不生成）。
 */
export function autoPoiAliases(name: string): string[] {
  const zh = name.trim()
  if (!zh) return []
  const out: string[] = []
  const add = (values: (string | undefined)[]) => {
    for (const value of values) {
      const v = value?.trim()
      if (v) out.push(v)
    }
  }
  const keys = pinyinKeys(zh)
  if (keys) add([keys.full, keys.initials])
  const stripped = stripGenericSuffix(zh)
  if (stripped !== zh) {
    add([stripped])
    const sk = pinyinKeys(stripped)
    if (sk) add([sk.full, sk.initials])
  }
  return [...new Set(out)]
}

/**
 * 改名后的别名列表：
 * - 先去掉「旧名称自动生成的那几个」（用户手加的不在旧生成集合里，保住）；
 * - 再加新名称自动生成的（已存在的跳过）。
 * 名称没变时调用方不要走这里——那样用户删掉的自动别名会被加回来。
 */
export function aliasesAfterRename(
  current: readonly string[],
  oldName: string,
  newName: string,
): string[] {
  const stale = new Set(autoPoiAliases(oldName).map((a) => a.toLowerCase()))
  const kept = current.filter((a) => !stale.has(a.toLowerCase()))
  for (const alias of autoPoiAliases(newName)) {
    if (!kept.some((a) => a.toLowerCase() === alias.toLowerCase())) kept.push(alias)
  }
  return kept
}

/** 新建点位时的别名：用户填的 + 名称自动生成的 */
export function aliasesForNewPoi(userAliases: readonly string[], name: string): string[] {
  const out = [...userAliases]
  for (const alias of autoPoiAliases(name)) {
    if (!out.some((a) => a.toLowerCase() === alias.toLowerCase())) out.push(alias)
  }
  return out
}
