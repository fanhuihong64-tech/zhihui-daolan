import type { ReleaseCheckIssue, ReleaseCheckReport } from '@zhijing/contract'
import { scriptSource } from '@zhijing/core'
import { sql, type Transaction } from '@zhijing/db'
import type { ObjectStorage } from '@zhijing/storage'
import { buildSsml, type LexiconItem, synthHash, voiceSettingsFor } from '../content/speech.js'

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
  // B1-2c：终端（含后台设备预览）只认内容包的第一个空间（按创建时间排序，与内容包组装同序），
  // 多空间项目发布前把这件事说清楚，免得以为 N 个空间都会上终端。
  if (spaceRows.length > 1) {
    const firstName = displayName(spaceRows[0]?.name ?? null)
    issues.push(
      issue({
        code: 'terminal_first_space_only',
        severity: 'warning',
        message: `项目有 ${spaceRows.length} 个空间，终端目前只认第一个空间「${firstName}」：其余空间的点位在终端上（包括后台的设备预览）看不到`,
        targetType: 'project',
        targetId: project.id,
      }),
    )
  }

  // B4-1：缩略图还在后台生成时发布会回退原图（包更大、终端加载慢），能等就等一下
  const pendingDerive = (
    (
      await tx.execute(sql`
      select count(*)::int as n
        from media_assets
       where project_id = ${project.id} and deleted_at is null
         and derive_status in ('pending', 'running')`)
    ).rows[0] as { n: number } | undefined
  )?.n
  if (pendingDerive && pendingDerive > 0)
    issues.push(
      issue({
        code: 'media_derive_pending',
        severity: 'warning',
        message: `有 ${pendingDerive} 张图片的缩略图还在生成，这次发布会用原图（包更大、终端加载慢）；等一两分钟再发布就好`,
        targetType: 'project',
        targetId: project.id,
      }),
    )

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
  if (included.length > 0)
    issues.push(...(await audioChecks(tx, project.id, included, defaultLang)))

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

/**
 * 讲解稿与音频（内容包 v1.1）：
 * - 默认语种缺讲解稿（讲解稿与正文都空，或文本还没审核通过）：终端上这个点位没有讲解音频可放；
 * - 音频过期：当前音频的合成哈希与「现在的讲解稿 + 音色 + 读音词典」算出来的不一致（稿子改了没重生成），终端会放旧录音。
 */
async function audioChecks(
  tx: Transaction,
  projectId: string,
  included: ReadonlyArray<{ id: string; name: Record<string, string> }>,
  defaultLang: string,
): Promise<ReleaseCheckIssue[]> {
  const out: ReleaseCheckIssue[] = []
  const ids = included.map((p) => p.id)
  const nameOf = new Map(
    included.map((p) => [p.id, textOf(p.name, defaultLang) || displayName(p.name)]),
  )
  const idList = sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `,
  )
  const texts = (
    await tx.execute(sql`
      select id, poi_id, lang, body, script
        from poi_texts
       where project_id = ${projectId} and deleted_at is null and status in ('approved', 'locked')
         and poi_id in (${idList})`)
  ).rows as Array<{ id: string; poi_id: string; lang: string; body: string; script: string }>
  const withScript = new Set(
    texts
      .filter((t) => normalizeLang(t.lang) === defaultLang && scriptSource(t).trim() !== '')
      .map((t) => t.poi_id),
  )
  const missing = included.filter((p) => !withScript.has(p.id))
  if (missing.length > 0)
    out.push(
      issue({
        code: 'poi_missing_script',
        severity: 'warning',
        message: `${missing.length} 个点位没有已审核的${langName(defaultLang)}讲解稿（项目默认语种），终端详情页不出讲解音频${
          missing.length <= 3 ? `：${missing.map((p) => `「${nameOf.get(p.id)}」`).join('')}` : ''
        }`,
        ...(missing.length === 1
          ? {
              targetType: 'poi' as const,
              targetId: missing[0]?.id ?? null,
              targetName: nameOf.get(missing[0]?.id ?? '') ?? null,
            }
          : { targetType: 'project' as const, targetId: projectId }),
      }),
    )
  if (!texts.length) return out

  const audio = (
    await tx.execute(sql`
      select a.poi_text_id, a.provider, a.synth_hash, a.format
        from audio_assets a
       where a.project_id = ${projectId} and a.deleted_at is null and a.is_current
         and a.status = 'ready'
         and a.poi_text_id in (${sql.join(
           texts.map((t) => sql`${t.id}::uuid`),
           sql`, `,
         )})`)
  ).rows as Array<{ poi_text_id: string; provider: string; synth_hash: string; format: string }>
  if (!audio.length) return out
  const langs = (
    await tx.execute(sql`
      select lang, voice, voice_locale, rate, pitch, loudness_target
        from project_languages
       where project_id = ${projectId} and deleted_at is null`)
  ).rows as Array<{
    lang: string
    voice: string | null
    voice_locale: string | null
    rate: number
    pitch: number
    loudness_target: number
  }>
  const lexicon = (
    await tx.execute(sql`
      select lang, grapheme, kind, value, alphabet
        from lexicon_entries
       where project_id = ${projectId} and deleted_at is null`)
  ).rows as unknown as Array<LexiconItem & { lang: string }>
  const langMap = new Map(langs.map((l) => [l.lang, l]))
  const textById = new Map(texts.map((t) => [t.id, t]))
  const stale = new Map<string, Set<string>>()
  for (const a of audio) {
    const t = textById.get(a.poi_text_id)
    const settings = t ? langMap.get(t.lang) : undefined
    if (!t || !settings) continue
    const voice = voiceSettingsFor({
      lang: settings.lang,
      voice: settings.voice,
      voiceLocale: settings.voice_locale,
      rate: settings.rate,
      pitch: settings.pitch,
    })
    const { ssmlHash } = buildSsml(
      scriptSource(t),
      voice,
      lexicon.filter((e) => e.lang === t.lang),
    )
    const expected = synthHash(a.provider, voice, ssmlHash, settings.loudness_target ?? -16)
    if (expected === a.synth_hash) continue
    const lang = normalizeLang(t.lang)
    const set = stale.get(lang) ?? new Set()
    set.add(t.poi_id)
    stale.set(lang, set)
  }
  for (const [lang, poiIds] of stale) {
    const list = [...poiIds]
    out.push(
      issue({
        code: 'audio_stale',
        severity: 'warning',
        message: `${list.length} 个点位的${langName(lang)}讲解稿改过但音频没重新生成，终端会放旧录音${
          list.length <= 3 ? `：${list.map((id) => `「${nameOf.get(id)}」`).join('')}` : ''
        }。在「多语言内容」里点「重新生成过期的」`,
        ...(list.length === 1
          ? {
              targetType: 'poi' as const,
              targetId: list[0] ?? null,
              targetName: nameOf.get(list[0] ?? '') ?? null,
            }
          : { targetType: 'project' as const, targetId: projectId }),
      }),
    )
  }
  return out
}
