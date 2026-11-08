-- 回退 0018：设备位层方案尽量改回按设备（设备位上有在役设备时），其余设备类型 / 设备位层方案删除；删项目品牌表。
UPDATE "terminal_customizations" c
   SET scope_kind = 'device', scope_device_id = d.id, scope_slot_id = NULL
  FROM "devices" d
 WHERE c.scope_kind = 'slot' AND d.slot_id = c.scope_slot_id AND d.lifecycle = 'active' AND d.deleted_at IS NULL
   AND NOT EXISTS (
     SELECT 1 FROM "terminal_customizations" x WHERE x.scope_kind = 'device' AND x.scope_device_id = d.id
   );
--> statement-breakpoint
DELETE FROM "terminal_customizations" WHERE scope_kind IN ('slot', 'device_type');
--> statement-breakpoint
ALTER TABLE "terminal_customizations" DROP CONSTRAINT IF EXISTS "terminal_customizations_scope_check";
--> statement-breakpoint
DROP INDEX IF EXISTS "terminal_customizations_type_key";
--> statement-breakpoint
DROP INDEX IF EXISTS "terminal_customizations_slot_key";
--> statement-breakpoint
ALTER TABLE "terminal_customizations" DROP COLUMN IF EXISTS "scope_device_type_id";
--> statement-breakpoint
ALTER TABLE "terminal_customizations" DROP COLUMN IF EXISTS "scope_slot_id";
--> statement-breakpoint
ALTER TABLE "terminal_customizations" ADD CONSTRAINT "terminal_customizations_scope_check" CHECK (("terminal_customizations"."scope_kind" = 'project' and "terminal_customizations"."scope_group_id" is null and "terminal_customizations"."scope_device_id" is null)
        or ("terminal_customizations"."scope_kind" = 'group' and "terminal_customizations"."scope_group_id" is not null and "terminal_customizations"."scope_device_id" is null)
        or ("terminal_customizations"."scope_kind" = 'device' and "terminal_customizations"."scope_device_id" is not null and "terminal_customizations"."scope_group_id" is null));
--> statement-breakpoint
DROP TABLE IF EXISTS "project_brands";
