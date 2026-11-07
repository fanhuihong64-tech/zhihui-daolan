CREATE TABLE "assets" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	"deleted_at" timestamp with time zone,
	"tenant_id" uuid NOT NULL,
	"sha256" text NOT NULL,
	"storage_key" text NOT NULL,
	"content_type" text NOT NULL,
	"byte_size" bigint NOT NULL,
	"original_name" text,
	CONSTRAINT "assets_sha256_check" CHECK ("assets"."sha256" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "assets_byte_size_check" CHECK ("assets"."byte_size" >= 0)
);
--> statement-breakpoint
CREATE TABLE "devices" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	"deleted_at" timestamp with time zone,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"import_key" text,
	"space_id" uuid,
	"name" text NOT NULL,
	"model" text,
	"serial_number" text,
	"asset_tag" text,
	"x" double precision,
	"y" double precision,
	"floor" integer DEFAULT 0 NOT NULL,
	"location" geometry(Point,4326),
	"last_seen_at" timestamp with time zone,
	"software_version" text,
	"content_version" text,
	"ip_address" text,
	"os" text,
	CONSTRAINT "devices_name_check" CHECK (char_length("devices"."name") between 1 and 100),
	CONSTRAINT "devices_position_pair_check" CHECK (("devices"."x" is null) = ("devices"."y" is null))
);
--> statement-breakpoint
CREATE TABLE "poi_types" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	"deleted_at" timestamp with time zone,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"import_key" text,
	"name" jsonb NOT NULL,
	"icon_asset_id" uuid,
	"sort" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "pois" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	"deleted_at" timestamp with time zone,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"import_key" text,
	"space_id" uuid NOT NULL,
	"type_id" uuid,
	"name" jsonb NOT NULL,
	"intro" jsonb,
	"signage" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"x" double precision NOT NULL,
	"y" double precision NOT NULL,
	"floor" integer DEFAULT 0 NOT NULL,
	"location" geometry(Point,4326),
	"geo_source" text,
	"icon_asset_id" uuid,
	CONSTRAINT "pois_geo_source_check" CHECK ("pois"."geo_source" is null or "pois"."geo_source" in ('surveyed', 'georef')),
	CONSTRAINT "pois_geo_pair_check" CHECK (("pois"."location" is null) = ("pois"."geo_source" is null))
);
--> statement-breakpoint
CREATE TABLE "routes" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	"deleted_at" timestamp with time zone,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"import_key" text,
	"space_id" uuid NOT NULL,
	"kind" text DEFAULT 'road' NOT NULL,
	"name" jsonb,
	"points" jsonb NOT NULL,
	"length_px" double precision DEFAULT 0 NOT NULL,
	CONSTRAINT "routes_kind_check" CHECK ("routes"."kind" in ('road', 'tour')),
	CONSTRAINT "routes_points_check" CHECK (jsonb_typeof("routes"."points") = 'array' and jsonb_array_length("routes"."points") >= 2)
);
--> statement-breakpoint
CREATE TABLE "spaces" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	"deleted_at" timestamp with time zone,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"import_key" text,
	"parent_id" uuid,
	"kind" text DEFAULT 'area' NOT NULL,
	"name" jsonb NOT NULL,
	"floor" integer DEFAULT 0 NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"basemap_asset_id" uuid,
	"basemap_width" integer,
	"basemap_height" integer,
	"compass_asset_id" uuid,
	"georef_top_left" geometry(Point,4326),
	"georef_bottom_right" geometry(Point,4326),
	"north_bearing" double precision DEFAULT 0 NOT NULL,
	"entrance_geo" geometry(Point,4326),
	"entrance_x" double precision,
	"entrance_y" double precision,
	CONSTRAINT "spaces_kind_check" CHECK ("spaces"."kind" in ('area', 'building', 'floor')),
	CONSTRAINT "spaces_north_bearing_check" CHECK ("spaces"."north_bearing" >= 0 and "spaces"."north_bearing" < 360),
	CONSTRAINT "spaces_basemap_size_check" CHECK (("spaces"."basemap_asset_id" is null) or ("spaces"."basemap_width" > 0 and "spaces"."basemap_height" > 0)),
	CONSTRAINT "spaces_georef_pair_check" CHECK (("spaces"."georef_top_left" is null) = ("spaces"."georef_bottom_right" is null))
);
--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "kind" text DEFAULT 'other' NOT NULL;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "address" text;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "center" geometry(Point,4326);--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "languages" text[] DEFAULT '{zh}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "assets_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "devices" ADD CONSTRAINT "devices_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "devices" ADD CONSTRAINT "devices_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "devices" ADD CONSTRAINT "devices_space_id_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "public"."spaces"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "poi_types" ADD CONSTRAINT "poi_types_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "poi_types" ADD CONSTRAINT "poi_types_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "poi_types" ADD CONSTRAINT "poi_types_icon_asset_id_assets_id_fk" FOREIGN KEY ("icon_asset_id") REFERENCES "public"."assets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pois" ADD CONSTRAINT "pois_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pois" ADD CONSTRAINT "pois_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pois" ADD CONSTRAINT "pois_space_id_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "public"."spaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pois" ADD CONSTRAINT "pois_type_id_poi_types_id_fk" FOREIGN KEY ("type_id") REFERENCES "public"."poi_types"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pois" ADD CONSTRAINT "pois_icon_asset_id_assets_id_fk" FOREIGN KEY ("icon_asset_id") REFERENCES "public"."assets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "routes" ADD CONSTRAINT "routes_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "routes" ADD CONSTRAINT "routes_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "routes" ADD CONSTRAINT "routes_space_id_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "public"."spaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spaces" ADD CONSTRAINT "spaces_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spaces" ADD CONSTRAINT "spaces_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spaces" ADD CONSTRAINT "spaces_parent_id_spaces_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."spaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spaces" ADD CONSTRAINT "spaces_basemap_asset_id_assets_id_fk" FOREIGN KEY ("basemap_asset_id") REFERENCES "public"."assets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spaces" ADD CONSTRAINT "spaces_compass_asset_id_assets_id_fk" FOREIGN KEY ("compass_asset_id") REFERENCES "public"."assets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "assets_tenant_sha256_key" ON "assets" USING btree ("tenant_id","sha256");--> statement-breakpoint
CREATE UNIQUE INDEX "devices_project_import_key" ON "devices" USING btree ("tenant_id","project_id","import_key") WHERE "devices"."import_key" is not null;--> statement-breakpoint
CREATE INDEX "devices_tenant_idx" ON "devices" USING btree ("tenant_id","id") WHERE "devices"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "devices_project_idx" ON "devices" USING btree ("tenant_id","project_id");--> statement-breakpoint
CREATE UNIQUE INDEX "poi_types_project_import_key" ON "poi_types" USING btree ("tenant_id","project_id","import_key") WHERE "poi_types"."import_key" is not null;--> statement-breakpoint
CREATE INDEX "poi_types_project_idx" ON "poi_types" USING btree ("tenant_id","project_id","sort");--> statement-breakpoint
CREATE UNIQUE INDEX "pois_project_import_key" ON "pois" USING btree ("tenant_id","project_id","import_key") WHERE "pois"."import_key" is not null;--> statement-breakpoint
CREATE INDEX "pois_project_idx" ON "pois" USING btree ("tenant_id","project_id","id") WHERE "pois"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "pois_space_idx" ON "pois" USING btree ("space_id");--> statement-breakpoint
CREATE INDEX "pois_location_gist" ON "pois" USING gist ("location");--> statement-breakpoint
CREATE UNIQUE INDEX "routes_project_import_key" ON "routes" USING btree ("tenant_id","project_id","import_key") WHERE "routes"."import_key" is not null;--> statement-breakpoint
CREATE INDEX "routes_space_idx" ON "routes" USING btree ("tenant_id","space_id","id") WHERE "routes"."deleted_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "spaces_project_import_key" ON "spaces" USING btree ("tenant_id","project_id","import_key") WHERE "spaces"."import_key" is not null;--> statement-breakpoint
CREATE INDEX "spaces_project_idx" ON "spaces" USING btree ("tenant_id","project_id","sort") WHERE "spaces"."deleted_at" is null;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_kind_check" CHECK ("projects"."kind" in ('scenic', 'park', 'hospital', 'government', 'transport', 'commercial', 'school', 'museum', 'other'));--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_languages_check" CHECK (cardinality("projects"."languages") >= 1);--> statement-breakpoint


