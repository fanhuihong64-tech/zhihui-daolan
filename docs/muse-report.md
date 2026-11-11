# Muse 回报 · B1 后台收尾打磨

分支：`muse/backend`（基线 bac95f5）。本地接口通道说明见「遗留问题」第 1 条。

## 一、做了什么

### B1-1a 页签焦点框（提交 8a3448fee2）

- 复现：1440 打开内容页，鼠标点第二个页签，`document.activeElement` 是页签按钮，computed outline = `2px solid rgb(23,23,21)`、外扩 2px——整圈粗黑框（截图 1a before）。根因：Radix 页签激活时编程式聚焦触发器，鼠标点击也命中 `:focus-visible`，共享的 focusRing 就画出来了；同时 ui 的全局样式没有任何焦点基线，没带 focusRing 的元素键盘聚焦时落到浏览器默认 auto 粗描边（实测 1px auto）。
- 改法：`web/packages/ui/src/tabs.tsx` 在 Tabs 根上加指针模态标记（指针按下置位、任意按键清除，data 属性）；`web/packages/ui/src/styles.css` 新增两段：① 全局基线放 `@layer base`，`:focus-visible` 统一用令牌环（`--zj-focus-ring`，2px / 外扩 2px），组件 utilities 优先级更高、照常覆盖；② 指针模态下 `[role=tab]`/`[role=tabpanel]` 不画环。键盘模态（Tab 进入、方向键切换）照常显示。
- 验证：鼠标点击 outline 为 none；方向键切换后焦点页签 outline = 2px solid 墨色（截图 1a after 两态）。

### B1-1b 空间树改名双层边框（提交 e51f4e4b8a）

- 复现：空间页「空间」页签里点改名，输入框 computed border = 1px solid（16% 墨）且 outline = 2px solid 墨、外扩 2px——两层框同现（截图 1b before）。
- 改法：`web/packages/ui/src/field.tsx` 的 Input 新增 `focusStyle` 属性：`ring`（默认，原行为一字不变）/ `border`（只留边框，聚焦时边框变焦点色；带图标的包裹形态走 focus-within 变色）；`web/apps/admin/src/pages/space-editor/panels.tsx` 的改名输入改用 `border`。
- 验证：聚焦时 outline 为 none，边框 = 1px solid 焦点色（截图 1b after）。

### B1-1c 设备列表名称列被抽屉挤压（提交 2325ad1877）

- 复现：1440 设备页（桌面默认选中第一行、详情抽屉常开）名称列只剩约 98px，名字折两行从中间断开（「一层大 / 厅东侧…」，截图 1cd before）。
- 改法：`web/packages/ui/src/table.tsx` 的 Column 新增可选 `minWidth`，列模板改 `minmax(minWidth, grow fr)`（缺省 0，原行为不变）；`web/apps/admin/src/pages/devices.tsx` 名称列保底 224px（含「未标位置」徽标的余量），名称改单行 truncate 省略（title 悬停全名）；有选中行（抽屉打开）时隐藏次要列「健康」「类型」，关闭抽屉恢复。
- 验证：抽屉打开时表头为 设备位 / 状态 / 求助能力 / 实际版本；名称单行省略不折行（截图 1cd after）。

### B1-1d 实际版本列截断（提交 b4808c6f6d）

- 复现：版本列是 `minmax(0, 1.3fr)` 无下限，两行排版在窄列被 truncate 截成「App 0.2.…」。
- 改法：`devices.tsx` 的 ActualVersion 改一行「App 0.8.0 · 内容 v3」（App 只留 versionName、内容用标号，完整串带构建号与内容哈希放 title）；版本列保底 176px。没上报仍显示「未上报」，单缺一项显示 —。
- 验证：单元格文本 `App 0.8.0 · 内容 v3`，scrollWidth = clientWidth，不截断（截图 1cd after）。

### B1-2a 同事务并行查询（提交 8cb8e05fb3）

- 复现：`device-fleet` 测试带 `--trace-deprecation` 稳定打出 `DeprecationWarning: Calling client.query() when the client is already executing a query … will be removed in pg@9.0`。
- 全仓排查同一连接 / 事务上的 Promise.all 共两处：`web/apps/api/src/modules/device/fleet.pg.ts` 的 `#decorateSlots`（一个 withTenant 事务里并行三条）、`web/apps/api/src/modules/platform/service.pg.ts` 的 `templates`（平台事务里并行两条）——都改顺序执行，口径不变。其余 Promise.all 逐一核过，都是各自独立事务 / 连接或 HTTP 探针（assist 两处、notifier roleName、project counts、voice job 逐行、health、pg-boss 队列统计），不动。
- 验证：fleet 17/17、platform-progress 4/4、customize 12/12，警告消失。

