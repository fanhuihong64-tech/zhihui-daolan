-- 回退 0048：函数体恢复成 0042 原样（含列名歧义）。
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
                FROM (SELECT module_marks FROM publishes
                       WHERE project_id = p.id AND status = 'done'
                       ORDER BY seq DESC LIMIT 1) b),
             true)
      FROM projects p
     WHERE p.deleted_at IS NULL;
END $$;
