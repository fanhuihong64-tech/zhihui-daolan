-- 0040（B4-1 上传提速）：分片上传会话。浏览器按 8MB 一片直传，服务端只记住「收到多少字节」，
-- 断线 / 刷新后同一文件（同 sha256）从 received 续传，不必整份重来；过期 24 小时的会话由
-- 定时清理（maintenance 队列的 purgeExpiredMediaUploads）连行带分片对象一起删掉。
-- 分片对象放在 media-uploads/<租户>/<会话>/<序号>.part，不建表。
-- sha256 可空：>200MB 的视频浏览器算不动哈希，先只按大小传，服务端收尾时自己算（校验与去重都用服务端算的）。
CREATE TABLE "media_upload_sessions" (
  "id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  "tenant_id" uuid NOT NULL,
  "project_id" uuid NOT NULL,
  "name" text NOT NULL,
  "size" bigint NOT NULL,
  "content_type" text NOT NULL,
  "sha256" text,
  "received" bigint DEFAULT 0 NOT NULL,
  "chunk_size" integer NOT NULL,
  "title" text,
  "tags" text[] DEFAULT '{}'::text[] NOT NULL,
  "status" text DEFAULT 'uploading' NOT NULL,
  "created_by" uuid,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  "expires_at" timestamptz NOT NULL,
  CONSTRAINT "media_upload_sessions_status_check" CHECK ("status" in ('uploading', 'done', 'expired')),
  CONSTRAINT "media_upload_sessions_size_check" CHECK ("size" >= 0),
  CONSTRAINT "media_upload_sessions_received_check" CHECK ("received" >= 0 and "received" <= "size"),
  CONSTRAINT "media_upload_sessions_sha_check" CHECK ("sha256" is null or "sha256" ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "media_upload_sessions_tenant_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict,
  CONSTRAINT "media_upload_sessions_project_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX "media_upload_sessions_project_idx" ON "media_upload_sessions" ("tenant_id", "project_id", "status");
--> statement-breakpoint
-- 同一项目里同一人上传同一个文件（同哈希、同文件名）时复用没传完的会话：刷新页面后点重试就是续传，不是新开一条。
-- 带上文件名：同时选 10 张一模一样的图（批量测试常见）时它们是不同的上传任务，不该共用一条会话互相踩。
CREATE UNIQUE INDEX "media_upload_sessions_pending_key" ON "media_upload_sessions" ("project_id", "sha256", "created_by", "name")
  WHERE "status" = 'uploading';
--> statement-breakpoint
CREATE INDEX "media_upload_sessions_expires_idx" ON "media_upload_sessions" ("expires_at");
--> statement-breakpoint
ALTER TABLE "media_upload_sessions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "media_upload_sessions" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "media_upload_sessions"
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "media_upload_sessions" TO zhijing_app;
--> statement-breakpoint
-- 过期清理走 relay（与 0033 墓碑清理同款：列级 SELECT + 只许删已过期的行，不设租户也能删）。
GRANT SELECT ("tenant_id", "id", "received", "chunk_size", "expires_at") ON "media_upload_sessions" TO zhijing_relay;
--> statement-breakpoint
GRANT DELETE ON "media_upload_sessions" TO zhijing_relay;
--> statement-breakpoint
CREATE POLICY relay_purge_expired ON "media_upload_sessions" TO zhijing_relay
  USING ("expires_at" < now());
