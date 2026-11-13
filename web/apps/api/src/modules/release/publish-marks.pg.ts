/**
 * 模块水位的读取与发布记录（B4-3 第一步，迁移 0042）。
 *
 * 水位来源（与 packages/contract/src/release/publish.ts 的模块划分一致）：
 * - 内容与点位：pois、poi_texts、poi_types、poi_media、project_poi_icons
 * - 空间与路网：spaces、basemap_versions、routes、route_networks、route_recompute_runs（B3-3 自动重算）
 * - 终端外观 / 待机与屏保：terminal_customizations 的草稿（按存字段的「有效时间 + 有效行数」读取），
 *   按字段前缀 attract./standby. 拆成两个模块
 * - 品牌：project_brands；公告：notices；常用语：phrases、phrase_categories、phrase_texts
 *
 * 每张表都取 max(greatest(updated_at, deleted_at)) 与有效行数；表没有 deleted_at 时只取 updated_at。
 * 设置类（音量、亮度、开关机、设备位置/朝向）不属任何模块，因此不会让水位变化。
 */

import {
  PUBLISH_MODULES,
  type PublishModuleMarks,
  publishModuleMarksSchema,
} from '@zhijing/contract'
import { sql, type Transaction } from '@zhijing/db'
import { emptyMarks } from './publish-marks.js'

/**
 * 当前水位（按项目分组）。口径只在迁移 0042 的 app_project_module_marks() 里写一次：
 * 发布清单、release.create 写水位、平台总览的 pendingPublish 都用它。
 */
export async function readModuleMarks(
  tx: Transaction,
  projectIds: readonly string[],
): Promise<Map<string, PublishModuleMarks>> {
  const ids = [...new Set(projectIds)]
  const out = new Map<string, PublishModuleMarks>()
  if (ids.length === 0) return out
  for (const id of ids) {
    const row = (await tx.execute(sql`select app_project_module_marks(${id}::uuid) as marks`))
      .rows[0] as { marks: unknown } | undefined
    const parsed = publishModuleMarksSchema.safeParse(row?.marks)
    out.set(id, parsed.success ? parsed.data : emptyMarks())
  }
  return out
}

export interface PublishBaseline {
  id: string
  seq: number
  title: string
  marks: PublishModuleMarks
  createdAt: Date
  finishedAt: Date | null
}

/**
 * 每个项目最近一次「已完成」的发布（水位基线）。没有 = 从没发布过，七个模块全部待发布。
 * module_marks 解析失败时按没基线处理（宁可多报，不静默漏报）。
 */
export async function readLatestDonePublishes(
  tx: Transaction,
  projectIds: readonly string[],
): Promise<Map<string, PublishBaseline>> {
  const ids = [...new Set(projectIds)]
  const out = new Map<string, PublishBaseline>()
  if (ids.length === 0) return out
  const projectIdArray = sql`array[${sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `,
  )}]`
  const rows = (
    await tx.execute(sql`
      select distinct on (project_id)
             id, project_id, seq, title, module_marks, created_at, finished_at
        from publishes
       where project_id = any(${projectIdArray}) and status = 'done'
       order by project_id, seq desc
    `)
  ).rows as unknown as Array<{
    id: string
    project_id: string
    seq: number
    title: string
    module_marks: unknown
    created_at: unknown
    finished_at: unknown
  }>
  for (const row of rows) {
    const parsed = publishModuleMarksSchema.safeParse(row.module_marks)
    if (!parsed.success) continue
    out.set(row.project_id, {
      id: row.id,
      seq: Number(row.seq),
      title: row.title,
      marks: parsed.data,
      createdAt: new Date(String(row.created_at)),
      finishedAt: row.finished_at ? new Date(String(row.finished_at)) : null,
    })
  }
  return out
}

/**
 * release.create 成功路径：同事务记一条发布并写入当前模块水位（status=building）。
 * 水位在打包之前取，打包期间的新改动仍算待发布——宁可多报，不让改动被静默当成已发布。
 */
export async function recordPublishStart(
  tx: Transaction,
  input: {
    tenantId: string
    projectId: string
    releaseId: string
    createdBy: string | null
  },
): Promise<{ id: string; seq: number; marks: PublishModuleMarks }> {
  const { next } = (
    await tx.execute(sql`
      select coalesce(max(seq), 0) + 1 as next from publishes where project_id = ${input.projectId}
    `)
  ).rows[0] as { next: number }
  const marks = (await readModuleMarks(tx, [input.projectId])).get(input.projectId) as
    | PublishModuleMarks
    | undefined
  const moduleMarks = marks ?? emptyMarks()
  const [row] = (
    await tx.execute(sql`
      insert into publishes (tenant_id, project_id, seq, modules, module_marks, status, release_id, created_by)
      values (${input.tenantId}, ${input.projectId}, ${Number(next)},
              array[${sql.join(
                PUBLISH_MODULES.map((module) => sql`${module}`),
                sql`, `,
              )}]::text[],
              ${JSON.stringify(moduleMarks)}::jsonb, 'building', ${input.releaseId}, ${input.createdBy})
      returning id, seq
    `)
  ).rows
  return {
    id: String((row as { id: string }).id),
    seq: Number((row as { seq: number }).seq),
    marks: moduleMarks,
  }
}

/** 版本生成完成 / 失败：把这次发布推进到终态（水位只在 done 时才作为基线） */
export async function finishPublish(
  tx: Transaction,
  releaseId: string,
  status: 'done' | 'failed',
): Promise<void> {
  await tx.execute(sql`
    update publishes
       set status = ${status}, finished_at = now()
     where release_id = ${releaseId} and status = 'building'
  `)
}
