CREATE TABLE "takeaways" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"release_id" uuid NOT NULL,
	"device_id" uuid,
	"token_hash" text NOT NULL,
	"kind" text NOT NULL,
	"lang" text NOT NULL,
	"payload" jsonb NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "takeaways_kind_check" CHECK ("takeaways"."kind" in ('poi', 'route'))
);
--> statement-breakpoint
ALTER TABLE "takeaways" ADD CONSTRAINT "takeaways_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "takeaways" ADD CONSTRAINT "takeaways_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "takeaways" ADD CONSTRAINT "takeaways_release_id_releases_id_fk" FOREIGN KEY ("release_id") REFERENCES "public"."releases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "takeaways" ADD CONSTRAINT "takeaways_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "takeaways_token_key" ON "takeaways" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "takeaways_tenant_idx" ON "takeaways" USING btree ("tenant_id","project_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "takeaways_expires_idx" ON "takeaways" USING btree ("expires_at");--> statement-breakpoint
-- ===== 以下为手写部分：行级安全（RLS）、跨租户查找函数、授权。drizzle-kit 不生成，修改 schema 后需人工同步 =====
-- 迁移编号说明：0010 留给同期的知识库迁移（feat/m2-knowledge），本迁移固定为 0011。

ALTER TABLE "takeaways" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "takeaways" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "takeaways"
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());
--> statement-breakpoint

-- 跨租户查找（ADR-005 补充）：手机打开扫码带走的短链时不知道租户，只能先按 token 摘要定位租户，之后的读取回到该租户的 RLS 内。
CREATE FUNCTION app_find_takeaway(p_token_hash text)
  RETURNS TABLE (id uuid, tenant_id uuid, expires_at timestamptz)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT t.id, t.tenant_id, t.expires_at
  FROM takeaways t
  WHERE t.token_hash = p_token_hash
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app_find_takeaway(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_find_takeaway(text) TO zhijing_app;
--> statement-breakpoint
-- 应用账号：生成、读取、清理过期（不改快照内容）
GRANT SELECT, INSERT, DELETE ON "takeaways" TO zhijing_app;
