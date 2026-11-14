-- 0043（二期 2B）：分清「系统层」与「项目层」。
-- sessions.active_project_id：当前会话在哪个项目（null = 系统层，或还没进入项目）。
-- 项目被物理删除时这条指针置空（ON DELETE SET NULL），而不是把整个会话删掉/把人踢下线。
-- users.last_project_id：上次进入的项目；只有项目级权限的账号（项目管理员）登录后优先落到这里。
-- 两列都可空，旧会话与旧账号不受影响，不需要迁数据。
ALTER TABLE "users" ADD COLUMN "last_project_id" uuid;
--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_last_project_id_projects_id_fk" FOREIGN KEY ("last_project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "active_project_id" uuid;
--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_active_project_id_projects_id_fk" FOREIGN KEY ("active_project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;
