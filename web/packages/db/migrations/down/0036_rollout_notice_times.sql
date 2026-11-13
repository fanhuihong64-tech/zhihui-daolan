-- 回退 0036：删掉下发与设备侧的送达/通知时间。
ALTER TABLE "rollout_targets" DROP COLUMN "notice_shown_at";
ALTER TABLE "rollout_targets" DROP COLUMN "notified_at";
ALTER TABLE "rollout_targets" DROP COLUMN "delivered_at";
ALTER TABLE "rollouts" DROP COLUMN "notice_sent_at";
