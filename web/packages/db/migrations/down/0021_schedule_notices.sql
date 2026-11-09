-- 回退 0021：删定时发布与公告两张表（表内数据随表删除；已生成的版本与审计不回退）。
DROP TABLE IF EXISTS "scheduled_publishes";
--> statement-breakpoint
DROP TABLE IF EXISTS "notices";
