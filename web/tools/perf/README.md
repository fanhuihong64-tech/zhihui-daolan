# 后台性能测速工具（tools/perf）

B2-3 的测速口径：**先量后改**，所有优化项在回报里写「改前 → 改后」，数据由这里产出。

## 环境口径（模拟正式机）

- API：单独实例（`apps/api/dist`），`taskset -c 0` 绑 1 核，`NODE_ENV=production`，端口 3100；
- 后台：生产构建 `apps/admin/dist` 单独 preview（4174），`/v1` 代理到 3100 的 API；
- 浏览器：Chromium + CDP 限速——下行 4 Mbps / 上行 3 Mbps / 附加延迟 150 ms（≈Fast 4G + 跨境），CPU 4×降速。

## 用法

```bash
# 在 web/ 下：先装依赖（首次）、构建好 api 与 admin
pnpm install
pnpm --filter @zhijing/api build && pnpm --filter @zhijing/admin build
# 本机 PG/Redis 等服务需已启动（数据用现成的本地库）
cd tools/perf
node measure.ts before          # 结果写 results/before.json 并打印表格
node bundle-report.ts           # 包体分析：chunk 榜、包体积榜、首屏 JS 闭包
```
凭据从环境变量 `PERF_ADMIN_IDENTIFIER` / `PERF_ADMIN_PASSWORD` 读，未设则读 `web/.env` 的 `DEV_ADMIN_*`。

## 量什么

- 登录页首屏：TTFB、FCP、LCP、可交互耗时、请求数、总下载量与 JS/CSS/字体分项；
- 登录后概览首屏：总耗时、请求数、接口数；
- 切页：概览 ↔ 设备 / 空间与点位 / 内容与讲解 / 发布 之间的点击到内容呈现耗时；
- 常用接口：直连 3100 的 API 各跑 7 次取中位/最大，记录响应字节与 `Server-Timing`（若服务端提供）。

注意：测速会额外起一个 API 实例，与本地栈共用数据库/Redis（无状态，短时无碍）；量完自动退出。
