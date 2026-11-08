-- 回退 0012：删除终端定制两张表（策略、索引、外键、触发器随表删除），去掉 releases.auto_rollout。
-- 依赖顺序：发布历史 → 方案。
DROP TABLE IF EXISTS "terminal_customization_versions";
--> statement-breakpoint
DROP TABLE IF EXISTS "terminal_customizations";
--> statement-breakpoint
ALTER TABLE "releases" DROP COLUMN IF EXISTS "auto_rollout";
