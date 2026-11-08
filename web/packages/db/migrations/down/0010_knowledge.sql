-- 回退 0010：删除知识库三张表（策略、索引、外键、触发器随表删除）。
-- 依赖顺序：修订 → 分块 → 条目。
DROP TABLE IF EXISTS "knowledge_revisions";
--> statement-breakpoint
DROP TABLE IF EXISTS "knowledge_chunks";
--> statement-breakpoint
DROP TABLE IF EXISTS "knowledge_entries";
