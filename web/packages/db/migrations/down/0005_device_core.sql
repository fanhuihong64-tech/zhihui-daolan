-- 回退 0005：删除设备闭环的表、函数与 devices 新增列（策略、索引、外键、触发器随表删除）。
DROP FUNCTION IF EXISTS app_active_device_count();
--> statement-breakpoint
DROP FUNCTION IF EXISTS app_device_credential(uuid);
--> statement-breakpoint
DROP FUNCTION IF EXISTS app_find_activation_code(text);
--> statement-breakpoint
DROP TABLE IF EXISTS "device_heartbeats";
--> statement-breakpoint
DROP TABLE IF EXISTS "device_commands";
--> statement-breakpoint
DROP TABLE IF EXISTS "device_credentials";
--> statement-breakpoint
DROP TABLE IF EXISTS "activation_codes";
--> statement-breakpoint
DROP TABLE IF EXISTS "device_registrations";
--> statement-breakpoint
DROP INDEX IF EXISTS "devices_slot_active_key";
--> statement-breakpoint
ALTER TABLE "devices" DROP CONSTRAINT IF EXISTS "devices_slot_id_device_slots_id_fk";
--> statement-breakpoint
ALTER TABLE "devices" DROP CONSTRAINT IF EXISTS "devices_lifecycle_check";
--> statement-breakpoint
ALTER TABLE "devices" DROP CONSTRAINT IF EXISTS "devices_health_check";
--> statement-breakpoint
ALTER TABLE "devices"
  DROP COLUMN IF EXISTS "slot_id",
  DROP COLUMN IF EXISTS "registration_id",
  DROP COLUMN IF EXISTS "hardware_fingerprint",
  DROP COLUMN IF EXISTS "mac_address",
  DROP COLUMN IF EXISTS "lifecycle",
  DROP COLUMN IF EXISTS "activated_at",
  DROP COLUMN IF EXISTS "retired_at",
  DROP COLUMN IF EXISTS "last_disconnected_at",
  DROP COLUMN IF EXISTS "health",
  DROP COLUMN IF EXISTS "health_issues",
  DROP COLUMN IF EXISTS "telemetry";
--> statement-breakpoint
DROP TABLE IF EXISTS "device_slots";
