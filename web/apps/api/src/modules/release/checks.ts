import type { ReleaseCheckIssue, ReleaseCheckReport } from '@zhijing/contract'
import { sql, type Transaction } from '@zhijing/db'
import type { ObjectStorage } from '@zhijing/storage'

const LANG_NAMES: Record<string, string> = {
  'zh-Hans': '中文',
  zh: '中文',
  en: '英文',
  ja: '日文',
  ko: '韩文',
}
export const normalizeLang = (lang: string) => (lang === 'zh' ? 'zh-Hans' : lang)
const langName = (lang: string) => LANG_NAMES[lang] ?? lang

function textOf(value: Record<string, string> | null, lang: string) {
  if (!value) return ''
  const direct = value[lang] ?? (lang === 'zh-Hans' ? value.zh : undefined)
  return typeof direct === 'string' ? direct.trim() : ''
}

function displayName(value: Record<string, string> | null) {
  if (!value) return '未命名'
  for (const v of Object.values(value)) if (typeof v === 'string' && v.trim()) return v.trim()
  return '未命名'
}

const issue = (
  i: Omit<ReleaseCheckIssue, 'targetType' | 'targetId' | 'targetName'> &
    Partial<Pick<ReleaseCheckIssue, 'targetType' | 'targetId' | 'targetName'>>,
): ReleaseCheckIssue => ({
  targetType: null,
  targetId: null,
  targetName: null,
  ...i,
})

/**
 * 发布前检查（在调用方的租户事务里）：与内容包生成用同一套筛选条件（已上线、已落位、所在空间底图已切好）。
 * blocker：不改好包就是坏的或空的；warning：能发布，但终端会少东西或回退显示。
 */
export async function checkProject(
  tx: Transaction,
  storage: ObjectStorage,
  project: { id: string; languages: string[] },
): Promise<ReleaseCheckReport> {
  const issues: ReleaseCheckIssue[] = []
  const languages = project.languages.map(normalizeLang)
  const defaultLang = languages[0] ?? 'zh-Hans'

  const spaceRows = (
    await tx.execute(sql`
      select s.id, s.name, s.basemap_version_id, b.status as basemap_status, b.width, b.height, a.storage_key
        from spaces s
        left join basemap_versions b on b.id = s.basemap_version_id
        left join assets a on a.id = b.archive_asset_id
       where s.project_id = ${project.id} and s.deleted_at is null
       order by s.created_at`)
  ).rows as Array<{
    id: string
    name: Record<string, string>
    basemap_version_id: string | null
    basemap_status: string | null
    width: number | null
    height: number | null
    storage_key: string | null
  }>
  if (spaceRows.length === 0)
    issues.push(
      issue({
        code: 'no_space',
        severity: 'blocker',
        message: '项目里还没有空间：先在「空间」里建一个并上传底图',
        targetType: 'project',
        targetId: project.id,
      }),
    )
  const readySpaces = new Map<string, { width: number; height: number }>()
  for (const s of spaceRows) {
    const name = displayName(s.name)
    const target = { targetType: 'space' as const, targetId: s.id, targetName: name }
    if (!s.basemap_version_id) {
      issues.push(
        issue({
          code: 'basemap_not_tiled',
          severity: 'blocker',
          message: `空间「${name}」还没有底图：在空间编辑器上传底图`,
          ...target,
        }),
      )
      continue
    }
    if (s.basemap_status !== 'ready') {
      issues.push(
        issue({
          code: 'basemap_not_tiled',
          severity: 'blocker',
          message:
            s.basemap_status === 'failed'
              ? `空间「${name}」的底图切片失败了：在空间编辑器重新上传底图`
              : `空间「${name}」的底图还在切片：等几分钟切好后再发布`,
          ...target,
        }),
      )
      continue
    }
    if (!s.storage_key || !(await storage.head(s.storage_key))) {
      issues.push(
        issue({
          code: 'basemap_file_missing',
          severity: 'blocker',
          message: `空间「${name}」的底图文件在存储里找不到了：重新上传底图`,
          ...target,
        }),
      )
      continue
    }
    readySpaces.set(s.id, { width: s.width ?? 0, height: s.height ?? 0 })
  }

  const poiRows = (
    await tx.execute(sql`
      select id, space_id, name, x, y
        from pois
       where project_id = ${project.id} and deleted_at is null and status = 'active'
       order by created_at, id`)
  ).rows as Array<{
    id: string
    space_id: string
    name: Record<string, string>
    x: number
    y: number
  }>
  const included: typeof poiRows = []
  for (const p of poiRows) {
    const name = displayName(p.name)
    const target = { targetType: 'poi' as const, targetId: p.id, targetName: name }
    const bounds = readySpaces.get(p.space_id)
    if (!bounds) continue
    if (p.x < 0 || p.y < 0 || p.x > bounds.width || p.y > bounds.height) {
      issues.push(
        issue({
          code: 'poi_unplaced',
          severity: 'blocker',
          message: `点位「${name}」的坐标在底图外（${Math.round(p.x)}, ${Math.round(p.y)}，底图 ${bounds.width}×${bounds.height}），终端上看不到：在空间编辑器里拖回图内，或先隐藏它`,
          ...target,
        }),
      )
      continue
    }
    included.push(p)
    if (!textOf(p.name, defaultLang))
      issues.push(
        issue({
          code: 'poi_missing_default_text',
          severity: 'blocker',
          message: `点位「${name}」没有${langName(defaultLang)}名称（项目默认语种），终端上会是空白：补上名称`,
          ...target,
        }),
      )
  }
  for (const lang of languages.slice(1)) {
    const missing = included.filter((p) => !textOf(p.name, lang))
    if (missing.length > 0)
      issues.push(
        issue({
          code: 'poi_missing_language',
          severity: 'warning',
          message: `${missing.length} 个点位没有${langName(lang)}名称，终端切到${langName(lang)}时显示${langName(defaultLang)}`,
          targetType: 'project',
          targetId: project.id,
        }),
      )
  }
  if (readySpaces.size > 0 && included.length === 0)
    issues.push(
      issue({
        code: 'no_pois',
        severity: 'blocker',
        message: '没有可以发布的点位：至少在底图上放一个已上线的点位',
        targetType: 'project',
        targetId: project.id,
      }),
    )

  const order = { blocker: 0, warning: 1 }
  issues.sort((a, b) => order[a.severity] - order[b.severity])
  return {
    projectId: project.id,
    checkedAt: new Date().toISOString(),
    blocking: issues.some((i) => i.severity === 'blocker'),
    issues,
    summary: { spaces: readySpaces.size, pois: included.length, languages },
  }
}
