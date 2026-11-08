-- 回退 0009：删除发布与下发的五张表（策略、索引、外键、触发器随表删除）。
-- 依赖顺序：目标 → 下发 → 产物 → 版本；设备组被下发引用，最后删。
DROP TABLE IF EXISTS "rollout_targets";
--> statement-breakpoint
DROP TABLE IF EXISTS "rollouts";
--> statement-breakpoint
DROP TABLE IF EXISTS "release_artifacts";
--> statement-breakpoint
DROP TABLE IF EXISTS "releases";
--> statement-breakpoint
DROP TABLE IF EXISTS "device_groups";