### B1-2b 部署脚本签名种子（提交 33c52594af）

- 复现：空种子 .env 在沙箱目录跑现行 `ensure_package_signing_seed`，直接生成新种子并写回——部署机上 .env 一旦丢失重建、重跑 install/upgrade 就把发布签名换掉，全场已装终端下一次发布全部验签失败，且当时无任何提示。
- 改法：`web/infra/deploy/scripts/common.sh` 改为缺失即报错退出，提示「沿用平台已有的发布种子」；只有显式 `--new-seed`（全新平台）才生成。`install.sh` / `upgrade.sh` 新增 `--new-seed` 透传；`.env.example` 的旧说明同步更正。
- 自查：三脚本 `bash -n` 通过，shellcheck 0.9.0（含 backup/restore/rollback 共六脚本）零告警；行为实测三例：缺种子无 flag → 退出 1 且 .env 不变；`--new-seed` → 生成；已有种子 → 不动。**未在 docker 下实跑**（本机无 docker 守护进程，函数逻辑在原生 bash 沙箱目录实测），请 Hark 在 docker 环境验。

### B1-2c 多空间发布警告（提交 c0221ce6bd）

- 核实终端预览：后台设备预览模型 `web/apps/admin/src/pages/device-preview/model.ts:183` 写死取内容包第一个空间（按创建时间排序，与内容包组装同序，`packages/pack/src/build.ts:342`），模型只持一个空间、界面没有任何切换控件——**web 预览不能切换空间**；安卓终端与扫码带走路线同一口径（`apps/api/src/modules/takeaway/service.pg.ts` 也取 spaces[0]）。属产品现状，已记入 CHANGELOG [未发布]「已知问题」。
- 改法：发布前检查 `web/apps/api/src/modules/release/checks.ts` 新增 warning 级检查：空间数 > 1 时说明只认第一个空间（写明其名称）、其余空间点位在终端上看不到；不阻断发布。契约 `ReleaseCheckCode` 枚举同步新增 `terminal_first_space_only`（`web/packages/contract/src/release/index.ts`），openapi 已重新生成。发布弹窗本来就按检查结果渲染，该警告直接出现在发布页（截图 2c）。
- 测试：release.pg 新增用例先红后绿，全套 11/11；既有用例对检查结果有精确断言，证明单空间项目不误触发。本地双空间夹具项目实测弹窗已显示该警告。

### B1-2d 换机继承（提交 aaa0ffc075）

- 排查结论：按设备位走的状态（名称、坐标、期望配置、0018 起的槽位层定制、公告槽位层）本来就跟着设备位，换机天然继承；按设备 id 记的两样没人管：① 单台定制旧写法层（`scope_kind='device'`，0012）挂在退役旧设备上，新机解析不到；② 单台下发（`target_kind='device'`）的下发单仍指旧设备，自动入组只管「全部设备」下发，新机永远收不到那一版。
- 回归测试先红：device-lifecycle 新增用例，换机后定制层仍指旧 id（断言失败于旧 id ≠ 新 id）。
- 改法：`fleet.pg.ts` 的 `#bind` 在同一事务里过户：定制层改挂新设备；单台下发单改指新设备、补一条 pending 目标，已完成的下发单翻回 running 并发与发布服务同口径的 `release.rollout.updated` 事件——新机首次对账即派发。旧机已生效目标保留为历史。
- 测试：device-lifecycle 10/10（新增用例转绿）；device-fleet 17/17、customize 12/12 不回归。

### B1-2e z-index 令牌化（提交 f3efa8f6d8）

- 写死层级共 8 处：ui Dialog 叠层变体的内联 1250/1260；`content/matrix.tsx` 与 `space.tsx` 的 sticky z-10 ×4；设备预览皮肤顶栏 `z-index: 5`；地图标记选中 / 未选中 '3'/'1'。
- 改法：阶梯里没有叠层弹窗两级，先在 `web/packages/tokens/tokens.source.json` 新增 `overlayStacked` 1250 / `modalStacked` 1260 并重新生成（含 Kotlin 产物——是 tokens 生成器按仓库既有流水线自动产出，**非手工改安卓代码**，单列在此请总控知悉）；dialog 改用 `z-(--zj-z-overlay-stacked)` / `z-(--zj-z-modal-stacked)`；sticky 统一 `z-(--zj-z-raised)`；预览顶栏 `var(--zj-z-raised)`；标记 `var(--zj-z-raised)` / `var(--zj-z-base)`。
- 验证：admin+ui 全量 grep 无残留写死层级；lint:styles 通过；移动端实测叠层弹窗三层 computed z-index = 1100 / 1250 / 1260，与令牌一致、叠放正确（截图 2e）。

