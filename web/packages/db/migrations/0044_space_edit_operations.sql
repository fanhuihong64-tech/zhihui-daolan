-- 0044（二期 2C）：空间编辑操作记录 —— 点位 / 设备位的移动（单个与批量）、增删、关键字段修改各记一行。
-- 批量操作共用一条 batch_id；before / after 是对象快照数组，撤回按它还原并判断有没有被后续改动。
-- 撤回本身也记一行（kind = undo，undo_of 指向被撤回的那条），为以后「重做」留位置。
-- 每空间只保留最近 100 条（或 30 天，见 config），由维护任务清理；旧数据与旧客户端不受影响。
CREATE TABLE "space_edit_operations" (
  "id" uuid PRIMARY KEY DEFAULT uuidv7(),
  "tenant_id" uuid NOT NULL REFERENCES "tenants" ("id") ON DELETE RESTRICT,
  "project_id" uuid NOT NULL REFERENCES "projects" ("id") ON DELETE CASCADE,
  "space_id" uuid NOT NULL REFERENCES "spaces" ("id") ON DELETE CASCADE,
  -- 一次用户操作（批量移动 / 批量改）共用一个批次 id；单条操作也有一条
  "batch_id" uuid NOT NULL,
  -- poi_move / poi_batch_move / poi_update / poi_create / poi_delete / slot_move / slot_update / undo
  "kind" text NOT NULL,
  -- poi / slot
  "target_type" text NOT NULL,
  "target_ids" uuid[] NOT NULL,
  -- 改前 / 改后快照（数组，见 packages/db/src/schema.ts 的 SpaceOperationSnapshot）
  "before" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "after" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "actor_user_id" uuid,
  "undone_at" timestamptz,
  "undone_by" uuid,
  "undo_of" uuid,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "space_edit_operations_kind_check" CHECK ("kind" in (
    'poi_move', 'poi_batch_move', 'poi_update', 'poi_create', 'poi_delete', 'slot_move', 'slot_update', 'undo'
  )),
  CONSTRAINT "space_edit_operations_target_check" CHECK ("target_type" in ('poi', 'slot'))
);
--> statement-breakpoint
CREATE INDEX "space_edit_operations_space_idx" ON "space_edit_operations" ("space_id", "created_at" DESC);
--> statement-breakpoint
CREATE INDEX "space_edit_operations_actor_idx" ON "space_edit_operations" ("space_id", "actor_user_id", "created_at" DESC);
--> statement-breakpoint
CREATE INDEX "space_edit_operations_tenant_idx" ON "space_edit_operations" ("tenant_id", "created_at" DESC);
--> statement-breakpoint
CREATE INDEX "space_edit_operations_batch_idx" ON "space_edit_operations" ("batch_id");
--> statement-breakpoint
ALTER TABLE "space_edit_operations" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "space_edit_operations" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "space_edit_operations"
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());
--> statement-breakpoint
-- 维护任务（zhijing_relay）按保留策略清理旧记录：跨租户，单独放开
CREATE POLICY relay_purge ON "space_edit_operations" TO zhijing_relay USING (true) WITH CHECK (true);
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "space_edit_operations" TO zhijing_app;
--> statement-breakpoint
GRANT SELECT, DELETE ON "space_edit_operations" TO zhijing_relay;
