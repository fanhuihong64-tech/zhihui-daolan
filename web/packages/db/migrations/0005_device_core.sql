CREATE TABLE "activation_codes" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"slot_id" uuid NOT NULL,
	"code_hash" text NOT NULL,
	"hint" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"used_by_device_id" uuid,
	"voided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid
);
--> statement-breakpoint
CREATE TABLE "device_commands" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"device_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"params" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"expires_at" timestamp with time zone NOT NULL,
	"delivered_at" timestamp with time zone,
	"acknowledged_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"attempts" integer DEFAULT 0 NOT NULL,
	"result" jsonb,
	"error" jsonb,
	CONSTRAINT "device_commands_status_check" CHECK ("device_commands"."status" in ('queued', 'delivered', 'acknowledged', 'succeeded', 'failed', 'rejected', 'expired', 'cancelled'))
);
--> statement-breakpoint
CREATE TABLE "device_credentials" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"device_id" uuid NOT NULL,
	"algorithm" text DEFAULT 'ES256' NOT NULL,
	"public_key" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"issued_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "device_credentials_status_check" CHECK ("device_credentials"."status" in ('active', 'rotated', 'revoked'))
);
--> statement-breakpoint
CREATE TABLE "device_heartbeats" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"device_id" uuid NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"payload" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "device_registrations" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"fingerprint" text NOT NULL,
	"hardware" jsonb NOT NULL,
	"public_key" text NOT NULL,
	"key_algorithm" text DEFAULT 'ES256' NOT NULL,
	"device_code_hash" text NOT NULL,
	"poll_token_hash" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"ip_address" text,
	"activated_at" timestamp with time zone,
	"activated_tenant_id" uuid,
	"device_id" uuid,
	"activation" jsonb,
	CONSTRAINT "device_registrations_status_check" CHECK ("device_registrations"."status" in ('pending', 'activated', 'expired', 'superseded'))
);
--> statement-breakpoint
CREATE TABLE "device_slots" (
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
	"x" double precision,
	"y" double precision,
	"floor" integer DEFAULT 0 NOT NULL,
	"heading" double precision,
	"orientation" text DEFAULT 'auto' NOT NULL,
	"screen" jsonb,
	"tags" text[] DEFAULT '{}'::text[] NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"created_by" uuid,
	CONSTRAINT "device_slots_name_check" CHECK (char_length("device_slots"."name") between 1 and 100),
	CONSTRAINT "device_slots_position_pair_check" CHECK (("device_slots"."x" is null) = ("device_slots"."y" is null)),
	CONSTRAINT "device_slots_orientation_check" CHECK ("device_slots"."orientation" in ('landscape', 'portrait', 'auto')),
	CONSTRAINT "device_slots_status_check" CHECK ("device_slots"."status" in ('pending', 'active', 'retired'))
);
--> statement-breakpoint
ALTER TABLE "devices" ADD COLUMN "slot_id" uuid;--> statement-breakpoint
ALTER TABLE "devices" ADD COLUMN "registration_id" uuid;--> statement-breakpoint
ALTER TABLE "devices" ADD COLUMN "hardware_fingerprint" text;--> statement-breakpoint
ALTER TABLE "devices" ADD COLUMN "mac_address" text;--> statement-breakpoint
ALTER TABLE "devices" ADD COLUMN "lifecycle" text DEFAULT 'active' NOT NULL;--> statement-breakpoint
ALTER TABLE "devices" ADD COLUMN "activated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "devices" ADD COLUMN "retired_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "devices" ADD COLUMN "last_disconnected_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "devices" ADD COLUMN "health" text DEFAULT 'unknown' NOT NULL;--> statement-breakpoint
ALTER TABLE "devices" ADD COLUMN "health_issues" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "devices" ADD COLUMN "telemetry" jsonb;--> statement-breakpoint
ALTER TABLE "activation_codes" ADD CONSTRAINT "activation_codes_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activation_codes" ADD CONSTRAINT "activation_codes_slot_id_device_slots_id_fk" FOREIGN KEY ("slot_id") REFERENCES "public"."device_slots"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "device_commands" ADD CONSTRAINT "device_commands_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "device_commands" ADD CONSTRAINT "device_commands_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "device_credentials" ADD CONSTRAINT "device_credentials_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "device_credentials" ADD CONSTRAINT "device_credentials_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "device_heartbeats" ADD CONSTRAINT "device_heartbeats_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "device_heartbeats" ADD CONSTRAINT "device_heartbeats_device_id_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."devices"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "device_registrations" ADD CONSTRAINT "device_registrations_activated_tenant_id_tenants_id_fk" FOREIGN KEY ("activated_tenant_id") REFERENCES "public"."tenants"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "device_slots" ADD CONSTRAINT "device_slots_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "device_slots" ADD CONSTRAINT "device_slots_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "device_slots" ADD CONSTRAINT "device_slots_space_id_spaces_id_fk" FOREIGN KEY ("space_id") REFERENCES "public"."spaces"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "activation_codes_hash_key" ON "activation_codes" USING btree ("code_hash");--> statement-breakpoint
CREATE INDEX "activation_codes_slot_live_idx" ON "activation_codes" USING btree ("tenant_id","slot_id") WHERE "activation_codes"."used_at" is null and "activation_codes"."voided_at" is null;--> statement-breakpoint
CREATE INDEX "device_commands_device_idx" ON "device_commands" USING btree ("tenant_id","device_id","id");--> statement-breakpoint
CREATE INDEX "device_commands_open_idx" ON "device_commands" USING btree ("device_id","id") WHERE "device_commands"."status" in ('queued', 'delivered', 'acknowledged');--> statement-breakpoint
CREATE INDEX "device_commands_expiry_idx" ON "device_commands" USING btree ("expires_at") WHERE "device_commands"."status" in ('queued', 'delivered', 'acknowledged');--> statement-breakpoint
CREATE INDEX "device_credentials_device_idx" ON "device_credentials" USING btree ("tenant_id","device_id");--> statement-breakpoint
CREATE INDEX "device_heartbeats_device_idx" ON "device_heartbeats" USING btree ("tenant_id","device_id","received_at");--> statement-breakpoint
CREATE INDEX "device_heartbeats_time_brin" ON "device_heartbeats" USING brin ("received_at");--> statement-breakpoint
CREATE UNIQUE INDEX "device_registrations_code_key" ON "device_registrations" USING btree ("device_code_hash") WHERE "device_registrations"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "device_registrations_fingerprint_idx" ON "device_registrations" USING btree ("fingerprint","created_at");--> statement-breakpoint
CREATE INDEX "device_slots_project_idx" ON "device_slots" USING btree ("tenant_id","project_id","id") WHERE "device_slots"."deleted_at" is null;--> statement-breakpoint
ALTER TABLE "devices" ADD CONSTRAINT "devices_slot_id_device_slots_id_fk" FOREIGN KEY ("slot_id") REFERENCES "public"."device_slots"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "devices_slot_active_key" ON "devices" USING btree ("slot_id") WHERE "devices"."lifecycle" = 'active' and "devices"."slot_id" is not null and "devices"."deleted_at" is null;--> statement-breakpoint
ALTER TABLE "devices" ADD CONSTRAINT "devices_lifecycle_check" CHECK ("devices"."lifecycle" in ('active', 'retired'));--> statement-breakpoint
ALTER TABLE "devices" ADD CONSTRAINT "devices_health_check" CHECK ("devices"."health" in ('unknown', 'ok', 'warning', 'critical'));

