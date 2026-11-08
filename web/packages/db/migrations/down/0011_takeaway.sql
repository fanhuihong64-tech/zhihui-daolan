-- 回退 0011：删除扫码带走的短链表与查找函数（策略、索引、外键随表删除）。
DROP FUNCTION IF EXISTS app_find_takeaway(text);
--> statement-breakpoint
DROP TABLE IF EXISTS "takeaways";
