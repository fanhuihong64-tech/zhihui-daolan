-- 0032（B1+B2 返工 R3）：设备凭据墓碑。删设备会物理删除凭据行，离线终端之后
-- 换令牌只能得到 DEVICE_AUTH_FAILED，会无限退避重试、永远回不到激活页。
-- deleteDevice 在同一事务里把被删设备的全部凭据写入墓碑；换令牌/轮换在查不到
-- 有效凭据时用墓碑公钥验签，通过才回 DEVICE_CREDENTIAL_REVOKED（终端据此清
-- 凭据回激活页）；验签失败照旧 AUTH_FAILED，不成枚举入口。墓碑保留 90 天，
-- 由定时清理（maintenance 队列的 purgeExpiredCredentialTombstones）删除。
CREATE TABLE "device_credential_tombstones" (
  "credential_id" uuid PRIMARY KEY,
  "device_id" uuid NOT NULL,
  "tenant_id" uuid NOT NULL,
  "algorithm" text NOT NULL,
  "public_key" text NOT NULL,
  "deleted_at" timestamptz NOT NULL
);
--> statement-breakpoint
CREATE INDEX "device_credential_tombstones_deleted_idx" ON "device_credential_tombstones" ("deleted_at");
--> statement-breakpoint
ALTER TABLE "device_credential_tombstones" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "device_credential_tombstones" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON "device_credential_tombstones"
  USING (tenant_id = app_current_tenant_id())
  WITH CHECK (tenant_id = app_current_tenant_id());
--> statement-breakpoint
-- 跨租户查找：终端换令牌时还不知道租户，与 app_device_credential 同口径走 security definer，只返回验签所需最少字段。
CREATE FUNCTION app_device_credential_tombstone(p_credential_id uuid)
  RETURNS TABLE (device_id uuid, tenant_id uuid, algorithm text, public_key text)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT t.device_id, t.tenant_id, t.algorithm, t.public_key
  FROM device_credential_tombstones t
  WHERE t.credential_id = p_credential_id
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app_device_credential_tombstone(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_device_credential_tombstone(uuid) TO zhijing_app;
--> statement-breakpoint
-- 授权：应用角色在删设备事务里写入、租户内读取；清理任务走 relay 角色删除过期行。
GRANT SELECT, INSERT, UPDATE, DELETE ON "device_credential_tombstones" TO zhijing_app;
--> statement-breakpoint
GRANT DELETE ON "device_credential_tombstones" TO zhijing_relay;