### B1-3 knip 清理与工具链（提交 f4648471e0，单独 chore）

- knip 全量报告：未用文件 10、未用导出 126、未用类型 26、依赖 3、二进制 7。逐项全仓核对（web + android + docs + CI + 脚本头注释）后**确认可清的只有两处**：
  - 删 `apps/admin/src/pages/space-map.tsx`（397 行）：全仓零引用，活实现早已迁到 `space-editor/editor-map.tsx`。
  - 删 `tools/package-build` 的 `pinyin-pro` 依赖声明：本包零使用，真正使用方 `@zhijing/pack` 自有声明；package-build 161 个测试不回归。
- 其余均为误报或不确定，按规矩不删，清单与证据见「遗留问题」第 2 条。
- `tools/device-sim` 补 `package.json` + `tsconfig.json`（`@zhijing/device-sim`，与 dataset-import 同款），turbo typecheck 从此覆盖它；顺带修首次类型检查暴露的 2 处下标未判空（main.ts uuidv7 字节改写）。
- `@vitest/coverage-v8` 进 catalog 并加到 `@zhijing/ui` 的 devDependencies（ui 的 vitest 配置已声明 coverage 范围，此前缺提供方包）；实测 `vitest run --coverage` 正常出报告。
- 另有格式补提交 84317a365b：B1-1a 的 styles.css 补跑 biome format（仅格式，规则不变），否则全仓 lint 报错。

### 登记与文档（随本回报提交）

- `docs/协作约定.md` 在途表：删已删分支的两行（feat/v06-easy、feat/v07-field），加 muse/backend 一行（无新迁移，下一号 0032 未占）。
- `CHANGELOG.md` [未发布] 写入 B1 全部条目，并把「终端只认第一个空间」记入已知问题。
- `docs/App适配清单.md` 新建，B1 的终端影响逐条登记（内容见本文第四节）。

## 二、测试结果

验收全套（2026-11-11 晚，本地原生环境）：

- `pnpm lint` 通过（biome + 样式检查 228 文件；仅有未触碰文件的 5 条既有 warning）。
- `pnpm typecheck` 全仓通过（turbo 33 个包，含新纳入的 device-sim）。
- `pnpm gen` 重新生成后零差异（tokens/openapi 校验和与远端逐一比对一致）。
- api 全量测试（`REQUIRE_DB_TESTS=1`）：377 通过 / 3 跳过；另有 1 个文件（idempotency）在并行收尾时 hook 超时判失败、其 15 个用例本身全过，单独复跑 15/15 通过——本机并行内存压力下的既有现象，与本次改动无关。
- admin 单测 524/524；ui 单测带覆盖率 62/62（覆盖率报告正常生成）；package-build 161/161（删 pinyin-pro 后）。
- 迁移可回滚检查通过：29 条迁移 升级 → 回退 → 再升级。
- 逐项回归：fleet 17/17、platform-progress 4/4、customize 12/12（B1-2a）；release 11/11 含新增多空间警告用例先红后绿（B1-2c）；device-lifecycle 10/10 含新增换机过户用例先红后绿（B1-2d）；部署脚本 bash -n + shellcheck 六脚本零告警、行为三例实测（B1-2b）；admin 生产构建通过（删 space-map 后，B1-3）。
- 禁用词全仓扫描（web 源码 + docs + CHANGELOG）：0。
- 本地原生环境（代 docker）：PostgreSQL 18.6 :5432（PostGIS 3.7、pgvector 0.8.7）、Redis 8.10.3 :6379、Silo 对象存储 :9000、Mailpit :1025/:8025，端口与 compose 一致。

## 三、截图

存 `docs/muse-shots/b1/`（均为本地夹具环境：接口导入的端到端测试项目 + 3 台长名设备位 + 双空间底图夹具）：

- `1a-tabs-click-1440.png` / `1a-tabs-keyboard-1440.png`：鼠标点击无环、键盘方向键有 2px 墨环。
- `1b-rename-1440.png` / `1b-rename-390.png`：改名输入框聚焦态，只剩一层边框。
- `devices-1440.png` / `devices-1024.png` / `devices-390.png`：名称单行省略、版本一行完整。
- `publish-dialog-1440.png` / `publish-dialog-1024.png` / `publish-dialog-390.png`：多空间警告出现在发布弹窗。
- `2e-stacked-dialog-390.png`：移动端叠层弹窗（调整位置）压在详情抽屉之上。

