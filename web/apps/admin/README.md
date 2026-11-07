# @zhijing/admin

知径后台（React 19 + Vite + TanStack Router/Query，组件来自 `@zhijing/ui`，从其 dist 导入）。

## 外壳（D8）

所有已登录页面挂在 `src/shell/app-shell.tsx` 的外壳下，未登录统一跳 `/login?next=…`。

| 宽度             | 布局                                                                                             |
| ---------------- | ------------------------------------------------------------------------------------------------ |
| 桌面（≥1280）    | 左侧完整侧栏 + 顶栏面包屑 + 宽搜索框（显示 ⌘K / Ctrl K）                                         |
| 平板（768–1279） | 图标栏（悬停提示名称），顶栏搜索框收窄                                                           |
| 手机（<768）     | 底部 5 个常用入口（工作台、空间、设备、内容、发布）+「更多」面板；顶栏只留项目、搜索、铃铛、账户 |

- **导航与权限**（`shell/nav.ts`）：套餐没开通的功能包整块隐藏；有模块但缺权限点时置灰并说明缺哪个权限（`accessOf`）。设置入口指向第一个有权限的设置页。
- **项目切换**：最近使用置顶；区分加载中、加载失败与没有项目三种状态。当前项目写在地址栏 `?p=`，切换后读屏会播报。
- **路由**：工作台 `/`、项目 `/projects`、空间 `/space`、内容 `/content`、设备 `/devices`、发布 `/release`、数据 `/insight`、设置 `/settings/{members,roles,audit,org}`。每页单独拆包，主包 gzip 约 77KB。
- **⌘K 意图面板**（`shell/palette/`）：解析交给 `@zhijing/intent`（见其 README），面板负责上下文装配（`context.ts`：当前项目 / 空间 / 页面 / 选中对象、实体列表、frecency）与执行（`execute.ts`：动作 → 路由或设置）。低置信时列候选让用户选；危险动作二次确认；后台还没有的功能（删点位、远程重启、发布审批）置灰并写明随哪个里程碑上线。空输入列「最近使用」与常用动作。解析在本地完成，不上传输入。
- **通知**（`shell/notifications.tsx`）：铃铛显示未读数，抽屉按全部 / 设备 / 发布 / 系统 / 审计分类，点通知跳到相关页面并标为已读。
- **实时**（`shell/realtime.ts`，策略在 `realtime-policy.ts`）：SSE 长连接（ADR-006）。收到领域事件按类型精确失效查询缓存；收到通知刷新铃铛；断线 1s 起指数退避、上限 30s、±20% 抖动；页面隐藏时断开、每 60 秒拉一次未读数；会话失效回登录页。

## 设备页（M1 I4）

`/devices`，代码在 `src/pages/devices.tsx` 与 `src/pages/devices/`：

- **一张表**：设备位与设备合并（`fleet.ts` 的 `mergeFleet`），一行一个安装位置；筛选待安装 / 在线 / 离线 / 告警，搜索名称、序列号、IP、激活码末 4 位；多选后批量重启、刷新内容。实时事件 `device.*` 只失效对应查询，刷新时保留旧数据。
- **新建设备位**（`create-slots.tsx`）：单个可在底图上点选「您在这里」并选屏幕朝向；批量按前缀 + 起始序号 + 补零位数。生成后激活码只显示一次：复制、A4 标签（`labels.tsx`，2 × 4 枚，二维码内容即激活码）、导出 Excel（`xlsx.ts`，自写最小 xlsx）。
- **认领设备码**（`claim-dialog.tsx`）：终端屏幕上的 8 位码，容错大小写、空格、横线、全角；0 O 1 I 不在字母表里，直接提示。终端二维码指向 `/devices/claim?code=…`。
- **详情**（`detail.tsx`）：健康结论与建议、长连接、心跳曲线、指令历史；远控按钮按权限点（`device.command.create`、`device.unit.reboot`、`device.unit.screenshot`）隐藏；重启、关屏二次确认；吊销、退役走 step-up。
- **⌘K**：「重启 3 号设备」「列出离线设备」「给韶山新建 5 个设备位」。

`@devices` 冒烟需要 API（`RUN_WORKERS=true`）、设备网关（:8080，与 API 同一对令牌密钥，`node tools/device-sim/keys.ts` 生成）和至少一个项目（CI 导入 `e2e/fixtures/dataset`）。

## 开发期预览

`/_design` 是组件预览页，只在 `design` 模式下注册，不进生产构建（`scripts/check-prod-bundle.ts` 校验）。原来的后台样张 `/_preview` 已并入正式外壳。

本地看外壳（数据全部来自本地 API，不内置样例数据）：

1. 在 `web/` 下 `pnpm db:setup`，再 `pnpm dataset:import <数据集目录>` 导入一个项目；
2. 启动 API（`pnpm --filter @zhijing/api start`，默认 `:3000`；要看通知与实时推送须 `RUN_WORKERS=true`）；
3. `vite build --mode design --outDir dist-design` 后 `vite preview --mode design --outDir dist-design`（`/v1` 代理到 API）。

目前用作研发样本的项目只有一张区域底图（含两角地理配准与指北图），没有点位、道路和设备，所以空间、设备、工作台走空状态并给下一步。

## 命令

`pnpm dev` · `pnpm build` · `pnpm test` · `pnpm typecheck`。

e2e 用 Playwright：`@a11y` 键盘冒烟、`@visual` 视觉回归（基线只在 CI 生成）、`@auth` 登录流程、`@shell` 外壳冒烟（375 / 820 / 1440 各走一遍导航、⌘K、通知、切项目）、`@devices` 设备闭环（新建位 → 激活码 → device-sim 激活 → 在线 → 重启回执）。`@auth` 与 `@shell` 需要 API 与数据库，账号取环境变量 `DEV_ADMIN_IDENTIFIER` / `DEV_ADMIN_PASSWORD`。
