-- 0042（B4-3 第一步）：一条发布记录，把「生成版本 / 下发 / 回滚」串起来，并记下发布时的模块水位。
-- 水位 = 每个模块相关表 max(greatest(updated_at, deleted_at)) + 有效行数 + 终端定制草稿 dirty 标记，
-- 写进 module_marks（形状见 packages/contract/src/release/publish.ts 的 publishModuleMarksSchema）。
-- 当前水位 ≠ 最近一次已完成发布的水位 = 有待发布改动；没有已完成发布的项目首次视为全部模块待发布。
-- 现有 releases / rollouts 表语义不变，publishes 只是引用它们。
CREATE TABLE "publishes" (
  "id" uuid PRIMARY KEY DEFAULT uuidv7(),
  "tenant_id" uuid NOT NULL REFERENCES "tenants" ("id") ON DELETE RESTRICT,
  "project_id" uuid NOT NULL REFERENCES "projects" ("id") ON DELETE CASCADE,
  -- 项目内序号（内部号，界面不显示；给运维排查用）
  "seq" integer NOT NULL,
  -- 人话标题，自动生成可编辑，例如「11月12日 10:04 的发布 · 待机、1 个点位」
  "title" text NOT NULL DEFAULT '',
  -- 本次发布勾选的模块
  "modules" text[] NOT NULL DEFAULT '{}'::text[],
  -- 发布时的模块水位快照
  "module_marks" jsonb NOT NULL DEFAULT '{}'::jsonb,
  -- 人话摘要（按模块分组，形状见契约）
  "summary" jsonb,
  -- 下发范围
  "scope" jsonb,
  "scheduled_at" timestamptz,
  -- queued / building / rolling_out / done / failed / cancelled / rolled_back
  "status" text NOT NULL DEFAULT 'queued',
  "release_id" uuid REFERENCES "releases" ("id") ON DELETE SET NULL,
  "rollout_id" uuid REFERENCES "rollouts" ("id") ON DELETE SET NULL,
  "rollback_of" uuid REFERENCES "publishes" ("id") ON DELETE SET NULL,
  "created_by" uuid REFERENCES "users" ("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "finished_at" timestamptz,
  CONSTRAINT "publishes_status_check" CHECK ("status" in (
    'queued', 'building', 'rolling_out', 'done', 'failed', 'cancelled', 'rolled_back'
  )),
  CONSTRAINT "publishes_modules_check" CHECK ("modules" <@ ARRAY[
    'content', 'space', 'appearance', 'standby', 'brand', 'notice', 'phrase'
  ]::text[]),
  CONSTRAINT "publishes_seq_check" CHECK ("seq" > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "publishes_project_seq_key" ON "publishes" ("project_id", "seq");
--> statement-breakpoint
CREATE INDEX "publishes_project_status_idx" ON "publishes" ("project_id", "status", "created_at" DESC);
--> statement-breakpoint
CREATE INDEX "publishes_tenant_idx" ON "publishes" ("tenant_id", "created_at" DESC);
--> statement-breakpoint
ALTER TABLE "publishes" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "publishes" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "publishes"
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "publishes" TO zhijing_app;
--> statement-breakpoint
-- 水位要能发现「点位图片 / 视频说明、停留秒数、排序」这类改动：poi_media 原来只有 created_at，
-- 补一个 updated_at（触发器沿用 set_updated_at），不改变任何现有读写行为。
ALTER TABLE "poi_media" ADD COLUMN "updated_at" timestamptz NOT NULL DEFAULT now();
--> statement-breakpoint
UPDATE "poi_media" SET "updated_at" = "created_at";
--> statement-breakpoint
CREATE TRIGGER poi_media_set_updated_at BEFORE UPDATE ON "poi_media" FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
-- 某项目七个模块的当前水位（jsonb）。发布清单与平台总览共用这一份口径；
-- 非平台账号只能读自己租户的项目（SECURITY DEFINER 绕过 RLS，所以显式核对租户）。
CREATE FUNCTION app_project_module_marks(p_project_id uuid)
  RETURNS jsonb
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_tenant uuid;
  v_result jsonb;
BEGIN
  IF NOT app_current_tenant_is_platform() THEN
    SELECT tenant_id INTO v_tenant FROM projects WHERE id = p_project_id;
    IF v_tenant IS NULL OR v_tenant <> app_current_tenant_id() THEN
      RAISE EXCEPTION 'project out of tenant' USING ERRCODE = '42501';
    END IF;
  END IF;

  WITH src AS (
    SELECT 'content'::text AS module, max(greatest(updated_at, deleted_at)) AS at,
           count(*) FILTER (WHERE deleted_at IS NULL) AS rows
      FROM pois WHERE project_id = p_project_id
    UNION ALL
    SELECT 'content', max(greatest(updated_at, deleted_at)), count(*) FILTER (WHERE deleted_at IS NULL)
      FROM poi_texts WHERE project_id = p_project_id
    UNION ALL
    SELECT 'content', max(greatest(updated_at, deleted_at)), count(*) FILTER (WHERE deleted_at IS NULL)
      FROM poi_types WHERE project_id = p_project_id
    UNION ALL
    SELECT 'content', max(updated_at), count(*)
      FROM poi_media WHERE project_id = p_project_id
    UNION ALL
    SELECT 'content', max(greatest(updated_at, deleted_at)), count(*) FILTER (WHERE deleted_at IS NULL)
      FROM project_poi_icons WHERE project_id = p_project_id
    UNION ALL
    SELECT 'space', max(greatest(updated_at, deleted_at)), count(*) FILTER (WHERE deleted_at IS NULL)
      FROM spaces WHERE project_id = p_project_id
    UNION ALL
    SELECT 'space', max(greatest(updated_at, deleted_at)), count(*) FILTER (WHERE deleted_at IS NULL)
      FROM basemap_versions WHERE project_id = p_project_id
    UNION ALL
    SELECT 'space', max(greatest(updated_at, deleted_at)), count(*) FILTER (WHERE deleted_at IS NULL)
      FROM routes WHERE project_id = p_project_id
    UNION ALL
    SELECT 'space', max(greatest(updated_at, deleted_at)), count(*) FILTER (WHERE deleted_at IS NULL)
      FROM route_networks WHERE project_id = p_project_id
    UNION ALL
    SELECT 'space', max(created_at), 0
      FROM route_recompute_runs WHERE project_id = p_project_id
    UNION ALL
    SELECT 'brand', max(updated_at), count(*)
      FROM project_brands WHERE project_id = p_project_id
    UNION ALL
    SELECT 'notice', max(greatest(updated_at, deleted_at)), count(*) FILTER (WHERE deleted_at IS NULL)
      FROM notices WHERE project_id = p_project_id
    UNION ALL
    SELECT 'phrase', max(greatest(updated_at, deleted_at)), count(*) FILTER (WHERE deleted_at IS NULL)
      FROM phrases WHERE project_id = p_project_id
    UNION ALL
    SELECT 'phrase', max(greatest(updated_at, deleted_at)), count(*) FILTER (WHERE deleted_at IS NULL)
      FROM phrase_categories WHERE project_id = p_project_id
    UNION ALL
    SELECT 'phrase', max(greatest(updated_at, deleted_at)), count(*) FILTER (WHERE deleted_at IS NULL)
      FROM phrase_texts WHERE project_id = p_project_id
  ),
  agg AS (
    SELECT module, max(at) AS at, sum(rows)::int AS rows FROM src GROUP BY module
  ),
  -- 终端定制草稿：按字段前缀拆成「终端外观」与「待机与屏保」，dirty 口径同定制页
  dirty AS (
    SELECT
      max(updated_at) FILTER (WHERE is_appearance) AS appearance_at,
      (count(*) FILTER (WHERE is_appearance))::int AS appearance_rows,
      max(updated_at) FILTER (WHERE is_standby) AS standby_at,
      (count(*) FILTER (WHERE is_standby))::int AS standby_rows
    FROM (
      SELECT
        updated_at,
        (published IS NULL AND (draft <> '{}'::jsonb OR template_id IS NOT NULL))
          OR (published IS NOT NULL AND (
               template_id IS DISTINCT FROM published_template_id
               OR EXISTS (
                 SELECT 1 FROM jsonb_object_keys(draft || published) AS k
                  WHERE k NOT LIKE 'attract.%' AND k NOT LIKE 'standby.%'
                    AND draft -> k IS DISTINCT FROM published -> k))) AS is_appearance,
        (published IS NULL AND EXISTS (
           SELECT 1 FROM jsonb_object_keys(draft) AS k
            WHERE k LIKE 'attract.%' OR k LIKE 'standby.%'))
          OR (published IS NOT NULL AND EXISTS (
               SELECT 1 FROM jsonb_object_keys(draft || published) AS k
                WHERE (k LIKE 'attract.%' OR k LIKE 'standby.%')
                  AND draft -> k IS DISTINCT FROM published -> k)) AS is_standby
        FROM terminal_customizations
       WHERE project_id = p_project_id
    ) t
  )
  SELECT jsonb_object_agg(
    v.module,
    jsonb_build_object(
      'at', to_char(
        (CASE WHEN v.module = 'appearance' THEN d.appearance_at
              WHEN v.module = 'standby' THEN d.standby_at
              ELSE a.at END) AT TIME ZONE 'UTC',
        'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'rows', CASE WHEN v.module = 'appearance' THEN coalesce(d.appearance_rows, 0)
                   WHEN v.module = 'standby' THEN coalesce(d.standby_rows, 0)
                   ELSE coalesce(a.rows, 0) END,
      'dirty', CASE WHEN v.module = 'appearance' THEN coalesce(d.appearance_rows, 0)
                    WHEN v.module = 'standby' THEN coalesce(d.standby_rows, 0)
                    ELSE 0 END
    )
  )
  INTO v_result
  FROM (VALUES ('content'), ('space'), ('appearance'), ('standby'), ('brand'), ('notice'), ('phrase'))
       AS v(module)
  LEFT JOIN agg a ON a.module = v.module
  CROSS JOIN dirty d;

  RETURN v_result;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app_project_module_marks(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_project_module_marks(uuid) TO zhijing_app;
--> statement-breakpoint
-- 平台总览用：每个项目是否有待发布改动（当前水位 ≠ 最近一次已完成发布的水位；从没发布过 = 有）
CREATE FUNCTION app_platform_publish_pending()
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
--> statement-breakpoint
REVOKE ALL ON FUNCTION app_platform_publish_pending() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_platform_publish_pending() TO zhijing_app;
