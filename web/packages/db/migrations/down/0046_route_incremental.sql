-- 回退 0046：去掉增量重算的统计列与结果缓存表。
DROP TABLE IF EXISTS "route_recompute_results";
--> statement-breakpoint
ALTER TABLE "route_recompute_runs" DROP CONSTRAINT IF EXISTS "route_recompute_runs_mode_check";
--> statement-breakpoint
ALTER TABLE "route_recompute_runs" DROP COLUMN IF EXISTS "fallback_reason";
--> statement-breakpoint
ALTER TABLE "route_recompute_runs" DROP COLUMN IF EXISTS "total_pairs";
--> statement-breakpoint
ALTER TABLE "route_recompute_runs" DROP COLUMN IF EXISTS "affected_pairs";
--> statement-breakpoint
ALTER TABLE "route_recompute_runs" DROP COLUMN IF EXISTS "mode";