## 四、App 适配说明

已同步追加到仓库 `docs/App适配清单.md`，要点：

1. **发布检查新警告码 `terminal_first_space_only`**：契约枚举新增取值，仅出现在后台发布检查报告里；终端不消费该接口，内容包格式与路由未动。旧 App 无影响；新 App 无需改动（未来若展示检查结果，未知警告码按 `message` 通用展示即可）。
2. **换机过户是纯服务端行为**：新机首次对账会收到此前单台下发的那一版（此前收不到），协议与内容包无变化，旧 App 不崩、无需改动。
3. **tokens 新增两个层级常量**：Kotlin 生成产物纯新增（`overlayStacked` / `modalStacked`），旧 App 不引用即不存在；新 App 出现叠层弹窗场景时可采用，与后台一致。
4. 其余各项（界面四修、并发查询、签名种子脚本、z-index 后台侧、工具链）不改变任何终端接口、命令、内容包与心跳字段，**无 App 影响**。

## 五、遗留问题

1. **本地无 git 传输通道**（沿用既定做法）：本机沙箱没有可用的 git 凭据通道（HTTPS 无凭据、SSH 被代理挡），本轮全部提交经 GitHub Git 数据接口完成——每个提交都以远端当前头为唯一 parent 的快进提交，作者与提交者固定为仓库所有者身份；推完逐文件与远端比对（blob 校验和）零差异。Hark 拉取验收不受影响；若后续能给本机配 git 凭据，可切回原生 git。
2. **knip 不确定项（按「不确定不删」留总控裁定）**：
   - 152 个「未用导出 / 类型」：脚本化全仓引用核对显示**没有一个是零引用**——抽查 10 个全是同文件自用（导出但只在本模块内用）、类型签名互引、测试夹具、文档或生成代码引用。knip 的口径是「包外未用」，与仓库实际不符；是否逐包收紧导出面请总控定，需要时我按包分批处理并逐包跑测试。
   - 误报备查（已核实，勿删）：`observability/instrument.ts` 是镜像启动入口（Dockerfile `--import`，CI 还断言它存在）；`packages/pack/src/runtime.ts` 是子路径导出、后台设备预览在用；`tools/package-build/src/fixture-v11.ts` 与 `test/vectors/gen-poi-playback-v14.ts` 是夹具生成脚本（安卓截图测试与变更日志引用）；`packages/core/scripts/gen-hanzi-variants.mjs` 与其 devDep `opencc-js` 是生成器一对；h5 的 `@zhijing/tokens` 依赖经 CSS `@import` 使用；knip 报的 7 个 `ffmpeg` 是系统二进制被代码与测试调用，不是 npm 依赖。
3. **换机时设备组名单未过户（B1-2d 范围外，请总控裁定）**：`device_groups.device_ids` 里若显式包含旧设备 id，换机后名单仍指旧 id，设备组页的成员数与按组下发可能与实际不符。本次未动它——组名单的语义（成员身份跟设备走还是跟位走）属产品口径，定了我再补一轮。
4. **终端只认第一个空间**：已记入 CHANGELOG 已知问题与 App 适配清单；属产品现状（安卓、后台预览、扫码带走三处同口径），不在 B1 修复范围。
5. **部署脚本未在 docker 下实跑**：B1-2b 的脚本逻辑在原生 bash 沙箱实测 + shellcheck 全过，但本机无 docker 守护进程，install/upgrade 的完整容器路径请 Hark 在 docker 环境补验一次（尤其是 `--new-seed` 透传与报错退出码）。

## B2 · 后台第二轮（2026-11-12，分支 muse/backend）

开工时远端 dev 仍停在 bac95f5（B1 未合入），未收到 B1 返工单，故直接按 B2 顺序执行。三件事拆 13 个提交（一个问题一个提交）：

