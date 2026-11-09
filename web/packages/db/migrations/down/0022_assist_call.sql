-- 回退 0022：删求助相关三张表（策略、索引、外键、触发器随表删除；先删引用求助单的升级记录），再撤 devices.capabilities。
-- 求助单与升级记录是业务数据，回退即丢失；回退前如需保留请先导出（pg_dump -t assist_*）。
DROP TABLE IF EXISTS "assist_escalations";
--> statement-breakpoint
DROP TABLE IF EXISTS "assist_requests";
--> statement-breakpoint
DROP TABLE IF EXISTS "assist_settings";
--> statement-breakpoint
ALTER TABLE "devices" DROP COLUMN IF EXISTS "capabilities";
