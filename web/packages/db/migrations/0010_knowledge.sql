CREATE TABLE "knowledge_chunks" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"entry_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"lang" text,
	"heading" text DEFAULT '' NOT NULL,
	"content" text NOT NULL,
	"terms" text[] NOT NULL,
	"tf" jsonb NOT NULL,
	"token_count" integer NOT NULL,
	"embedding" vector,
	"embedding_model" text,
	"embedding_dim" integer,
	CONSTRAINT "knowledge_chunks_embedding_check" CHECK (("knowledge_chunks"."embedding" is null) = ("knowledge_chunks"."embedding_model" is null) and ("knowledge_chunks"."embedding" is null) = ("knowledge_chunks"."embedding_dim" is null))
);
--> statement-breakpoint
CREATE TABLE "knowledge_entries" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	"deleted_at" timestamp with time zone,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"title" text NOT NULL,
	"question" text DEFAULT '' NOT NULL,
	"body" text DEFAULT '' NOT NULL,
	"langs" text[] DEFAULT '{}'::text[] NOT NULL,
	"tags" text[] DEFAULT '{}'::text[] NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"expires_at" timestamp with time zone,
	"source_poi_id" uuid,
	"source_hash" text,
	"doc_asset_id" uuid,
	"doc_name" text,
	"doc_format" text,
	"revision" integer DEFAULT 1 NOT NULL,
	"created_by" uuid,
	"updated_by" uuid,
	CONSTRAINT "knowledge_entries_kind_check" CHECK ("knowledge_entries"."kind" in ('poi', 'faq', 'document')),
	CONSTRAINT "knowledge_entries_status_check" CHECK ("knowledge_entries"."status" in ('active', 'archived')),
	CONSTRAINT "knowledge_entries_title_check" CHECK (char_length("knowledge_entries"."title") between 1 and 200),
	CONSTRAINT "knowledge_entries_poi_check" CHECK (("knowledge_entries"."kind" = 'poi') = ("knowledge_entries"."source_poi_id" is not null)),
	CONSTRAINT "knowledge_entries_doc_format_check" CHECK ("knowledge_entries"."doc_format" is null or "knowledge_entries"."doc_format" in ('txt', 'md', 'docx', 'pdf'))
);
--> statement-breakpoint
CREATE TABLE "knowledge_revisions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"entry_id" uuid NOT NULL,
	"revision" integer NOT NULL,
	"snapshot" jsonb NOT NULL,
	"created_by" uuid
);
--> statement-breakpoint
ALTER TABLE "knowledge_chunks" ADD CONSTRAINT "knowledge_chunks_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_chunks" ADD CONSTRAINT "knowledge_chunks_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_chunks" ADD CONSTRAINT "knowledge_chunks_entry_id_knowledge_entries_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."knowledge_entries"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_entries" ADD CONSTRAINT "knowledge_entries_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_entries" ADD CONSTRAINT "knowledge_entries_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_entries" ADD CONSTRAINT "knowledge_entries_source_poi_id_pois_id_fk" FOREIGN KEY ("source_poi_id") REFERENCES "public"."pois"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_entries" ADD CONSTRAINT "knowledge_entries_doc_asset_id_assets_id_fk" FOREIGN KEY ("doc_asset_id") REFERENCES "public"."assets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_revisions" ADD CONSTRAINT "knowledge_revisions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_revisions" ADD CONSTRAINT "knowledge_revisions_entry_id_knowledge_entries_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."knowledge_entries"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "knowledge_chunks_entry_seq_key" ON "knowledge_chunks" USING btree ("entry_id","seq");--> statement-breakpoint
CREATE INDEX "knowledge_chunks_project_idx" ON "knowledge_chunks" USING btree ("tenant_id","project_id");--> statement-breakpoint
CREATE INDEX "knowledge_chunks_terms_gin" ON "knowledge_chunks" USING gin ("terms");--> statement-breakpoint
CREATE INDEX "knowledge_entries_project_idx" ON "knowledge_entries" USING btree ("tenant_id","project_id","id") WHERE "knowledge_entries"."deleted_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "knowledge_entries_poi_key" ON "knowledge_entries" USING btree ("project_id","source_poi_id") WHERE "knowledge_entries"."source_poi_id" is not null and "knowledge_entries"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "knowledge_revisions_entry_idx" ON "knowledge_revisions" USING btree ("entry_id","revision");--> statement-breakpoint
-- ===== 以下为手写部分：触发器、行级安全（RLS）、授权。drizzle-kit 不生成，修改 schema 后需人工同步 =====
-- 迁移编号固定为 0010（M2 I5 知识库）。检索选型见 docs/adr/ADR-007：应用侧切词存 terms / tf，不依赖 zhparser / pg_trgm。

CREATE TRIGGER knowledge_entries_set_updated_at BEFORE UPDATE ON "knowledge_entries" FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
ALTER TABLE "knowledge_entries" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "knowledge_entries" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "knowledge_entries"
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());
--> statement-breakpoint
ALTER TABLE "knowledge_chunks" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "knowledge_chunks" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "knowledge_chunks"
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());
--> statement-breakpoint
ALTER TABLE "knowledge_revisions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "knowledge_revisions" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "knowledge_revisions"
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());
--> statement-breakpoint
-- 分块随条目整批重建（删旧插新）；修订历史只追加，应用账号不能改、不能删
GRANT SELECT, INSERT, UPDATE, DELETE ON "knowledge_entries", "knowledge_chunks" TO zhijing_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON "knowledge_revisions" TO zhijing_app;
