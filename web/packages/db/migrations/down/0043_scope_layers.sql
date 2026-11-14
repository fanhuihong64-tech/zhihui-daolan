-- 回退 0043：去掉「当前所在项目」与「上次进入的项目」两列（先删外键再删列）。
ALTER TABLE "sessions" DROP CONSTRAINT IF EXISTS "sessions_active_project_id_projects_id_fk";
--> statement-breakpoint
ALTER TABLE "sessions" DROP COLUMN IF EXISTS "active_project_id";
--> statement-breakpoint
ALTER TABLE "users" DROP CONSTRAINT IF EXISTS "users_last_project_id_projects_id_fk";
--> statement-breakpoint
ALTER TABLE "users" DROP COLUMN IF EXISTS "last_project_id";
