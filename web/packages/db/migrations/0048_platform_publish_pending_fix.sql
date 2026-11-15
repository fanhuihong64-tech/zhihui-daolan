-- 0048：修 0042 的 app_platform_publish_pending()。RETURNS TABLE 的输出列名 project_id 与 publishes.project_id 同名，
-- 子查询里裸写 project_id 在 PL/pgSQL 里报 column reference "project_id" is ambiguous，平台「项目一览 / 客户与项目」因此 500。
-- 只把列名限定为 publishes.project_id，签名、权限、行为都不变（CREATE OR REPLACE 保留原有 GRANT）。
CREATE OR REPLACE FUNCTION app_platform_publish_pending()
  RETURNS TABLE (project_id uuid, pending boolean)
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT app_current_tenant_is_platform() THEN
    RAISE EXCEPTION 'platform tenant required' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
    SELECT p.id,
           coalesce(
             (SELECT app_project_module_marks(p.id) IS DISTINCT FROM b.module_marks
                FROM (SELECT pb.module_marks FROM publishes pb
                       WHERE pb.project_id = p.id AND pb.status = 'done'
                       ORDER BY pb.seq DESC LIMIT 1) b),
             true)
      FROM projects p
     WHERE p.deleted_at IS NULL;
END $$;
