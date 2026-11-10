-- C08：一次性清理删点位留下的孤儿文本/别名——poi 已软删或不存在、子行未软删的，一次性软删。
-- 可逆标记：本迁移写入的 deleted_at 统一为固定时间戳 2026-11-10 13:00:00.123456+08，
-- down 按这个精确值辨认「本迁移动过的行」恢复，绝不误伤其他时间正常删除的行。
UPDATE "poi_texts" SET "deleted_at" = '2026-11-10 13:00:00.123456+08'::timestamptz
WHERE "deleted_at" IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM "pois" p WHERE p."id" = "poi_texts"."poi_id" AND p."deleted_at" IS NULL
  );--> statement-breakpoint
UPDATE "poi_aliases" SET "deleted_at" = '2026-11-10 13:00:00.123456+08'::timestamptz
WHERE "deleted_at" IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM "pois" p WHERE p."id" = "poi_aliases"."poi_id" AND p."deleted_at" IS NULL
  );
