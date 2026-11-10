-- 回退 0027：先把 merge 处置降级为 skip（合并指向存 raw.mergedInto，约束恢复后不再生效），再恢复五值约束。
UPDATE "import_rows" SET "resolution" = 'skip' WHERE "resolution" = 'merge';--> statement-breakpoint
ALTER TABLE "import_rows" DROP CONSTRAINT "import_rows_resolution_check";--> statement-breakpoint
ALTER TABLE "import_rows" ADD CONSTRAINT "import_rows_resolution_check" CHECK ("import_rows"."resolution" is null or "import_rows"."resolution" in ('apply', 'skip', 'create', 'overwrite', 'keep'));
