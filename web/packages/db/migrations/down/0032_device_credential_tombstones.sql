-- 回退 0032：删除设备凭据墓碑表与跨租户查找函数。
DROP FUNCTION IF EXISTS app_device_credential_tombstone(uuid);
--> statement-breakpoint
DROP TABLE IF EXISTS "device_credential_tombstones";
