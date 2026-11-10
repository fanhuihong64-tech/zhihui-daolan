-- 回退 0026：只删预置名且没有任何点位引用的类型（有引用的保留，避免把点位的 type_id 掏空）；
-- 重新升级时 0026 会按缺失再补齐。
DELETE FROM "poi_types" t
WHERE t."name" ->> 'zh' IN (
    '景点', '展馆', '纪念馆', '游客中心', '售票处', '卫生间', '停车场',
    '出入口', '餐饮', '购物', '医务室', '休息区', '观景台'
  )
  AND NOT EXISTS (SELECT 1 FROM "pois" p WHERE p."type_id" = t."id");