| # | 提交 | 内容 |
|---|---|---|
| 1 | 0bfea9d97d | fix(api)：设备删除三处修复——组名单摘除、槽位退役级联契约、绑定删除 |
| 2 | 0f299dbcc0 | fix(admin)：删除入口补全——退役设备危险区、「退役并删除」按钮 |
| 3 | a76face350 | feat(docs)：版本号 ZJ 系列——格式函数＋唯一来源＋各显示位置 |
| 4 | b7edad3f06 | docs(docs)：版本规范 ZJ 系列与发布清单＋App 适配登记 |
| 5 | 95d9e389da | perf(api)：接口计时 Server-Timing（db/app/total） |
| 6 | 9698362881 | chore(docs)：测速脚本与包体分析（tools/perf） |
| 7 | 172cf0a1f9 | perf(admin)：错误上报不再把契约整包带进入口 |
| 8 | c8bdc4cee8 | perf(admin)：未登录先过登录门，不预下载外壳 |
| 9 | 002eac3cb1 | perf(admin)：认证改轻量客户端，查询客户端拆出 |
| 10 | 6eb793bec7 | build(admin)：静态资源预压缩（构建期旁置 .gz/.br，Caddy 直发） |
| 11 | 42c1645397 | perf(api)：JSON 响应按 Accept-Encoding 协商压缩 |
| 12 | 75c5461712 | chore(docs)：部署资源限额与日志轮转＋慢接口排查一节 |
| 13 | b1d002759e | fix(api)：全量 lint 收尾（导入排序、未用变量、compose 引号） |

### B2-1 设备删不掉

**复现与根因**（先复现再修）。数据库层判无罪：全库恰 9 条引用 devices 的外键全是 CASCADE/SET NULL，无阻挡触发器；权限 `device.unit.delete` 存在且租户管理员恒有；界面主路径亲验可删（Playwright：删 → 403 步进验证 → 输密码 → 200 → 列表刷新）。以 API 测试把 12 个状态的设备逐个删一遍（新测试 `device-delete-matrix.pg.test.ts`，复用每租户独立测试库，13 例全绿），逐个状态矩阵：未激活/在役在线/在役离线/已退役/设备组内/带历史心跳指令求助/绑激活码的槽……在役与未激活类删得掉。先把结论说在前面：**用户卡住的是退役机和设备位两处**——在役设备那条路径经状态矩阵逐个实测可正常删除，没有问题，不硬造。卡住用户的两处：

1. **已退役的删不掉**。详情页「危险区」组件对 `lifecycle !== 'active'` 直接返回 null——退役设备全站无删除入口；且设备列表本来就只列在役设备，退役设备成了有独立页面、页面却不给删的幽灵。任务书字面问的「已退役的呢」正是此条。
2. **删设备位被绑定挡死**。绑着设备的槽，界面只有一句静态文案「有设备绑定，不能删除（先退役设备）」，服务端 `deleteSlot` 直接 409（DEVICE_SLOT_OCCUPIED）；管理员被迫先找设备退役再回来删槽。
3. **附带发现（不是用户卡住的点，排查中一并修掉）：删后留死 id**。`deleteDevice` 从没清理 `device_groups.device_ids`（uuid 数组、无外键）：组页成员数虚高、按组下发对着不存在的设备。

**修复**（提交 1 服务端、提交 2 界面；**无新迁移**，0032 未占用）：

- 删设备同一事务内把该 id 从本租户全部设备组的 `device_ids` 摘除（array_remove ＋ 组版本递增）。
- 契约纯附加：`deviceSlot.delete` 入参新增可选 `retireBoundDevice`（openapi 已重新生成）。带标记删槽：同事务先按退役口径处理绑定设备（吊销凭据、生命周期转 retired、取消未完成指令、审计 `device.retired` 带 `via: 'slot_delete'`、outbox `device.unit.retired`），随后槽作废＋软删（审计 `device.slot.deleted` 的 `after.retiredDeviceId` 记录退了哪台）；事务提交后照常向网关发吊销通知。不带标记仍 409，旧客户端行为不变。主意记录：契约 meta 里**没**给该操作声明 stepUp（会波及其他客户端的调用约定），由后台界面层用现成的 stepUp 包裹调用（与单删设备同一口径）。
- 界面：危险区改为只看权限——退役设备显示退役版文案（「这台设备已退役。删除它的记录不可恢复；它的心跳、指令、求助与用量记录会一并清除」）；绑定槽的删除弹窗改「退役并删除」一步，文案写清全后果；设备名查不到时回退到「当前绑定的设备」。

**验证**：矩阵测试 13 例全绿（12 状态删除＋槽位级联 1 例；新逻辑先写测试）；Playwright 亲验——造一台退役样机，其详情页 1440/390 宽都出现危险区，真删成功（弹「设备已删除」、详情转 404）；绑定槽弹窗经「拦截设备列表为空」才进得去（本地抽屉把设备行与槽行合并渲染，绑着设备时默认露出的是设备操作，这是既有行为非本次引入），已在截图说明里注明。

### B2-2 版本号统一 ZJ 系列

