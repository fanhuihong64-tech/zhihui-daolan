-- 回退 0007：删除路网三张表（策略、索引、外键、触发器随表删除）与点位的 label_visible 列。边引用节点，节点与边引用路网，按此顺序删。
DROP TABLE IF EXISTS "route_edges";
--> statement-breakpoint
DROP TABLE IF EXISTS "route_nodes";
--> statement-breakpoint
DROP TABLE IF EXISTS "route_networks";
--> statement-breakpoint
ALTER TABLE "pois" DROP COLUMN IF EXISTS "label_visible";
