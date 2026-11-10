-- 0029（第七件·配置期望/实际分离）：设备位与设备加期望配置、设备加实际配置。
-- 期望配置（音量/亮度/定时开关机）以设备位为主人——换机不换配置、新设备激活即继承；
-- 无设备位的老设备用 devices.desired_config。applied_config 是最近已知实际值
-- （指令回执回写 + 心跳折入），供后台算 configStatus（已生效/同步中/失败）。
ALTER TABLE "device_slots" ADD COLUMN "desired_config" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "devices" ADD COLUMN "desired_config" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "devices" ADD COLUMN "applied_config" jsonb DEFAULT '{}'::jsonb NOT NULL;
