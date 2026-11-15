-- 回退 0028：把本迁移软删的孤儿行恢复（按 UP 写死的标记时间戳精确辨认）。
UPDATE "poi_texts" SET "deleted_at" = NULL
WHERE "deleted_at" = '2026-11-10 13:00:00.123456+08'::timestamptz;--> statement-breakpoint
UPDATE "poi_aliases" SET "deleted_at" = NULL
WHERE "deleted_at" = '2026-11-10 13:00:00.123456+08'::timestamptz;
