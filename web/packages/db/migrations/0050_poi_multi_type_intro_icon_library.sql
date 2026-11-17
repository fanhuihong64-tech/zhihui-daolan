-- 0050（三期「零学习」）：点位多分类、点位只留一个「介绍」、图标库有名字。
--
-- 1) 点位可以属于多个分类（用户要求：分类多选）。新建 poi_type_links 多对多表；
--    旧数据里 pois.type_id 那个分类迁成该点位的唯一分类。pois.type_id 保留 = 第一个分类
--    （终端内容包与旧接口照旧读它，向下兼容）。
-- 2) 点位文字只留「介绍」：把每个语种的简介（summary）与讲解稿（script）并进介绍（body）——
--    以最长的那个为底，其余与之不同的内容追加在后、按行去重；然后清空 summary / script，
--    由服务端与内容包按「介绍」自动摘句、朗读（既有规则：summary 空 → deriveSummary(body)；
--    script 空 → 朗读正文）。
-- 3) 点位图标库：project_poi_icons 增加显示名 name（拖进来的文件名），不再要求对上内置图标位；
--    icon_key 仍是终端能读的键（内置 ic_poi_* 或自动生成的 ic_poi_custom_<字母>）。
-- 4) 分类与图标无关：poi_types.icon_key 保留作终端分类格子的兜底图标，后台不再让用户选。

-- ── 1) 多分类 ─────────────────────────────────────────────────────
CREATE TABLE "poi_type_links" (
  "id" uuid PRIMARY KEY DEFAULT uuidv7(),
  "tenant_id" uuid NOT NULL REFERENCES "tenants" ("id") ON DELETE RESTRICT,
  "project_id" uuid NOT NULL REFERENCES "projects" ("id") ON DELETE CASCADE,
  "poi_id" uuid NOT NULL REFERENCES "pois" ("id") ON DELETE CASCADE,
  "type_id" uuid NOT NULL REFERENCES "poi_types" ("id") ON DELETE CASCADE,
  "sort" integer NOT NULL DEFAULT 0,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX "poi_type_links_key" ON "poi_type_links" ("poi_id", "type_id");
--> statement-breakpoint
CREATE INDEX "poi_type_links_type_idx" ON "poi_type_links" ("tenant_id", "type_id");
--> statement-breakpoint
CREATE INDEX "poi_type_links_project_idx" ON "poi_type_links" ("tenant_id", "project_id");
--> statement-breakpoint
ALTER TABLE "poi_type_links" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "poi_type_links" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "poi_type_links"
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "poi_type_links" TO zhijing_app;
--> statement-breakpoint
-- 旧数据：原来的单一类型成为该点位的唯一分类
INSERT INTO "poi_type_links" ("tenant_id", "project_id", "poi_id", "type_id", "sort")
SELECT p."tenant_id", p."project_id", p."id", p."type_id", 0
FROM "pois" p
WHERE p."type_id" IS NOT NULL AND p."deleted_at" IS NULL
ON CONFLICT DO NOTHING;
--> statement-breakpoint

-- ── 2) 点位文字：合并成一个「介绍」 ────────────────────────────────
-- 每个语种：取 body / summary / script 中最长的非空内容为底，其余不同的内容另起一段追加；
-- 然后清空 summary 与 script（终端与语音按介绍自动摘句、朗读）。
DO $$
DECLARE
  r record;
  b text;
  s text;
  sc text;
  merged text;
  c text;
BEGIN
  FOR r IN
    SELECT id, title,
      btrim(coalesce(body, '')) AS body,
      btrim(coalesce(summary, '')) AS summary,
      btrim(coalesce(script, '')) AS script
    FROM poi_texts
    WHERE deleted_at IS NULL
  LOOP
    b := r.body;
    s := r.summary;
    sc := r.script;
    IF b = '' AND s = '' AND sc = '' THEN
      CONTINUE;
    END IF;
    IF b <> '' AND length(b) >= length(s) AND length(b) >= length(sc) THEN
      merged := b;
    ELSIF s <> '' AND length(s) >= length(sc) THEN
      merged := s;
    ELSE
      merged := sc;
    END IF;
    FOREACH c IN ARRAY ARRAY[b, s, sc] LOOP
      IF c <> '' AND position(c in merged) = 0 THEN
        merged := merged || E'\n\n' || c;
      END IF;
    END LOOP;
    UPDATE poi_texts
    SET body = merged,
        summary = '',
        script = '',
        content_hash = encode(sha256(convert_to(
          btrim(coalesce(title, '')) || chr(31) || chr(31) || merged || chr(31), 'UTF8')), 'hex'),
        script_hash = encode(sha256(convert_to(merged, 'UTF8')), 'hex'),
        revision = revision + 1,
        updated_at = now()
    WHERE id = r.id;
  END LOOP;
END $$;
--> statement-breakpoint

-- ── 3) 图标库：显示名 ────────────────────────────────────────────
ALTER TABLE "project_poi_icons" ADD COLUMN "name" text;
--> statement-breakpoint
UPDATE "project_poi_icons" SET "name" = "icon_key" WHERE "name" IS NULL;
--> statement-breakpoint
ALTER TABLE "project_poi_icons" ALTER COLUMN "name" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "project_poi_icons" ALTER COLUMN "name" SET DEFAULT '';
--> statement-breakpoint
