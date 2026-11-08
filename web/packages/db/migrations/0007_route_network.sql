CREATE TABLE "route_edges" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"network_id" uuid NOT NULL,
	"from_node" uuid NOT NULL,
	"to_node" uuid NOT NULL,
	"kind" text DEFAULT 'walkway' NOT NULL,
	"accessible" boolean DEFAULT true NOT NULL,
	"oneway" boolean DEFAULT false NOT NULL,
	"length_px" double precision NOT NULL,
	"length_m" double precision,
	"open_from" text,
	"open_to" text,
	CONSTRAINT "route_edges_kind_check" CHECK ("route_edges"."kind" in ('walkway', 'road', 'stairs', 'ramp')),
	CONSTRAINT "route_edges_distinct_check" CHECK ("route_edges"."from_node" <> "route_edges"."to_node"),
	CONSTRAINT "route_edges_stairs_check" CHECK ("route_edges"."kind" <> 'stairs' or not "route_edges"."accessible"),
	CONSTRAINT "route_edges_hours_check" CHECK (("route_edges"."open_from" is null) = ("route_edges"."open_to" is null) and ("route_edges"."open_from" is null or ("route_edges"."open_from" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' and "route_edges"."open_to" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')))
);
--> statement-breakpoint
CREATE TABLE "route_networks" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	"deleted_at" timestamp with time zone,
	"tenant_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"import_key" text,
	"space_id" uuid NOT NULL,
	"meters_per_pixel" double precision,
	"walk_speed" double precision DEFAULT 1.1 NOT NULL,
	"accessible_speed" double precision DEFAULT 0.8 NOT NULL,
	"stairs_penalty" double precision DEFAULT 3 NOT NULL,
	"node_count" integer DEFAULT 0 NOT NULL,
	"edge_count" integer DEFAULT 0 NOT NULL,
	"saved_by" uuid,
	CONSTRAINT "route_networks_mpp_check" CHECK ("route_networks"."meters_per_pixel" is null or "route_networks"."meters_per_pixel" > 0),
	CONSTRAINT "route_networks_speed_check" CHECK ("route_networks"."walk_speed" > 0 and "route_networks"."accessible_speed" > 0 and "route_networks"."stairs_penalty" >= 1)
);
--> statement-breakpoint
CREATE TABLE "route_nodes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"tenant_id" uuid NOT NULL,
	"network_id" uuid NOT NULL,
	"x" double precision NOT NULL,
	"y" double precision NOT NULL,
	"lng" double precision,
	"lat" double precision,
	"poi_id" uuid,
	"slot_id" uuid
);
--> statement-breakpoint
ALTER TABLE "pois" ADD COLUMN "label_visible" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "route_edges" ADD CONSTRAINT "route_edges_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "route_edges" ADD CONSTRAINT "route_edges_network_id_route_networks_id_fk" FOREIGN KEY ("network_id") REFERENCES "public"."route_networks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "route_edges" ADD CONSTRAINT "route_edges_from_node_route_nodes_id_fk" FOREIGN KEY ("from_node") REFERENCES "public"."route_nodes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "route_edges" ADD CONSTRAINT "route_edges_to_node_route_nodes_id_fk" FOREIGN KEY ("to_node") REFERENCES "public"."route_nodes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "route_networks" ADD CONSTRAINT "route_networks_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "route_networks" ADD CONSTRAINT "route_networks_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "route_networks" ADD CONSTRAINT "route_networks_space_id_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "public"."spaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "route_nodes" ADD CONSTRAINT "route_nodes_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "route_nodes" ADD CONSTRAINT "route_nodes_network_id_route_networks_id_fk" FOREIGN KEY ("network_id") REFERENCES "public"."route_networks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "route_nodes" ADD CONSTRAINT "route_nodes_poi_id_pois_id_fk" FOREIGN KEY ("poi_id") REFERENCES "public"."pois"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "route_edges_network_idx" ON "route_edges" USING btree ("network_id");--> statement-breakpoint
CREATE UNIQUE INDEX "route_networks_space_key" ON "route_networks" USING btree ("space_id");--> statement-breakpoint
CREATE INDEX "route_networks_tenant_idx" ON "route_networks" USING btree ("tenant_id","project_id");--> statement-breakpoint
CREATE INDEX "route_nodes_network_idx" ON "route_nodes" USING btree ("network_id");--> statement-breakpoint
CREATE UNIQUE INDEX "route_nodes_poi_key" ON "route_nodes" USING btree ("network_id","poi_id") WHERE "route_nodes"."poi_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "route_nodes_slot_key" ON "route_nodes" USING btree ("network_id","slot_id") WHERE "route_nodes"."slot_id" is not null;

-- ===== 以下为手写部分：触发器、行级安全（RLS）、授权。drizzle-kit 不生成，修改 schema 后需人工同步 =====

CREATE TRIGGER route_networks_set_updated_at BEFORE UPDATE ON "route_networks" FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
ALTER TABLE "route_networks" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "route_networks" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "route_networks"
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());
--> statement-breakpoint
ALTER TABLE "route_nodes" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "route_nodes" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "route_nodes"
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());
--> statement-breakpoint
ALTER TABLE "route_edges" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "route_edges" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "route_edges"
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "route_networks", "route_nodes", "route_edges" TO zhijing_app;
