-- 存量项目补种预置点位类型（R17）：0025 之前建的项目没有随项目种下的 13 个预置类型，
-- 这里对所有未软删项目补齐缺失的预置类型；同名（name.zh 相同、未软删）已存在的不覆盖、不重复种。
INSERT INTO "poi_types" ("tenant_id", "project_id", "name", "icon_key", "sort")
SELECT p."tenant_id", p."id", preset."name", preset."icon_key", preset."sort"
FROM "projects" p
CROSS JOIN (
  VALUES
    ('{"zh": "景点"}'::jsonb, 'ic_poi_scenic', 10),
    ('{"zh": "展馆"}'::jsonb, 'ic_poi_exhibition', 20),
    ('{"zh": "纪念馆"}'::jsonb, 'ic_poi_memorial', 30),
    ('{"zh": "游客中心"}'::jsonb, 'ic_poi_visitor_center', 40),
    ('{"zh": "售票处"}'::jsonb, 'ic_poi_ticket', 50),
    ('{"zh": "卫生间"}'::jsonb, 'ic_poi_toilet', 60),
    ('{"zh": "停车场"}'::jsonb, 'ic_poi_parking', 70),
    ('{"zh": "出入口"}'::jsonb, 'ic_poi_entrance', 80),
    ('{"zh": "餐饮"}'::jsonb, 'ic_poi_food', 90),
    ('{"zh": "购物"}'::jsonb, 'ic_poi_shop', 100),
    ('{"zh": "医务室"}'::jsonb, 'ic_poi_medical', 110),
    ('{"zh": "休息区"}'::jsonb, 'ic_poi_rest', 120),
    ('{"zh": "观景台"}'::jsonb, 'ic_poi_viewpoint', 130)
) AS preset("name", "icon_key", "sort")
WHERE p."deleted_at" IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM "poi_types" t
    WHERE t."project_id" = p."id"
      AND t."deleted_at" IS NULL
      AND t."name" ->> 'zh' = preset."name" ->> 'zh'
  );
