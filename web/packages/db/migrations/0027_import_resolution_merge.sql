-- B04：导入核对新增 merge 处置（未匹配重复行并入主行），resolution 约束放行 'merge'。
ALTER TABLE "import_rows" DROP CONSTRAINT "import_rows_resolution_check";--> statement-breakpoint
ALTER TABLE "import_rows" ADD CONSTRAINT "import_rows_resolution_check" CHECK ("import_rows"."resolution" is null or "import_rows"."resolution" in ('apply', 'skip', 'create', 'overwrite', 'keep', 'merge'));
