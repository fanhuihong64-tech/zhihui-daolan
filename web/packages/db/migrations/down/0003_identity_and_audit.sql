-- 回退 0003：删除账号、会话、成员资格、自定义角色、审计表与跨租户函数，去掉租户与项目的新增列。
DROP FUNCTION IF EXISTS app_user_tenants(uuid);
DROP TABLE IF EXISTS "audit_events";
DROP FUNCTION IF EXISTS audit_events_append_only();
DROP TABLE IF EXISTS "roles";
DROP TABLE IF EXISTS "memberships";
DROP TABLE IF EXISTS "password_reset_tokens";
DROP TABLE IF EXISTS "sessions";
ALTER TABLE "projects" DROP CONSTRAINT IF EXISTS "projects_created_by_users_id_fk";
ALTER TABLE "projects" DROP COLUMN IF EXISTS "created_by";
ALTER TABLE "projects" DROP COLUMN IF EXISTS "region";
DROP TABLE IF EXISTS "users";
ALTER TABLE "tenants" DROP CONSTRAINT IF EXISTS "tenants_kind_check";
ALTER TABLE "tenants" DROP COLUMN IF EXISTS "features";
ALTER TABLE "tenants" DROP COLUMN IF EXISTS "kind";