规则按任务书：后台与安卓共用一个版本号，下一版 ZJ1.0，其后 ZJ1.1/ZJ1.2，紧急修补显第三位（ZJ1.0.1）；内部仍语义化（1.0.0）；v 开头标签归总控打，我没动；安卓 versionCode＝主×1000000＋次×10000＋修补×100＋构建序号（须 >800662）；老终端上报 0.8.0 原样显示「App 0.8.0」，绝不写 ZJ0.8；ZJ 仅显示层，心跳/接口版本格式未动。

落地：`packages/core` 新增 `version.ts`（`parseSemver`/`formatZjVersion`/`androidVersionCode`，越界返回 null 不抛错），core 导出，单测覆盖 1.0.0/1.2.0/1.0.1/0.8.0/空/非法六组（core 全套 189 例全绿）。**来源收成一处**：根 `web/package.json` version 改 1.0.0 为唯一事实源，后台构建经 `VITE_APP_VERSION`（部署链：.env `ZJ_VERSION` → compose 的 APP_VERSION 构建参数 → Dockerfile ENV；api 侧同样注入 APP_VERSION）。显示位置全走格式函数：左下角构建标签「后台 ZJ1.0 · 〈短哈希〉」；设备列表「实际版本」列 ZJ 号与老号并存（「App ZJ1.0」/「App 0.8.0」，悬停看全串）；设备详情与设备页「实际 App 版本」共用新 `appVersionLabel`（「ZJ1.0 · 构建 1000000」）。摸排结论：发布页无产品版本显示（只有内容 seq），未动；后台无独立关于页，构建标签即版本露面处。`docs/版本与发布规范.md` §1 改 ZJ 规则＋唯一来源，§2.2 变更日志标题改 `[ZJ1.0] - 日期`，§6.1 补安卓 versionName 与 versionCode 公式及新老终端判别（心跳 ≥1.0.0）；CHANGELOG [未发布] 已按 ZJ 口径登记 B2 三节。

亲验（样机软件版本设为 `1.0.0 (1000000)`）：设备列表「App ZJ1.0 · 内容 v3」、页脚「后台 ZJ1.0 · 8925401」、设备页「ZJ1.0 · 构建 1000000」。注：≤1024 宽侧栏是图标轨模式，只露哈希与版本号尾——既有行为。

### B2-3 后台性能

**先量后改**。新增 `web/tools/perf/`（提交 6）：`measure.ts` 起专用 API（限 1 核 taskset，NODE_ENV=production，:3100）＋生产构建 vite preview（:4174），Chromium 走 CDP 节流（延迟 150ms、下行 4Mbps、上行 3Mbps、CPU 4 倍慢）量登录首屏/概览/五个页面切换＋七个常用接口各打 7 次取中位与最大＋抓 Server-Timing；`bundle-report.ts` 出包体报告（分片 gzip/br 体积、node_modules 排行、首屏 JS 闭包）。单步失败记 -1 继续，不让一个坏步炸掉整轮。生产从本地够不到，全部数字是本地节流环境同口径对照，**请总控在生产用同一脚本复测**。

**基线**（before.json）：首屏 JS 闭包 raw 700.1KB / gzip 220.4KB / brotli 184.4KB（4 分片）；登录（从 '/'）可交互 6201ms、93 请求、494.9KB（其中 JS 线缆 410.9KB），FCP/LCP 1848ms；概览登录后 5982ms、88 请求、14 次接口调用；切换 设备 1818 / 空间与点位 2505 / 内容 1600 / 发布 899 / 概览 632ms；接口服务端中位 8–31ms、最大 68ms。

**包体解剖**（动刀依据）：react-dom 本体 610.5KB raw / gzip 108.8KB / brotli 87.6KB 是地板；入口分片 630KB raw 里除了 react-dom，还塞了 zod 177KB 与约 260KB 契约产物——根因是 `main.tsx` 引的错误上报模块从 SDK 客户端导入 `api`，把整个 SDK＋契约＋zod 拖进入口。另登录从 '/' 进发 2 份文档 93 请求：AppShell 把会话守卫包在自己里面，外壳与各页分片先下完才被 401 弹去登录页。字体（Geist 可变＋子集化思源黑体 unicode-range＋font-display:swap）、图片（服务端 WebP 缩略＋懒加载）、路由按页懒加载与 intent 预载、查询 staleTime 30s、骨架屏——摸排后确认**都已合规，未动**。