-- ===== 以下为手写部分：触发器、行级安全（RLS）、授权。drizzle-kit 不生成，修改 schema 后需人工同步 =====

CREATE TRIGGER assets_set_updated_at BEFORE UPDATE ON "assets" FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER spaces_set_updated_at BEFORE UPDATE ON "spaces" FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER poi_types_set_updated_at BEFORE UPDATE ON "poi_types" FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER pois_set_updated_at BEFORE UPDATE ON "pois" FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER routes_set_updated_at BEFORE UPDATE ON "routes" FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER devices_set_updated_at BEFORE UPDATE ON "devices" FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint

-- RLS：与 0001 相同的租户隔离策略（ENABLE + FORCE，USING 与 WITH CHECK 同式）
ALTER TABLE "assets" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "assets" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "assets"
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());
--> statement-breakpoint
ALTER TABLE "spaces" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "spaces" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "spaces"
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());
--> statement-breakpoint
ALTER TABLE "poi_types" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "poi_types" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "poi_types"
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());
--> statement-breakpoint
ALTER TABLE "pois" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "pois" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "pois"
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());
--> statement-breakpoint
ALTER TABLE "routes" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "routes" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "routes"
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());
--> statement-breakpoint
ALTER TABLE "devices" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "devices" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "devices"
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());
--> statement-breakpoint

-- 授权：应用角色只有增删改查，没有 TRUNCATE、没有 DDL；投递角色看不到这些业务表
GRANT SELECT, INSERT, UPDATE, DELETE ON "assets" TO zhijing_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "spaces" TO zhijing_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "poi_types" TO zhijing_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "pois" TO zhijing_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "routes" TO zhijing_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "devices" TO zhijing_app;
