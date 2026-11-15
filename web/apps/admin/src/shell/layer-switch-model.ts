/** 切换器里的项目来源：access.projects 最多 200 个；搜索时再用 GET /v1/projects 的全量补齐。 */
export interface ProjectChoice {
  id: string
  name: string
}

export function projectChoices(
  primary: readonly ProjectChoice[],
  full: readonly ProjectChoice[],
  query: string,
): { searchable: boolean; items: ProjectChoice[] } {
  const seen = new Set(primary.map((p) => p.id))
  const all = [...primary, ...full.filter((p) => !seen.has(p.id))]
  const q = query.trim().toLocaleLowerCase('zh-CN')
  return {
    // 项目多时给搜索槽；8 个以内一屏能看完，不必多一个输入框
    searchable: all.length > 8,
    items: q
      ? all.filter((p) => p.name.toLocaleLowerCase('zh-CN').includes(q))
      : primary.map((p) => ({ id: p.id, name: p.name })),
  }
}
