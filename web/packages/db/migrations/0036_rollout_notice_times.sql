-- 0036（B3-5 下发即通知）：下发与每台设备都记「什么时候送达、什么时候通知到」。
-- rollouts.notice_sent_at：下发开始提示（rollout.notice）发给全部目标的时刻，保证同一批只发一次；
-- rollout_targets.delivered_at：指令送进网关会话（终端可收）的时刻，未送达多为离线；
-- rollout_targets.notified_at：终端确认收到的时刻（received 回执或 rollout_notice_shown 事件）；
-- rollout_targets.notice_shown_at：新 App 回「更新提示已显示」的时刻（旧 App 不回，一直为 null）。
ALTER TABLE "rollouts" ADD COLUMN "notice_sent_at" timestamptz;
ALTER TABLE "rollout_targets" ADD COLUMN "delivered_at" timestamptz;
ALTER TABLE "rollout_targets" ADD COLUMN "notified_at" timestamptz;
ALTER TABLE "rollout_targets" ADD COLUMN "notice_shown_at" timestamptz;
