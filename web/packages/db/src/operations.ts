import type pg from 'pg'

/**
 * 清理：空间编辑操作记录（二期 2C）。只保留每空间最近 keepPerSpace 条，
 * 超过 retentionDays 的也删掉（两者取先到者）。由维护任务（zhijing_relay）执行。
 */
export async function purgeSpaceEditOperations(
  pool: pg.Pool,
  options: { retentionDays?: number; keepPerSpace?: number } = {},
): Promise<number> {
  const days = options.retentionDays ?? 30
  const keep = options.keepPerSpace ?? 100
  const { rowCount } = await pool.query(
    `with ranked as (
       select id, row_number() over (partition by space_id order by created_at desc) as rn
         from space_edit_operations
     )
     delete from space_edit_operations o
      using ranked r
      where o.id = r.id
        and (r.rn > $2 or o.created_at < now() - make_interval(days => $1))`,
    [days, keep],
  )
  return rowCount ?? 0
}