**前端改动**（每项单独提交，数字为闭包 gzip/brotli）：
- 错误上报改裸 fetch（提交 7）：上报走普通 POST（keepalive，载荷与契约入参逐字一致），入口不再拖契约。闭包 700.1→315.1KB raw、gzip 220.4→**103.5KB**、brotli 184.4→**90.2KB**。
- 登录门前置（提交 8）：新增 `session-gate`（会话校验＋React.lazy 外壳），未登录在下载外壳前就被拦下；会话守卫的整页跳转语义保留（本仓登录边界本就用整页刷新）。
- 认证改轻量客户端（提交 9）：新增 `auth-client`（裸 fetch 实现登录/双因素/会话/切换租户/步进验证/找回密码/预览 10 端点，错误按 oRPC 线缆格式解析后仍抛 ORPCError，与 SDK 同类同一类名）；QueryClient 从 SDK 客户端拆出独立模块（client.ts 转出，兼容旧引用）；契约包**纯附加**两个子路径出口 `./errors`（错误目录）与 `./auth`（密码策略），根出口未动。登录直达页 390.1→328.3KB、可交互约 5104→4526ms。
- 预压缩（提交 10）：构建插件旁置 .gz（9 级）/.br（>1KB 的 js/css/html/svg），管理端 Caddyfile 两处 `file_server` 加 `precompressed br gzip`（索引 no-cache、哈希资源 immutable 原样；站点级 encode 保留给 /v1 代理，Caddy 不重复编码）。**试过并回退**：把 react＋路由合并成 vendor 分片反而让闭包涨到 386.9KB raw / gzip 122.6KB（自动分片更细），已弃并记录数据；哈希名＋长缓存下分片数量不构成问题。
- 字体/图片/SWR/骨架：摸排合规，未改（见解剖段）。

**后端改动**：
- Server-Timing（提交 5）：AsyncLocalStorage 汇总本请求在连接池上的真实 DB 耗时（池 connect 时包裹 client.query，app/relay 两池都装），响应头 `db;dur= / app;dur=（总量减 DB）/ total;dur=`；探针路径不计时。新测试 `server-timing.pg.test.ts` 通过（DB 型路由 db>0、total≥db）。样例：session 接口 db 5.6 / app 12.5 / total 18.2ms。
- JSON 压缩（提交 11）：`@fastify/compress`（阈值 1KB、仅 application/json，SSE 与文件下载不受影响）实测 device-slots 1902B→gzip 621B、spaces 1833B→br 794B、468B 小响应不压。终端 OkHttp 只声明 gzip，只会拿到 gzip，安全。
- 索引与连接池**核查后未改**：devices/device_slots/spaces/projects/releases/insight_events 的常用过滤索引都在，代表查询 EXPLAIN 都走索引；本地表 0–3 行无法证规模，不为凑数加迁移（0032 仍空）；池已是 app 20 / relay 4 且代码里写明了与 PG max_connections=100 的推导。生产判定走慢查询日志＋Server-Timing（见下）。
- 部署与日志（提交 12）：compose 给 9 个长跑服务加资源上限（api 2 核/1536M、postgres 2 核/2048M、gateway 1 核/512M、storage 1 核/1024M、tts-edge 1 核/512M、其余 0.5 核/256M，数值为建议起点）与日志轮转（json-file 10m×3，此前无上限）；postgres 开 `log_min_duration_statement=500`；`docs/部署与运维.md` §6.3 更新＋新增 **§6.5 慢接口排查**（Server-Timing 读法、慢日志＋EXPLAIN、**CPU steal 查法**：top 的 st 列 / vmstat 1 5，持续 >10% 先换宿主机别调参、限额给法）。compose 已过 YAML 解析，**未在 docker 下实跑**，请总控在部署机验；Caddyfile 同此注。

**改后**（after.json/after2.json 两轮稳定）：首屏 JS 闭包 raw 315.5KB / **gzip 103.9KB / brotli 90.5KB，较基线 −53%/−51%——任务书「首屏 JS 砍半」本地达标**（地板即 react-dom 的 gzip 108.8KB 量级）。登录 FCP 1348–1428ms、可交互 4661–4669ms、62 请求、431.6KB；概览 5709–5836ms（契约分片改到登录后到达，线缆 +61KB，属预期内移）；切换各页与基线统计上无差异（冷点口径；真实使用有 intent 预载）；接口中位 10–36ms、最大 ≤103ms——**本地口径 P95 ≤200ms 达标**（小数据量，生产复测为准）。**登录/概览可交互 ≤2s 本地节流环境未达**：残因是 react-dom 解析、150ms RTT 下约 90 个请求在 HTTP/1.1 分波、会话与项目数据等待——生产 Caddy 是 HTTP/2＋brotli，波次会塌缩，请总控以同脚本在生产判定此项。

### App 适配说明

