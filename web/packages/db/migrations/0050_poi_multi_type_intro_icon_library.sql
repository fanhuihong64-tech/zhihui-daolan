-- 0050（三期「零学习」）：点位多分类、点位只留一个「介绍」、图标库有名字。
--
-- 1) 点位可以属于多个分类（用户要求：分类多选）。新建 poi_type_links 多对多表；
--    旧数据里 pois.type_id 那个分类迁成该点位的唯一分类。pois.type_id 保留 = 第一个分类
--    （终端内容包与旧接口照旧读它，向下兼容）。
-- 2) 点位文字只留「介绍」：不在迁移里改旧数据。后台打开点位时把正文/简介/讲解稿合成一个介绍框，
--    保存这个点位时才写回正文并清空简介与讲解稿——一个点一个点地、经人看过才合，旧数据不被批量改写。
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

-- ── 3) 图标库：显示名 ────────────────────────────────────────────
ALTER TABLE "project_poi_icons" ADD COLUMN "name" text;
--> statement-breakpoint
UPDATE "project_poi_icons" SET "name" = "icon_key" WHERE "name" IS NULL;
--> statement-breakpoint
ALTER TABLE "project_poi_icons" ALTER COLUMN "name" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "project_poi_icons" ALTER COLUMN "name" SET DEFAULT '';
--> statement-breakpoint