-- ===== 以下为手写部分：触发器、行级安全（RLS）、跨租户查找函数、授权。drizzle-kit 不生成 =====

CREATE TRIGGER device_slots_set_updated_at BEFORE UPDATE ON "device_slots" FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
CREATE TRIGGER device_registrations_set_updated_at BEFORE UPDATE ON "device_registrations" FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint

-- RLS：与其他业务表相同的租户隔离（ENABLE + FORCE，USING 与 WITH CHECK 同式）。
-- device_registrations 是匿名期全局表（终端还不属于任何租户），不启用 RLS，只有 api 读写。
ALTER TABLE "device_slots" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "device_slots" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "device_slots"
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());
--> statement-breakpoint
ALTER TABLE "activation_codes" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "activation_codes" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "activation_codes"
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());
--> statement-breakpoint
ALTER TABLE "device_credentials" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "device_credentials" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "device_credentials"
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());
--> statement-breakpoint
ALTER TABLE "device_commands" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "device_commands" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "device_commands"
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());
--> statement-breakpoint
ALTER TABLE "device_heartbeats" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "device_heartbeats" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "device_heartbeats"
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());
--> statement-breakpoint

-- 跨租户查找（ADR-005 补充）：终端输入激活码、终端换令牌时还不知道租户，只能先按摘要 / 凭据 ID 定位租户，
-- 之后的读写全部回到该租户的 RLS 内。函数只返回定位所需的最少字段。
CREATE FUNCTION app_find_activation_code(p_code_hash text)
  RETURNS TABLE (id uuid, tenant_id uuid, slot_id uuid, expires_at timestamptz, used_at timestamptz, voided_at timestamptz)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT c.id, c.tenant_id, c.slot_id, c.expires_at, c.used_at, c.voided_at
  FROM activation_codes c
  WHERE c.code_hash = p_code_hash
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app_find_activation_code(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_find_activation_code(text) TO zhijing_app;
--> statement-breakpoint
CREATE FUNCTION app_device_credential(p_credential_id uuid)
  RETURNS TABLE (tenant_id uuid, device_id uuid, project_id uuid, slot_id uuid, algorithm text, public_key text, status text, lifecycle text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT c.tenant_id, c.device_id, d.project_id, d.slot_id, c.algorithm, c.public_key, c.status, d.lifecycle
  FROM device_credentials c
  JOIN devices d ON d.id = c.device_id AND d.tenant_id = c.tenant_id
  WHERE c.id = p_credential_id AND d.deleted_at IS NULL
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app_device_credential(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_device_credential(uuid) TO zhijing_app;
--> statement-breakpoint

-- 许可证设备额度按整套部署计（可能有多个租户），只返回一个数。
CREATE FUNCTION app_active_device_count()
  RETURNS bigint
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT count(*) FROM devices WHERE lifecycle = 'active' AND slot_id IS NOT NULL AND deleted_at IS NULL
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app_active_device_count() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_active_device_count() TO zhijing_app;
--> statement-breakpoint

-- 授权：应用角色增删改查；心跳快照与激活码不更新以外的字段由仓储保证
GRANT SELECT, INSERT, UPDATE, DELETE ON "device_registrations" TO zhijing_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "device_slots" TO zhijing_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "activation_codes" TO zhijing_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "device_credentials" TO zhijing_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "device_commands" TO zhijing_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "device_heartbeats" TO zhijing_app;