已同步追加到 `docs/App适配清单.md`「2026-11-12 · B2」节，要点：① 删设备后终端再刷令牌得 `DEVICE_CREDENTIAL_REVOKED`，App 应据此清凭据回激活页、勿重试循环；access token 在过期前仍可用。② ZJ 仅是显示规则：终端上屏按内部号渲染（≥1.0.0 显 ZJ、0.x 原样），下一版 versionCode 公式与 >800662 约束见规范 §6.1；心跳与接口版本格式不变。③ 接口压缩只用客户端声明过的编码（OkHttp 的 gzip 安全）；若 App 将来自定义声明 br，必须自带 brotli 解码。④ 契约纯附加：`deviceSlot.delete` 可选 `retireBoundDevice`、契约包子路径 `./errors`/`./auth`；终端协议、内容包、心跳、命令均未动。

### 截图（docs/muse-shots/b2/）

- `retired-danger-{1440,1024,390}.png`：退役设备详情页危险区（修复前此入口不存在）。
- `slot-bound-dialog-{1440,1024,390}.png`：设备位删除弹窗的「退役并删除」版式。说明：本地抽屉把设备行与槽行合并渲染、绑着设备时默认露出设备操作，此弹窗是拦截设备列表为空后从槽操作进入的——服务端级联与返回已由 API 测试锁定，弹窗只是同一调用的确认层。
- `version-devices-{1440,1024,390}.png`：设备列表「实际版本」列 ZJ 号；`version-device-page-1440.png`：设备页「ZJ1.0 · 构建 1000000」与页脚「后台 ZJ1.0 · 8925401」。

### 环境与验证方式

本地原生服务（无 docker）：**PostgreSQL 18.6:5432（PostGIS 3.7、pgvector 0.8.7）、Redis 8.10.3:6379、Silo S3:9000、Mailpit SMTP:1025 / UI:8025**；Node 26.13.0、pnpm 12.18.0。API 以构建产物常驻 :3000、管理端生产构建 preview :4174 / 设计预览 :4173 做界面验证。改到 compose/Caddyfile 的两处（提交 10、12）已做 YAML 解析与 `bash -n` 级自查，**未在 docker 下实跑**，标注请总控在部署机验证。验收数字见下段。

### 验收

`pnpm lint` 通过（biome 0 错误，存量 6 条警告与本次无关；样式检查 231 个文件通过；全量验收时抓到三处逐包检查漏网的 lint 项，已单独提交 b1d002759e 修正）。`pnpm typecheck` 全仓通过（34 个任务）。`pnpm gen` 零差异（openapi 哈希前后一致）。API 全量串行（REQUIRE_DB_TESTS=1）：**391 通过 / 3 跳过**；其中 device-layer-refresh 一个套件在全量跑时 afterAll 关池钩子 10 秒超时判负（其用例本身全过），单跑复验整套通过——与 B1 时 idempotency 的同类收尾超时，属本地负载产物，已如实记录。新增测试：设备删除状态矩阵 13 例、Server-Timing 1 套、core 版本格式 6 组（core 全套 189 过）、build-info ZJ 用例 1。Admin 单测 **527 通过**（23 文件）。迁移升-回-升：29 条（至 0031）`db:check-rollback` 通过，本轮无新迁移。禁用词扫描（伟达/Verde/hnverde，源码＋文档＋CHANGELOG）：0。

### 遗留（请总控裁定）

1. 登录/概览可交互 ≤2s：本地节流未达（原因见 B2-3），请在生产以 tools/perf 同脚本复测判定；若生产仍不达标，下一步候选是登录路径再剥 framer-motion（现约 51KB gzip，经 UI 套件的 Provider 与 toast 在登录页可达，剥离需动 UI 套件分包、有视觉回归风险，本轮未做）。
2. Redis 缓存本轮**没做**：本地接口中位 ≤36ms 无慢证据，且精确失效要遍历全部写路径，拍错失效点就是陈旧数据；等生产 Server-Timing/慢日志点名具体慢接口再做。
3. pinyin-pro 307KB 在搜索页懒分片（仅搜索触发）：候选换轻量库或聚焦时再懒加载，未做。
4. h5 的 Caddyfile 未加 precompressed（h5 构建未旁置预压缩文件，前端那套插件只落管理端）；如需一致，下一轮给 h5 构建也开。
5. B1 遗留不变：设备组 `device_ids` 换机过户口径（B2-1 的删除时摘除是互补项，已交付）、部署脚本 docker 实跑、knip 152 个未用导出。
6. 本轮新认识（与任务无冲突，仅报备）：退役需要步进验证（403）而单删设备亦然，两条线口径一致；设备列表抽屉合并渲染设备＋槽两类行，今后涉及槽操作的界面测试需注意入口条件。
