-- 0049：激活码区分短码（6 位）与长码（12 位）。
-- 两种码要能并存：后台发短码只作废该设备位未用的旧短码，印在标签上的长码保持有效；
-- 发长码仍沿用「重发即作废」，作废该设备位所有未用旧码（长码和短码）。
-- 已有行全部是长码，默认值 'long' 正好把历史数据归位，不需要回填。
ALTER TABLE activation_codes
  ADD COLUMN format text NOT NULL DEFAULT 'long',
  ADD CONSTRAINT activation_codes_format_check CHECK (format IN ('long', 'short'));
