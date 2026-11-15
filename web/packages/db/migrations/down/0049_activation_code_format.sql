-- 回退 0049：去掉激活码的短码 / 长码标记。历史数据回退后全部按长码处理。
ALTER TABLE activation_codes DROP CONSTRAINT IF EXISTS activation_codes_format_check;
ALTER TABLE activation_codes DROP COLUMN IF EXISTS format;
