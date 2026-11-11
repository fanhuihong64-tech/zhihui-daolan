-- 回退 0029：删掉期望/实际配置三列（数据随列丢弃，回退后配置状态功能整体下线）。
ALTER TABLE "devices" DROP COLUMN "applied_config";--> statement-breakpoint
ALTER TABLE "devices" DROP COLUMN "desired_config";--> statement-breakpoint
ALTER TABLE "device_slots" DROP COLUMN "desired_config";
