-- 0015 平台层与项目层（后台第二版，手写）：
--   1. 平台目录（全局表，不带 tenant_id）：设备类型 device_types、平台设置 platform_settings、终端模板库 platform_templates。
--      人人可读；只有「当前事务租户是平台方」时可写（app_current_tenant_is_platform()）。
--   2. 项目加「简称」与「本项目隐藏的设备类型」；设备位加设备类型（已有设备位迁为「导览屏」）。
--   3. 账号记住上次使用的单位（登录落地用）。
--   4. 平台跨客户汇总：一组 SECURITY DEFINER 函数，只在平台方租户的事务里返回数据（ADR-008）。

CREATE FUNCTION app_current_tenant_is_platform() RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM tenants
    WHERE id = app_current_tenant_id() AND kind = 'platform' AND status = 'active' AND deleted_at IS NULL
  )
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app_current_tenant_is_platform() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_current_tenant_is_platform() TO zhijing_app;
--> statement-breakpoint

-- ===== 设备类型 =====
CREATE TABLE "device_types" (
  "id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "version" integer DEFAULT 0 NOT NULL,
  "key" text NOT NULL,
  "name" text NOT NULL,
  "description" text DEFAULT '' NOT NULL,
  "preset" boolean DEFAULT false NOT NULL,
  "screen" jsonb NOT NULL,
  "orientation" text DEFAULT 'portrait' NOT NULL,
  "template_id" text,
  "status" text DEFAULT 'active' NOT NULL,
  "sort" integer DEFAULT 0 NOT NULL,
  CONSTRAINT "device_types_name_check" CHECK (char_length("name") between 1 and 20),
  CONSTRAINT "device_types_key_check" CHECK ("key" ~ '^[a-z][a-z0-9-]{1,39}$'),
  CONSTRAINT "device_types_orientation_check" CHECK ("orientation" in ('landscape', 'portrait')),
  CONSTRAINT "device_types_status_check" CHECK ("status" in ('active', 'disabled'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "device_types_key_key" ON "device_types" USING btree ("key");
--> statement-breakpoint
CREATE UNIQUE INDEX "device_types_name_key" ON "device_types" USING btree ("name");
--> statement-breakpoint
CREATE TRIGGER device_types_set_updated_at BEFORE UPDATE ON "device_types" FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
ALTER TABLE "device_types" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "device_types" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY catalog_read ON "device_types" FOR SELECT USING (true);
--> statement-breakpoint
CREATE POLICY platform_insert ON "device_types" FOR INSERT WITH CHECK (app_current_tenant_is_platform());
--> statement-breakpoint
CREATE POLICY platform_update ON "device_types" FOR UPDATE
  USING (app_current_tenant_is_platform()) WITH CHECK (app_current_tenant_is_platform());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "device_types" TO zhijing_app;
--> statement-breakpoint
INSERT INTO "device_types" ("key", "name", "description", "preset", "screen", "orientation", "template_id", "sort") VALUES
  ('guide', '导览屏', '室外或大厅立式导览，地图与讲解', true,
   '{"widthPx":1080,"heightPx":1920,"densityDpi":null,"diagonalInches":55}', 'portrait', 'map-dark', 10),
  ('signage', '信息发布屏', '通知、宣传与日程轮播', true,
   '{"widthPx":1920,"heightPx":1080,"densityDpi":null,"diagonalInches":55}', 'landscape', 'day-light', 20),
  ('kiosk', '互动查询机', '桌面或立式触摸查询', true,
   '{"widthPx":1080,"heightPx":1920,"densityDpi":null,"diagonalInches":43}', 'portrait', 'list-park', 30),
  ('doorplate', '电子门牌', '房间门口的小屏，显示名称与状态', true,
   '{"widthPx":1280,"heightPx":800,"densityDpi":null,"diagonalInches":10.1}', 'landscape', 'day-light', 40);
--> statement-breakpoint

-- ===== 平台设置（键值）=====
CREATE TABLE "platform_settings" (
  "key" text PRIMARY KEY NOT NULL,
  "value" jsonb NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "version" integer DEFAULT 0 NOT NULL,
  CONSTRAINT "platform_settings_key_check" CHECK ("key" ~ '^[a-z][a-z0-9_.]{1,63}$')
);
--> statement-breakpoint
CREATE TRIGGER platform_settings_set_updated_at BEFORE UPDATE ON "platform_settings" FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
ALTER TABLE "platform_settings" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "platform_settings" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY catalog_read ON "platform_settings" FOR SELECT USING (true);
--> statement-breakpoint
CREATE POLICY platform_insert ON "platform_settings" FOR INSERT WITH CHECK (app_current_tenant_is_platform());
--> statement-breakpoint
CREATE POLICY platform_update ON "platform_settings" FOR UPDATE
  USING (app_current_tenant_is_platform()) WITH CHECK (app_current_tenant_is_platform());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "platform_settings" TO zhijing_app;
--> statement-breakpoint
INSERT INTO "platform_settings" ("key", "value") VALUES
  ('device.naming', '{"pattern":"{项目简称}-{位置}-{类型}-{序号}"}');
--> statement-breakpoint

-- ===== 终端模板库（平台自建模板：基于一个内置模板 + 覆盖项）=====
CREATE TABLE "platform_templates" (
  "id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "version" integer DEFAULT 0 NOT NULL,
  "name" text NOT NULL,
  "description" text DEFAULT '' NOT NULL,
  "base_template_id" text NOT NULL,
  "patch" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "status" text DEFAULT 'active' NOT NULL,
  "created_by" uuid,
  CONSTRAINT "platform_templates_name_check" CHECK (char_length("name") between 1 and 40),
  CONSTRAINT "platform_templates_base_check" CHECK ("base_template_id" in ('map-dark', 'day-light', 'large-access', 'list-park')),
  CONSTRAINT "platform_templates_status_check" CHECK ("status" in ('active', 'disabled'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "platform_templates_name_key" ON "platform_templates" USING btree ("name");
--> statement-breakpoint
CREATE TRIGGER platform_templates_set_updated_at BEFORE UPDATE ON "platform_templates" FOR EACH ROW EXECUTE FUNCTION set_updated_at();
--> statement-breakpoint
ALTER TABLE "platform_templates" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "platform_templates" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY catalog_read ON "platform_templates" FOR SELECT USING (true);
--> statement-breakpoint
CREATE POLICY platform_insert ON "platform_templates" FOR INSERT WITH CHECK (app_current_tenant_is_platform());
--> statement-breakpoint
CREATE POLICY platform_update ON "platform_templates" FOR UPDATE
  USING (app_current_tenant_is_platform()) WITH CHECK (app_current_tenant_is_platform());
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "platform_templates" TO zhijing_app;
--> statement-breakpoint

-- ===== 项目：简称、隐藏的设备类型 =====
ALTER TABLE "projects" ADD COLUMN "short_name" text;
--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "hidden_device_types" uuid[] DEFAULT '{}'::uuid[] NOT NULL;
--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_short_name_check" CHECK ("short_name" is null or char_length("short_name") between 1 and 12);
--> statement-breakpoint

-- ===== 设备位：设备类型（不填时由触发器补成「导览屏」，老代码与导入工具不用改）=====
ALTER TABLE "device_slots" ADD COLUMN "device_type_id" uuid;
--> statement-breakpoint
UPDATE "device_slots" SET "device_type_id" = (SELECT id FROM device_types WHERE key = 'guide');
--> statement-breakpoint
ALTER TABLE "device_slots" ALTER COLUMN "device_type_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "device_slots" ADD CONSTRAINT "device_slots_device_type_id_device_types_id_fk" FOREIGN KEY ("device_type_id") REFERENCES "public"."device_types"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "device_slots_type_idx" ON "device_slots" USING btree ("tenant_id", "device_type_id");
--> statement-breakpoint
CREATE FUNCTION device_slots_default_type() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.device_type_id IS NULL THEN
    NEW.device_type_id := (SELECT id FROM device_types WHERE key = 'guide');
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER device_slots_default_type BEFORE INSERT ON "device_slots" FOR EACH ROW EXECUTE FUNCTION device_slots_default_type();
--> statement-breakpoint

-- ===== 账号：上次使用的单位 =====
ALTER TABLE "users" ADD COLUMN "last_tenant_id" uuid;
--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_last_tenant_id_tenants_id_fk" FOREIGN KEY ("last_tenant_id") REFERENCES "public"."tenants"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint

-- ===== 平台方身份：账号在平台方租户里的有效角色（登录落地与代客户进入项目用）=====
CREATE FUNCTION app_user_platform_role(p_user_id uuid)
  RETURNS TABLE (tenant_id uuid, role_key text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT t.id, m.role_key
  FROM memberships m
  JOIN tenants t ON t.id = m.tenant_id
  WHERE m.user_id = p_user_id
    AND m.status IN ('active', 'invited')
    AND m.deleted_at IS NULL
    AND t.kind = 'platform'
    AND t.status = 'active'
    AND t.deleted_at IS NULL
  ORDER BY t.id
  LIMIT 1
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app_user_platform_role(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_user_platform_role(uuid) TO zhijing_app;
--> statement-breakpoint

-- 平台方代客户进入某个客户单位：读这个单位的名称与套餐（客户事务里 RLS 只放行当前租户，进入前要先确认它存在）
CREATE FUNCTION app_platform_tenant(p_tenant_id uuid)
  RETURNS TABLE (id uuid, name text, kind text, features text[])
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT app_current_tenant_is_platform() THEN
    RAISE EXCEPTION 'platform tenant required' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY SELECT t.id, t.name, t.kind, t.features FROM tenants t
    WHERE t.id = p_tenant_id AND t.status = 'active' AND t.deleted_at IS NULL;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app_platform_tenant(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_platform_tenant(uuid) TO zhijing_app;
--> statement-breakpoint

-- ===== 平台跨客户汇总（ADR-008）：函数体内先校验当前事务租户是平台方，否则拒绝 =====
CREATE FUNCTION app_platform_customers()
  RETURNS TABLE (
    id uuid, name text, slug text, status text, features text[], created_at timestamptz,
    projects bigint, slots bigint, devices bigint, devices_online bigint, members bigint, admin_label text
  )
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT app_current_tenant_is_platform() THEN
    RAISE EXCEPTION 'platform tenant required' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT t.id, t.name, t.slug, t.status, t.features, t.created_at,
    (SELECT count(*) FROM projects p WHERE p.tenant_id = t.id AND p.deleted_at IS NULL),
    (SELECT count(*) FROM device_slots s WHERE s.tenant_id = t.id AND s.deleted_at IS NULL AND s.status <> 'retired'),
    (SELECT count(*) FROM devices d WHERE d.tenant_id = t.id AND d.deleted_at IS NULL AND d.lifecycle = 'active'),
    (SELECT count(*) FROM devices d WHERE d.tenant_id = t.id AND d.deleted_at IS NULL AND d.lifecycle = 'active'
       AND d.last_seen_at > now() - interval '300 seconds'),
    (SELECT count(*) FROM memberships m WHERE m.tenant_id = t.id AND m.deleted_at IS NULL AND m.status <> 'disabled'),
    (SELECT coalesce(u.phone, u.email) FROM memberships m JOIN users u ON u.id = m.user_id
       WHERE m.tenant_id = t.id AND m.role_key = 'tenant.admin' AND m.deleted_at IS NULL ORDER BY m.id LIMIT 1)
  FROM tenants t
  WHERE t.kind = 'customer' AND t.deleted_at IS NULL
  ORDER BY t.created_at;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app_platform_customers() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_platform_customers() TO zhijing_app;
--> statement-breakpoint

CREATE FUNCTION app_platform_projects()
  RETURNS TABLE (
    id uuid, tenant_id uuid, tenant_name text, name text, code text, short_name text, status text, kind text,
    pois bigint, slots bigint, devices bigint, devices_online bigint, last_release_at timestamptz,
    content_changed_at timestamptz, updated_at timestamptz
  )
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT app_current_tenant_is_platform() THEN
    RAISE EXCEPTION 'platform tenant required' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT p.id, p.tenant_id, t.name, p.name, p.code, p.short_name, p.status, p.kind,
    (SELECT count(*) FROM pois x WHERE x.project_id = p.id AND x.deleted_at IS NULL),
    (SELECT count(*) FROM device_slots s WHERE s.project_id = p.id AND s.deleted_at IS NULL AND s.status <> 'retired'),
    (SELECT count(*) FROM devices d WHERE d.project_id = p.id AND d.deleted_at IS NULL AND d.lifecycle = 'active'),
    (SELECT count(*) FROM devices d WHERE d.project_id = p.id AND d.deleted_at IS NULL AND d.lifecycle = 'active'
       AND d.last_seen_at > now() - interval '300 seconds'),
    (SELECT max(r.created_at) FROM releases r WHERE r.project_id = p.id AND r.status = 'ready'),
    greatest(
      (SELECT max(x.updated_at) FROM pois x WHERE x.project_id = p.id),
      (SELECT max(pt.updated_at) FROM poi_texts pt JOIN pois x ON x.id = pt.poi_id WHERE x.project_id = p.id)
    ),
    p.updated_at
  FROM projects p JOIN tenants t ON t.id = p.tenant_id
  WHERE p.deleted_at IS NULL AND t.deleted_at IS NULL AND t.kind = 'customer'
  ORDER BY t.created_at, p.created_at;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app_platform_projects() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_platform_projects() TO zhijing_app;
--> statement-breakpoint

CREATE FUNCTION app_platform_devices(p_limit integer)
  RETURNS TABLE (
    id uuid, tenant_id uuid, tenant_name text, project_id uuid, project_name text, name text,
    slot_name text, device_type_name text, last_seen_at timestamptz, health text,
    software_version text, content_version text
  )
  LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT app_current_tenant_is_platform() THEN
    RAISE EXCEPTION 'platform tenant required' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY
  SELECT d.id, d.tenant_id, t.name, d.project_id, p.name, d.name, s.name, dt.name,
    d.last_seen_at, d.health, d.software_version, d.content_version
  FROM devices d
  JOIN tenants t ON t.id = d.tenant_id
  JOIN projects p ON p.id = d.project_id
  LEFT JOIN device_slots s ON s.id = d.slot_id
  LEFT JOIN device_types dt ON dt.id = s.device_type_id
  WHERE d.deleted_at IS NULL AND d.lifecycle = 'active' AND t.deleted_at IS NULL
  ORDER BY (d.last_seen_at > now() - interval '300 seconds') NULLS FIRST, d.last_seen_at DESC NULLS LAST, d.id
  LIMIT least(greatest(p_limit, 1), 1000);
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app_platform_devices(integer) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_platform_devices(integer) TO zhijing_app;
--> statement-breakpoint

-- 平台方开通客户：建客户租户（应用账号对 tenants 只有 SELECT，开户只能走这个函数）
CREATE FUNCTION app_platform_create_customer(p_name text, p_slug text, p_features text[])
  RETURNS uuid
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_id uuid;
BEGIN
  IF NOT app_current_tenant_is_platform() THEN
    RAISE EXCEPTION 'platform tenant required' USING ERRCODE = '42501';
  END IF;
  INSERT INTO tenants (name, slug, kind, features) VALUES (p_name, p_slug, 'customer', p_features)
    RETURNING tenants.id INTO v_id;
  RETURN v_id;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app_platform_create_customer(text, text, text[]) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_platform_create_customer(text, text, text[]) TO zhijing_app;
