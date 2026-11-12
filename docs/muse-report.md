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
| 3 | a76face350 | feat(admin)：版本号 ZJ 系列——格式函数＋唯一来源＋各显示位置 |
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

`pnpm lint` 通过（biome 0 错误，存量 6 条警告与本次无关；样式检查 231 个文件通过；全量验收时抓到三处逐包检查漏网的 lint 项，已单独提交 b1d002759e 修正）。`pnpm typecheck` 全仓通过（34 个任务）。`pnpm gen` 零差异（openapi 哈希前后一致）。API 全量串行（REQUIRE_DB_TESTS=1）：**391 通过 / 3 跳过**；其中 device-layer-refresh 一个套件在全量跑时 afterAll 关池钩子 10 秒超时判负（其用例本身全过），单跑复验整套通过——与 B1 时 idempotency 的同类收尾超时，属本地负载产物，已如实记录。新增测试：设备删除状态矩阵 13 例、Server-Timing 1 套、core 版本格式 6 组（core 全套 189 过）、build-info ZJ 用例 1。Admin 单测 **527 通过**（23 文件）。迁移升-回-升：29 条（至 0031）`db:check-rollback` 通过，本轮无新迁移。禁用词扫描（三个禁用词不写出，口径为源码＋文档＋CHANGELOG 全文检索）：0。

### 遗留（请总控裁定）

1. 登录/概览可交互 ≤2s：本地节流未达（原因见 B2-3），请在生产以 tools/perf 同脚本复测判定；若生产仍不达标，下一步候选是登录路径再剥 framer-motion（现约 51KB gzip，经 UI 套件的 Provider 与 toast 在登录页可达，剥离需动 UI 套件分包、有视觉回归风险，本轮未做）。
2. Redis 缓存本轮**没做**：本地接口中位 ≤36ms 无慢证据，且精确失效要遍历全部写路径，拍错失效点就是陈旧数据；等生产 Server-Timing/慢日志点名具体慢接口再做。
3. pinyin-pro 307KB 在搜索页懒分片（仅搜索触发）：候选换轻量库或聚焦时再懒加载，未做。
4. h5 的 Caddyfile 未加 precompressed（h5 构建未旁置预压缩文件，前端那套插件只落管理端）；如需一致，下一轮给 h5 构建也开。
5. B1 遗留不变：设备组 `device_ids` 换机过户口径（B2-1 的删除时摘除是互补项，已交付）、部署脚本 docker 实跑、knip 152 个未用导出。
6. 本轮新认识（与任务无冲突，仅报备）：退役需要步进验证（403）而单删设备亦然，两条线口径一致；设备列表抽屉合并渲染设备＋槽两类行，今后涉及槽操作的界面测试需注意入口条件。

---

# B1+B2 返工（合并返工单 R1–R11 必改、S1–S5 建议改）

分支 `muse/backend`，基线 `5b8c2a1c3c`，追加提交、不改写历史、只快进。前置说明：B1 的返工要点其实就写在 B2 任务书里（首行即「先把 B1 返工做完」），我开工时误报「返工单未收到」，已向 Zaaaki 更正——本轮 R1 正是那条 B2-1 现场问题。逐条如下（文件:行号以提交时为准，验证命令与结果并列）。

## 提交一览（19 个，顺序即推送顺序）

| #   | 提交       | 内容                                                     |
| --- | ---------- | -------------------------------------------------------- |
| 1   | 90d233d7ae | fix(api)：R1 删槽「退役并删除」补双闸                    |
| 2   | 9afd209889 | feat(api)：R3 凭据墓碑（迁移 0032）                      |
| 3   | fdacdd9185 | fix(api)：R4+R5 换机继承当前生效目标＋组名单跟位过户     |
| 4   | 16cc0305bd | test(api)：删除矩阵夹具来源 IP 改走 inject remoteAddress |
| 5   | f4e0f4a846 | fix(admin)：R2 抽屉删槽入口＋已退役页签，S4 退役页收口   |
| 6   | 3393de7329 | fix(admin)：R7 抽屉开时列压字＋390 卡片标题两行          |
| 7   | e1d93bc0ab | fix(admin)：R8 ZJ 三处补显示＋-dev 回退                  |
| 8   | 05a23ba039 | test(admin)：S5 auth-client 与 openapi 对照              |
| 9   | d04c702249 | fix(admin)：R9 测速脚本进程组/参数化/防量错              |
| 10  | a56904a1e9 | perf(admin)：R10-1 路由层会话门                          |
| 11  | 718b9cbcd5 | perf(admin)：R10-4 登录页拆净 motion                     |
| 12  | b2c325bedb | perf(admin)：R10-2 登录页空闲预取                        |
| 13  | 0bf46ff9e0 | perf(admin)：R10-3 外壳空闲预取＋瀑布结论                |
| 14  | e554289c53 | fix(docs)：R6 脚本可执行位＋种子口径                     |
| 15  | b43678dc08 | fix(api)：S2 auth 前缀不发 Server-Timing                 |
| 16  | b9ce897a27 | chore(docs)：S1 限额修订＋S3 结论（数据在提交说明内）    |
| 17  | 2dcb7ae54e | fix(docs)：compose 格式过 biome                          |
| 18  | c9b6f05b2a | docs(docs)：R11 适配清单按返工后口径改写                 |
| 19  | e07563a83f | docs(docs)：回报补「B1+B2 返工」节并订正两处旧误         |

> 订正（返工二 S10，本节初稿的两处账面错误）：初稿表只列 17 个，漏了最后两个 docs 提交（上表 18、19 号）；另外 R7「抽屉打开时隐藏次要列」的代码实际落在第 5 号提交 f4e0f4a846（R2，devices.tsx）内，第 6 号 3393de7329 只动了 @zhijing/ui 的 table.tsx 与截图。均已按远端实际历史订正。

## R1 删槽双闸（安全）

- 根因：`deviceSlot.delete` 带 `retireBoundDevice=true` 时只验 `device.slot.manage`，绕过设备退役本应有的 `device.unit.retire` 权限与 stepUp 二次验证——低权账号可一步退役在线设备。
- 改法：契约 `packages/contract/src/api/device-fleet.ts` 的 `deviceSlot.delete` errors 纯附加 `PERMISSION_DENIED`、`STEP_UP_REQUIRED`（openapi 已重生成）；服务层 `fleet.pg.ts` 新增读「槽上当前绑定的活跃设备」；路由 `fleet.router.ts` 在写事务**之前**判定：flag 置位且确有活跃设备绑定时，先验退役权限、再验 stepUp 有效性，缺一直接拒（无绑定时维持原单权限口径，不误伤）。
- 验证：状态矩阵扩到 17 例，新增 R1-a（无退役权限）/R1-b（无二次验证）/R1-c（双闸齐全）＋ R3 一例。旧代码下 R1-a、R1-b 实测返回 200（绕过成立，输出留档）；修复后 17/17 通过。

## R3 凭据墓碑（App 兼容）

- 根因：设备行删除后凭据行一并消失，离线终端再换令牌只剩通用 401，永远分不清「被删」与「凭据损坏」。
- 改法：迁移 **0032** 建 `device_credential_tombstones`（credential_id 主键、device_id、tenant_id、algorithm、public_key、deleted_at；deleted_at 索引；RLS 租户隔离＋安全定义者查询函数；按表 GRANT：app 四权、relay 删除权）。`deleteDevice` 同一事务把该设备全部凭据写入墓碑；令牌交换的验签路径在无活凭据时查墓碑：验签通过且 device_id 对得上 → `DEVICE_CREDENTIAL_REVOKED`，否则仍通用认证失败。90 天过期清理由既有维护任务顺带执行（packages/db outbox 清理处接 `purgeExpiredCredentialTombstones`）。
- 验证：`db:check-rollback` 30 条迁移升-回-升通过（含 0032）；矩阵 R3 用例绿（删设备→离线终端换令牌得 REVOKED 而非 AUTH_FAILED）。

## R4 换机只继承当前生效目标

- 根因：旧继承把旧机名下未完成的下发目标整体搬给新机，已被新版本取代的旧目标也会复活。
- 改法：release 服务新增 `inheritOnReplace`（`service.pg.ts`）：只取旧机最新生效的那一单——单台单：改挂 `rollouts.target_device_id`、给新机补 pending 目标、撤旧机该单未完成目标与其排队指令、已完结单据此重开；组单：只给新机补 pending（组员身份由 R5 过户）；全员单：不动（新机自动按全员最新版对账）。fleet 换机流程经钩子调用。
- 验证：生命周期用例 R4-a..d 断言新机 `desiredFor(...).releaseId` 精确等于目标单；把断言跑在修复前代码上 (b)(c)(d) 实测失败（继承了错误目标，输出留档），修复后同套件 15/15。

## R5 组名单跟位过户（总控已裁定口径）

- 改法：换机同一事务里，所有设备组的 `device_ids` 名单中旧机 id 替换为新机 id（Set 去重、版本 +1、审计 `release.group.updated` 带 `via: 'device_replace'`）。设备位 id 化名单不在本轮（按裁定）。
- 验证：R5 用例绿，含「组下发在换机后仍命中新机」的回归断言。

## R2 抽屉删槽入口＋已退役页签（界面）

- 改法（`apps/admin/src/pages/devices.tsx`、`pages/devices/detail.tsx`、`pages/devices/field.ts`、`pages/devices/fleet.ts`）：抽屉底部补「删除设备位」入口（`DeleteSlotButton` 独立组件）——绑有活跃设备时要求双权限才**显示**（与 R1 服务端闸门同口径），确认弹窗自带 stepUp；设备列表新增「已退役」页签（行状态显示「已退役」、不进批量选择）；删槽文案改三短句（退役后果／记录保留可再删／设备位不可恢复）；已退役设备的删除文案不再出现「正在线/会断开」。
- 验证（Playwright、无请求拦截、全真实点击）：抽屉打开 →「删除设备位」可见 → 弹窗三句文案 → 退役并删除 → 二次验证 → 列表与数据库同步（槽 3→2、设备 lifecycle=retired）→ 已退役页签列出该机且状态为已退役 → 在页签内删除设备（文案含「已退役」无「正在线」）→ 数据库核实已删。截图 `docs/muse-shots/b2/rework/`（flow-* 8 张＋抽屉/概览前后对照）与 `docs/muse-shots/b1/rework/`（表格/卡片前后对照 6 张）。

## S4 退役设备页收口

- 改法：`format.ts` 的 `statusLabel` 认 lifecycle，退役设备统一显示「已退役」；设备页 `device-page.tsx` 在设备已退役时隐藏「调整位置」与「去标注」两个动作（`SlotConfig.deviceRetired`）。
- 验证：随 R2 的 1440/1024/390 截图核对（b1/rework 前后对照）。

## R7 抽屉压字与 390 标题

- 改法（devices.tsx 列定义＋`packages/ui/src/table.tsx` 表头 title）：抽屉打开时再让出「空间」列；状态列保底 152px、求助能力列保底 104px；名称单元格在平板以下恢复两行截断（line-clamp-2）、平板以上单行省略；表头补 title 悬停全名。
- 验证：几何断言脚本（单元格子元素右界 ≤ 列右界、页面无横向溢出）在 1440 关/开抽屉、1024 开抽屉三态全过；390 卡片标题前后截图对照（`b1/rework/card-{before,after}-390.png`），标题恢复两行。

## R8 ZJ 显示补漏＋-dev 回退

- 改法：① `packages/core/src/version.ts` 的 `formatZjVersion` 认 `-dev` 后缀（`1.0.0-dev` → `ZJ1.0-dev`，0.x-dev 原样），单测补例（core 190 过）；② admin 未注入构建版本时回退 = 根 package.json 版本 + `-dev`（`vite.config.ts`），页脚显示「后台 ZJ1.0-dev」；③ 三处原始版本号直出改走统一格式化并把原始串放 title：概览页 App 版本（`project-overview.tsx`）、平台设备页版本列（`platform/devices.tsx`）、平台系统页（`platform/system.tsx`）；④ API 默认版本改为读仓库根 package.json 并带 `-dev`（`apps/api/src/config.ts` 的 `defaultServiceVersion`，遥测 service.version 同源），实测运行中 API 日志版本字段为 `1.0.0-dev`，`APP_VERSION` 环境变量仍优先。
- 验证：重建后三档截图 `b2/rework/r8-*`（概览页脚 ZJ1.0-dev、系统页 ZJ1.0-dev、概览不再出现原始「APP 1.0.0 (…)」串）。

## S5 auth-client 契约对照

- 新增 `apps/admin/test/auth-client.test.ts`：桩住 window/fetch 后动态导入 auth-client，实际调用全部 10 个方法，断言捕获到的方法＋路径集合恰为这 10 条、且每条都存在于 `packages/sdk/openapi.json` 的 paths。变异验证：把 step-up 路径故意改错，测试立即失败，改回恢复。

## R9 测速脚本修缮

- 改法（`web/tools/perf/measure.ts`，biome 白名单同步）：子进程改 detached 进程组启动，收尾按组 SIGTERM→3 秒后 SIGKILL，脚本显式退出（旧版 npx 背后的真 vite 杀不掉、脚本本体也不退）；新增 `ADMIN_ORIGIN`/`API_ORIGIN` 环境变量与 `--no-spawn`（量已起的服务，如 h2+br 口径）；脚本自身 HTTP 全改 node:http(s) 直连（自签证书下全局 fetch 会死）；新增**防量错校验**：开测前比对被测服务首页引用的资源名与本地 dist，不一致直接报错停测。
- 验证：spawn 模式连跑两次自退干净、端口释放、无残留 vite；`--no-spawn` 指向另一构建的预览服务时防量错校验正确触发并报出两侧差异。

## R10 性能（口径：本地 h2+br 服务器＋修好的 measure 脚本，中位 3 跑；本机自签 h2 与总控口径可比对）

- **R10-1 路由层会话门**：新增 `auth/session-check.ts`（会话结论缓存 30 秒，只有明确未登录才拦截，异常放行给壳内 RequireSession；applySession 每次会话变化同步结论）。app 路由 beforeLoad 未登录直接重定向 /login，受保护分包不再触发下载。登录页 JS：286.1 → 206.7KB；`project-overview` 与契约客户端整包（client-*.js）从登录下载列表消失。login-page 的 sessionKey 改从 apply-session 直取；auth-client 的 baseUrl 加 typeof window 守卫（Node 单测导入不崩）。
- **R10-4 拆 motion**：`@zhijing/ui` 新增 `lib/provider-base`（偏好上下文、matchMedia 版 useReduceMotion、usePresets、无 MotionConfig/无 Toast 的 ZjLightProvider）与 `./provider-base`、`./provider` 两个子路径出口；登录/重置密码页用轻量 Provider，完整版懒加载；外壳切页动画改 CSS `.zj-rise`（令牌驱动，减弱动效时只剩淡入）。登录页 JS 再降到 **165.5KB（≤205KB 达标，较改前 −42%）**，motion-*.js 从登录列表消失。保留说明：导航选中滑块的 layoutId 共享元素动画、组件库浮层（Dialog/Sheet/Toast/命令面板）的 AnimatePresence 仍用 motion——它们只在登录后的外壳图里，不进登录页；整体换 CSS 属动效系统改造，未在本轮动。
- **R10-2 空闲预取**：登录表单出现 0.9 秒后 requestIdleCallback 预取 session-gate、外壳、概览与契约客户端（只下模块、不发业务请求）。专用脚本实测（同限速口径）：表单停留 4 秒（真人输入量级）时空闲期预取 63 个资源，登录后进概览 4783 → 3283/3571ms。**≤2s 未达**：剩余在登录/会话往返、概览自身数据请求链与限速 CPU 渲染——数字如实列此，不拿预取后的单项冒充达标。
- **R10-3 切页瀑布**：三页冷态瀑布实测——先是分包图并行下载（设备页 20 个 chunk、最大约 0.5s；空间页另有 maplibre worker 约 0.84s），分包到位后接口才发出；三页接口自身均并行（设备 2、空间 3），无串行请求链可消，唯一串行层是「分包图 → 接口」。框架 intent 预加载原本就在；本轮补外壳空闲预取（挂载 1.5s＋idle 预取设备/空间/内容/发布四路由）。预热态实测（探针，标题出现计时）：设备 0.49s、概览 0.33s（达标），内容 1.23s（只剩 3 个请求，余量为限速 CPU 下数据与渲染），空间 1.49s（余量为 maplibre 引擎启动＋瓦片/字形，分包已缓存仍省不掉）。即点即切的冷态口径（官方脚本中位）约 1.9/2.7/2.0s，是首访冷下载成本。
- 登录可交互：改前 3683ms → 现 2393ms 中位（同口径），未达 ≤2000ms——余量主要是 150ms 往返延迟下会话检查＋登录资源往返与 4 倍 CPU 节流的解析执行，列此待总控在生产口径裁定。

## R6 脚本可执行位＋种子口径

- 六个部署脚本以 100755 写回 git 树，`git ls-tree` 复核六个全为 100755。
- 三处文档与脚本实现对齐：compose.yml 种子注释（原「缺了会自动生成」已改）、deploy README 最短路径（`install.sh --new-seed`＋已有平台注记）、《部署与运维》安装流程段（种子不自动生成、换种子全场终端验签失败）。种子语境「自动生成」旧说法全仓检索清零（其余命中均为否定式或他种密钥）；脚本 `bash -n` 与 shellcheck（error 级）通过。部署脚本未在 docker 下实跑（本机无 docker），与 B1 起的口径一致，请总控在部署机验。

## S1/S2/S3（建议项）

- **S1**：admin CPU 0.5→1.5 核；api 1536M 维持并注明实测来历（16000×12000、1.92 亿像素底图走真实切片管线，进程峰值 RSS 298MB；api 常态 140–290MB；峰值×1.3 仍远低于限额），另加 `NODE_OPTIONS=--max-old-space-size=1024`；redis 补 `--maxmemory 384mb --maxmemory-policy noeviction`（限额 512M）；《部署与运维》资源节补「限额之和有意大于物理内存」说明。compose 经 YAML 解析校验，未在 docker 实跑（同上）。
- **S2**：`apps/api/src/app.ts` onSend 按路径前缀跳过 Server-Timing（`/v1/auth/`、`/v1/device-auth/`）；`server-timing.pg.test.ts` 新增断言两前缀响应头为 null，与原用例同跑 2/2。
- **S3**：结论均不改，数据在提交 b9ce897a27 说明内：日志维持 info（探针三路径早已单独 warn；业务请求 2 行/请求是排查底账，轮转 10MB×3 封顶）；应用池 max 20 维持（第七件实测调校在案，两池＋pg-boss 合计上限约 34 < PG 的 100；本轮实测业务接口 db 段多在 3–20ms，无池等待）。

## R11 文档订正

- `docs/App适配清单.md`：B1 条目 2 按 R4/R5 改写为「只接当前生效的那一版」（单台/全员/组三种情形分列）；B1 条目 1 补明「枚举新增值、非新字段，未知码走 message 兜底，安卓不消费该接口」；B2 条目 1 按 R3 改写并删去「新 App 要改」（现行 App 令牌失败策略已覆盖，含在线终端 4403 断开）；B2 条目 4 补「退役并删除后换令牌得 DEVICE_RETIRED、现行 App 同样清凭据回激活页」；B1 备注补运维红线：已有平台永不跑 `--new-seed`。
- 本回报自身两处：B2 验收段里把三个禁用词逐字写出的那句已改为不写出（根源是验收时用 shell grep 漏检了回报文件本身；本轮改用 python 全文扫描源码＋文档＋CHANGELOG，结果 0）；提交表里 a76face350 的类型标注 feat(docs) 订正为 feat(admin)。

## 验收（本轮口径）

- `pnpm lint` 全过（biome 0 错误、样式检查 234 文件；中途抓到 S1 编辑的一处 compose 格式问题，已以 2dcb7ae54e 单独修正）；`pnpm typecheck` 全仓通过；`pnpm gen` 零差异。
- 测试：admin **532**、core **190**、ui **62** 全过；API 全量串行（REQUIRE_DB_TESTS=1＋TEST_REDIS_URL）：**401 通过 / 3 跳过**（较 B2 的 391 净增 10：矩阵 R1/R3 4 例、Server-Timing S2 1 例、换机继承 R4/R5 用例等；本轮无套件收尾超时）。
- 迁移升-回-升：**30 条**（至 0032）`db:check-rollback` 通过。
- R1/R4 的旧代码失败证据、R10 各轮测速原始结果（r9/r10 系列 JSON）随本地证据留档，复验可按提交号逐条重跑。
- 未在 docker 下实跑的仍只有部署脚本/compose 一项（本机无 docker），与历轮口径一致。

## App 适配

汇总见 `docs/App适配清单.md` 本轮改写各条：**终端 App 无需任何改动**——R3 的 REVOKED、退役并删除的 DEVICE_RETIRED 都被现行 App 的令牌失败策略覆盖（清凭据、回激活页）；其余为后台界面、服务端行为与运维口径，协议、内容包、心跳、命令格式均未动。

# B1+B2 返工二（复验单 P1–P4 必改、S4续/S6–S10 建议项）

分支 `muse/backend`，基线 `e07563a83f`，追加提交、不改写历史、只快进。本轮只处理复验单，B4 未动（仍等开工指令）。逐条如下（文件:行号以提交时为准，验证命令与结果并列）。

## 提交一览（顺序即推送顺序）

| #   | 提交       | 内容                                                          |
| --- | ---------- | ------------------------------------------------------------- |
| 1   | 34c869805a | fix(db)：P1 墓碑清理补 relay 授权（迁移 0033）＋正式回归测试  |
| 2   | 2dc89416d4 | test(admin)：P2 前置——measure.ts 增 --dwell 停留口径          |
| 3   | 843615fbf1 | docs(docs)：S8 部署文档 install 两行口径                      |
| 4   | 2f073212af | perf(admin)：P2-1 会话只查一次并直写查询缓存                  |
| 5   | be03fc56de | perf(admin)：P2-2 登录痕迹驱动会话与分包并行预热              |
| 6   | 16d32dc986 | perf(admin)：P2-3 index.html 静态骨架                         |
| 7   | f3851d5bf7 | perf(admin)：P2-3 补强——骨架加真实文字，FCP 才认              |
| 8   | 476979c2e7 | perf(admin)：P2 收口——登录后路由内跳转，不再整页刷新          |
| 9   | 5171b4e43e | fix(api)：S7 删设备位事务内复核绑定                           |
| 10  | 534451d07a | fix(admin)：S6 删除设备位危险色变体＋弹窗分行                 |
| 11  | e3cf9a348b | fix(admin)：P3 设备表抽屉态列宽收口                           |
| 12  | 5c4c7cfa37 | fix(admin)：S4续 退役设备收起无意义项＋灰色虚线圈             |
| 13  | ee49da360c | perf(admin)：P2-4 外壳预取等首屏数据完成＋逐个＋空间最后      |
| 14  | c354fb53c8 | fix(repo)：返工二 lint 尾巴两处（P4 自查抓到，单独成 commit） |
| 15  | （本提交） | docs(docs)：本节回报＋S10 订正＋rework2 截图                  |

## P1 墓碑清理在 relay 池下权限不足（迁移 0033）

- 根因（两条叠加）：迁移 0032 只给 relay 角色 DELETE 权，但带 WHERE 的 DELETE 还要读 `deleted_at` 列（缺 SELECT 列权）；且该表开了 FORCE RLS、只有租户隔离策略，relay 是 NOBYPASSRLS 且不设租户上下文，行级也过不去。`purgeExpiredCredentialTombstones` 挂在维护任务里（infrastructure.ts:177），每轮必炸且把后面的「定时清理完成」日志一起吞掉。
- 改法：**不动已发布的 0032**（只增不改），新迁移 **0033_tombstone_purge_grant** 照 0001 里 idempotency_keys 的成法：`GRANT SELECT ("deleted_at")` 给 relay，另建策略 `relay_purge_expired USING (deleted_at < now() - interval '90 days')`——relay 只能看见过期行，租户隔离不放宽。B3 的迁移号因此顺延自 0034 起（0033 已被本迁移占用）。
- 验证：正式测试 `web/apps/api/test/credential-tombstone-purge.pg.test.ts`（真库）——admin 池种 100/120/1 天三条墓碑，relay 池调真实 `purgeExpiredCredentialTombstones`：在 e07563a83f 口径下实测以 `permission denied for table device_credential_tombstones` 失败（证据留档），加 0033 后删 2 留 1 通过。迁移升-回-升含 0033（全量 31 条，见验收节）。
- 文档：`docs/App适配清单.md` B2 条目 1 按复验口径补「墓碑保留 90 天，离线超过 90 天的终端会退回 DEVICE_AUTH_FAILED」，并把「网关改查墓碑」订正为「令牌接口（/v1/device-auth/token、rotate）改查墓碑」。

## P2 性能复测（两版交替、同口径内比改前改后）

- **口径先说清**：总控口径是真 Caddy 2.11.9＋e07563a 构建、API 钉 1 核；我这边的口径是本地自签 h2+br 静态服务器（代 Caddy）＋各版本在自己树里跑自己的 measure.ts（防量错校验）、两版交替各 3 跑取中位，节流同为 150ms/4Mbps/CPU 4×。两套口径的绝对值不可直接比（例：bac95f5 的登录 JS 在我口径下读 1131.8KB、总控口径约 405KB），只看各自口径内的改前→改后。下表「改前」一律指 **bac95f5e89**（dev 头），不是我上一轮回报里那个来历不明的 4783ms——那是更早的本地未交替测法，已作废。
- **P2-1 会话只查一次**：原会话门 `hasSession` 与外壳会话查询串行各发一次请求，业务接口最晚 3187ms 才动。改：`checkSession()` 直接返回会话对象（packages 之外的 admin auth/session-check.ts），路由 beforeLoad 拿到会话后 `setQueryData(sessionKey, session)` 直写 react-query 缓存，外壳挂载不再重查；只有明确 UNAUTHENTICATED 才算未登录，网络/服务错误不写缓存不误判。探针实测：已登录冷开「/」全程恰好 1 次 GET /v1/auth/session。
- **P2-2 痕迹驱动并行**：登录成功后在 localStorage 留痕迹键 `zj.signed-in`（只存 '1'，无敏感数据；登出与会话失效即清）。有痕迹时 beforeLoad 在等会话的同时并行 `import()` 外壳与当前页分包；无痕迹（首访/已登出）维持原行为，登录页分包不因此变大。探针实测：会话请求、外壳分包、概览分包在同一毫秒（272ms）发出。
- **P2-3 静态骨架＋FCP 订正**：index.html 预置骨架后又发现一层：纯色块只触发 first-paint、不触发 first-contentful-paint（探针 paint entries 实证 FP 636ms 而无 FCP），FCP 仍等登录表单真文字。补一行真实品牌文字后 FP/FCP 同刻（808ms）。这一条单独立提交（f3851d5bf7），不与 P2-3 首版混账。
- **P2 收口（本轮复测挖出的总根源，476979c2e7）**：总控给的四味药之外还有一层不在单子上的：登录成功后 `done()` 先 setQueryData、紧接着 `window.location.assign` 整页跳走——会话缓存随页面作废，外壳与各页分包在新页面里全量重下＋重解析。逐请求诊断实证：概览窗口 163 个请求中 142 个是脚本、且同名分包出现两遍（登录页预取下了一遍、整页刷新后又下了一遍）。旧版 bac95f5 是单包构建，整页跳只多一个文件，这条老写法在拆包之后才成为头号浪费。改：done() 走 applySession（写缓存＋同步路由门结论与痕迹）＋ useNavigate 路由内跳转（replace；safeNext 防开放重定向口径不变）；登出/失效方向的整页跳保留（清状态的正道，不在测速路径上）。改后同探针：概览窗口请求 163→74（脚本 142→61，只剩一遍加载），设备链接出现 3178→2679ms、概览标题 3787→2998ms。
- **P2-4 预取收口**：外壳原预取在挂载 1.5s 后一拥而上（143 请求、119 个 JS，与首屏抢带宽）。改：订阅查询缓存，必须先观察到首屏在取数（isFetching>0）、再等它归零并持续静默 800ms、且浏览器空闲（requestIdleCallback）才开始；逐个预取（设备→内容→发布），空间页（maplibre）放最后。第一版没等「先观察到取数」就触发、等于没改，复测请求数仍约 160——已订正为现版并重测。
- **结果（我的 h2 口径，bac95f5 → 本轮最终版，各 3 跑中位）**：

| 指标            | dwell 0（点开就登）  | dwell 4000（停留 4 秒再登） |
| --------------- | -------------------- | --------------------------- |
| 登录 FCP        | 1112 → **720ms**     | 1136 → **760ms**            |
| 登录可交互      | 6147 → 2601ms        | 6003 → 2519ms               |
| 登录 JS         | 1131.8 → **167.4KB** | 同左                        |
| 概览用时        | 3323 → **2880ms**    | 3305 → **2259ms**           |
| 概览请求数      | 86 → **66**          | 92 → **75**                 |
| 切页·设备       | 2998 → 2185ms        | 1814 → **775ms**            |
| 切页·空间与点位 | 4670 → 2601ms        | 4321 → 1811ms               |
| 切页·内容与讲解 | 1704 → 1155ms        | 1501 → **965ms**            |
| 切页·发布       | 935 → 780ms          | 917 → 709ms                 |
| 切页·概览       | 807 → 624ms          | 705 → 650ms                 |

- 对照总控目标逐项交代（以总控 Caddy 口径复跑为准，我口径同向结论如下）：登录 JS ≤205KB ✓（167.4）；登录 FCP ≤1000ms ✓（720/760）；概览两口径不慢于 bac95f5 ✓（2880<3323、2259<3305——注意旧版基线自身在两轮交替跑里有 ±300ms 抖动，3025 与 3323 都是它）；概览请求数回到 ~90 ✓（66/75，已低于旧版）；dwell 后切设备 ≤1s ✓（775ms）。**未达的一项：登录可交互 ≤2000ms**——我口径 2601/2519ms，仍差约 500ms；余量在限速下登录接口往返（150ms 往返×数次）与 4 倍 CPU 节流下入口包解析执行，登录 JS 已从 1131.8KB 压到 167.4KB、再往下要动入口包结构（超出本单范围），如实列为未达，请总控在其口径下复核（其口径对 e07563a 读到 2271ms，与我口径同量级）。**空间切页 1811ms（dwell 口径）未达 1s**：瀑布账目——空间页分包已预取到位（P2-4 放在最后预取、dwell 后早已下完），余下是 maplibre 引擎启动、瓦片与字形请求、限速 CPU 下的首帧渲染，与第一轮返工 R10 的结论一致，非分包串行问题。

## P3 「实际版本」列溢出（几何断言六态）

- 改法（pages/devices.tsx 的 makeColumns，只作用于抽屉打开态）：让位列再加「求助能力」（此前已让健康/类型/空间）；最小宽名称 224→160、状态 152→136、实际版本 176→140（版本/名称单元格都是 truncate＋title 全串，收窄只多省略）。账要算全：列最小宽之和之外还有表格行内边距 px-2（16px）与边框——只降到 176/152 的中间版在 1280 宽仍溢出 6px，实测坐实后才收到现值。
- 验证：几何断言脚本（每单元格右缘 ≤ grid 可见右缘 且 scrollWidth ≤ clientWidth）在 1280/1366/1440 × 抽屉开/关六态：改前开态溢出 **182/96/22px**（1440 的 22px 与总控实测分毫不差，探针口径互证），改后六态全部 0px、余量 9px。截图 `docs/muse-shots/b1/rework2/table-{before,after}-{1280,1366,1440}-{open,closed}.png` 共 12 张。

## P4 每提交独立过 lint

- 纪律执行：本轮每个新提交推送前先对其文件跑 `biome check --write`。交付时另做逐提交回放——本机没有 git 传输通道（推送走 Git 数据接口），故用等价法：从接口逐个取回 14 个提交各自的文件版本，逐个按真实根 lint 的口径查（biome 全规则＋样式检查器同一套规则 checkSource）。基线 e07563a83f 的全量 lint 已经总控验绿，归纳成立。
- 回放结论：**两个提交当时不干净，都已用追加提交 c354fb53c8 修正、未改写历史**——① 34c869805a（P1）：墓碑回归测试一处 biome 格式问题（回放复现）；② 534451d07a（S6）：弹窗分行容器用了 gap-1.5，不在间距 token 阶梯上（样式检查判违规、类名静默失效），改 gap-2；该违规随 detail.tsx 被 5c4c7cfa37 继承、同样由 c354fb53c8 收口。其余 12 个提交逐个干净。
- 回放中排除的三个假象（逐一核实过）：docs 在 web/ 之外、本就不进根 lint（S8 的 md 表格对齐提示与 lint 无关）；packages/sdk/openapi.json 被 biome.json 显式排除（且大文件经接口取回为 0 字节，是抓取假象）；删除矩阵里既存的未用常量 OTHER 在 e07563a83f 时已是警告级存在、不判失败，本轮未动它。
- 修正后当前头全量 `pnpm lint`（biome＋样式检查 234 文件）通过（见验收节）。

## S4续 退役抽屉与设备页状态口径

- 改法：healthSummary（fleet.ts）对 lifecycle≠active 直接给「已退役，不再体检」（tone=unknown，抽屉与设备页健康区共用一处收口）；Upkeep 下次轮换只对在用设备算（detail.tsx）；Overview 位置区对退役设备只留「未标位置」、不给去标注/调整位置；设备列表抽屉对退役设备不渲染「预览这台设备」（devices.tsx）；设备页新增 DeviceStatus（device-page.tsx），页头与事实区两处状态统一：已退役一律 text-text-muted＋CircleDashed＋data-status="retired"，与列表 RowStatus 同口径，不再按 last_seen 顶绿勾。
- 验证：Playwright 五项断言全过（预览/自动轮换/心跳文案/调整位置不存在、健康口径正确），设备页页头 data-status="retired"。截图 rework2/s4-retired-drawer-1440.png、s4-retired-page-1440.png。

## S6 删除设备位按钮颜色与弹窗分行

- 根因：组件库 cx 只拼接不做冲突合并，ghost 变体的 text-text-secondary 与调用方的 text-status-danger 谁生效由样式表顺序决定，className 补色盖不住——不是漏写，是机制问题。
- 改法：@zhijing/ui 的 Button 新增 `dangerGhost` 变体（packages/ui/src/button.tsx），DeleteSlotButton 改用之（detail.tsx）；DangerCopy 增加可选 `lines`（field.ts），删设备位两种文案（未绑定两句/绑设备三句）逐条成行渲染，body 整串保持不变。
- 验证：按钮 computed color = rgb(186, 42, 82) 与 text-status-danger 一致；390 宽弹窗截图分行（rework2/s6-dialog-390.png、s6-dialog-1440.png）。

## S7 删设备位事务内复核绑定

- 改法：契约新增错误码 `DEVICE_SLOT_BINDING_CHANGED`（409，只增不改；packages/contract/src/errors/index.ts、api/device-fleet.ts，openapi 已重生成）；删除路由把预检绑定 id 作 expectedBoundDeviceId 传入，deleteSlot 在事务内查到当前绑定后先比对、不一致立即抛错且零写入（fleet.router.ts、fleet.pg.ts）。双闸仍在事务外先行（R1 口径不动），本条只堵确认→落库之间的换机竞态。
- 验证：device-delete-matrix 新增 2 例（期望随机 id、期望为空而实际有绑定）都回新错误码且设备仍在用、设备位仍在；期望一致正常删。矩阵 19/19 串行通过。

## S8 部署文档 install 两行（已随 843615fbf1 先行交付）

- `docs/部署与运维.md` 安装示例改两行口径：全新平台 `scripts/install.sh --new-seed`；已有平台先回填原种子再 `scripts/install.sh`，照旧版单行在新平台上会直接报错退出的问题消除。

## S9 内存上限未覆盖（如实标注）

- S1 的 api 内存实测只做到 192MP 级别（16000×12000 底图切片峰值 RSS 298MB），**没有覆盖 500MP 上限**；512MB 文件全量进内存的上传路径同样未实测。结论：**未覆盖上限，待正式机验证**——本轮不拿未测的数字充数。

## S10 上一轮回报表账面订正

- 已订正回本节上文「B1+B2 返工」节的提交表：总数 17→**19**，补上漏列的 c9b6f05b2a（R11 适配清单改写）与 e07563a83f（返工节回报本身）；并加注 R7 的抽屉列让位代码实际落在第 5 号提交 f4e0f4a846（R2）内、3393de7329 只动了 ui table.tsx。核对方法：远端 compare 5b8c2a1c3c...e07563a83f 实际 19 个提交，逐号对齐。

## 验收（本轮口径）

- `pnpm lint`（根：biome＋样式检查 234 文件）：**通过**（修正 c354fb53c8 之后）。
- `pnpm typecheck`：**34/34 通过**。
- `pnpm gen` 后与远端逐文件比对：**零差异**（openapi 的 S7 新错误码已随 5171b4e43e 入库）。
- api 全量（REQUIRE_DB_TESTS=1、TEST_REDIS_URL 在位、串行，两跑）：**测试 404 过＋3 跳、0 断言失败**（上轮 401＋3；新增＝P1 墓碑清理 1 例、S7 矩阵 2 例）。一个文件级例外如实交代：test/device-layer-refresh.pg.test.ts 两跑都在 afterAll 收尾钩子超 10s（pool.end() 在全量负载下排空慢），其 35 个测试本体全过、单跑该文件 35/35 全绿——是这台共享小机器（1.5 核）上的环境性收尾超时，该文件本轮未动。
- 单测：admin **532**、core **190**、ui **62**，与上轮同数全过（本轮无新增前端用例，新增用例都在 api 侧）。
- 迁移 `pnpm db:check-rollback`：**31 条升 → 回 → 升通过**（含新迁移 0033）。
- 禁用词扫描：**0**（返工三 Q5 订正：本行原文曾把三个禁用词原样列出，使全仓扫描实际为 1；已改掉，详见「B1+B2 返工三」Q5）。

## App 适配

**终端 App 无需改动**。本轮唯一契约变化是新增管理台错误码 DEVICE_SLOT_BINDING_CHANGED（终端不消费设备位删除接口）；P1 的墓碑保留期口径已同步进 `docs/App适配清单.md`（90 天后退回 DEVICE_AUTH_FAILED，现行 App 的令牌失败策略本就覆盖）。其余皆为后台界面、测速工具与文档。

# B1+B2 返工三

基线仍是返工二的 `70904e532b`，本轮在其上追加 12 个提交、只快进、不改写历史（提交链：Q3 `fd7fd2bd9f`、Q1 `26aac945b5`、Q2 四项 `0c59a10d8a` / `3545d1c618` / `1c8c98b1f6` / `3331da0645`、T1 `8960de4346`、T5 `267dbd580d`、T2 `8330ff4044`、T3 `f2cea54590`、T4 `e454fdc52d`，及本文档提交）。逐条如下，文件:行号以本轮交付树为准。

## Q1换人登录短暂看到上一个客户的数据（`26aac945b5`）

根因坐实：`476979c` 把登录改成站内跳转后页面不再重载，react-query 的数据缓存跨账号保留；路由门在页内跳回 /login 时缓存原样还在，乙登录后、乙的请求回来之前，界面拿甲的缓存渲染。

改了两处（任务书指定两处都改）：
- `web/apps/admin/src/auth/login-page.tsx:94`（done()）：applySession 之前先 `client.removeQueries({ predicate: (q) => q.queryKey[0]!== 'auth'})`——只清数据缓存，已下载的 JS 分包不受影响，P2 的性能收益保留。
- `web/apps/admin/src/router.tsx:89`（beforeLoad）：checkSession 得到 null、throw redirect('/login') 之前先 `queryClient.clear()`。

验证：新增 Playwright 用例 `web/tools/perf/cross-account-cache.ts`（验收工具，非产品代码）。本地库里按幂等 SQL 播种了第二个客户「乙验收客户」及其管理员与项目「乙客户导览项目」（本地验收虚构数据，不进任何提交）。按任务书四步走：甲登录进概览 → 页内 fetch POST /v1/auth/logout 令会话失效 → 点侧栏概览（页内跳登录页，window.__noReload 全程 =1，证明没有整页刷新）→ 乙登录并用 page.route 把 /v1/projects 等接口延迟 4 秒，断言延迟窗口内页面上没有甲的项目名。
- 改前（红）：`[4] 延迟窗口内页面出现甲项目名「端到端测试项目」: true`，泄漏上下文＝顶栏「正在管理 乙验收客户 端到端测试项目 E2E」；RESULT: FAIL。
- 改后（绿）：`[4] …: false`；落定后乙项目名可见、甲项目名不可见；RESULT: PASS。__noReload 仍为 1，站内跳转保留。

## Q2立即登录进概览与登录可交互（四项，逐项一提交）

我方口径与返工二相同：本地 h2 服务器分别挂 bac95f5 与本轮的 dist、API 共用同一构建、本机共享小机器（1.5 核），两版交替各跑 3 次取中位；绝对值有 ±400ms 级噪声，以下以「两版同场对比」为准，最终口径以总控的真 Caddy 复测为准。

### Q2-1 同波预热外壳＋按路由模板匹配（`0c59a10d8a`）
- 预热逻辑从 router 抽到新文件 `web/apps/admin/src/auth/route-warm.ts`（只放加载器注册表与动态 import，不静态引页面/外壳，登录页可安全引用）：`warmRouteChunks`（route-warm.ts:41）现在把 session-gate、app-shell 与目标页放进**同一波** import，不再等 session-gate 执行后才开始下外壳。
- 顺带修任务书点名的问题：pageLoaders 按路由模板登记（`/devices/$deviceId`），旧实现拿 location.pathname 直查必落空；新增 `matchLoader`（route-warm.ts:21）先精确命中、再按路径段模板匹配（$ 段通配）。
- 同场对比（ab q21）：dwell 0 概览 3312→2877ms、请求数 87→74；dwell 4000 概览 3029→1673ms、请求数 92→69。

### Q2-2 登录动作一开始就预热（`3545d1c618`）
- `login-page.tsx:85` 定义 warmTarget（warmRouteChunks(safeNext(next)))；调用点：密码提交:106、验证码提交:129、账号输入框第一次有输入:212——都在登录请求发出之前，分包下载与登录请求并行，不再等登录页约 2.4s 的空闲预取。
- 同场对比（ab q22）：可交互 dwell 0 2530→2448ms、dwell 4000 2436→2378ms；JS 仍 168KB。

### Q2-3 无登录痕迹时 login-route 与会话检查并行（`1c8c98b1f6`）
- route-warm 新增 `warmLoginChunk()`（route-warm.ts:52）；router beforeLoad 在无 zj.signed-in 痕迹时与 checkSession **并行**发起 login-route 分包 import（router.tsx:83），不再等 401 回来才下。
- 同场对比（ab q23）：可交互 dwell 0 2448→2060ms、dwell 4000 2378→2025ms；概览 dwell 0 2593ms、dwell 4000 1775ms；FCP 748/656ms；JS 168.1KB（未回涨）。

### Q2-4 geist 字体 preload（`3331da0645`）
- `web/apps/admin/vite.config.ts:104` 新增 fontPreload 构建插件（:123 注册；apply build、transformIndexHtml 后置）：从构建产物里找 geist 可变字体 woff2，在 index.html 的 </head> 前注入 `<link rel="preload" as="font" type="font/woff2" crossorigin>`，产物里没有该字体时静默跳过。实测 dist/index.html 已注入（href 为构建产物实际文件名 geist-variable-*.woff2，约 68KB；该字体是单个可变字体文件、无拉丁子集拆分，预载的就是它本体）。
- 同场对比（ab q24）：概览 dwell 0 2928→2282ms、dwell 4000 2962→2030ms；可交互 2157/2134ms；FCP 756/760ms；JS 168.2KB。

### Q2 汇总（我方口径，bac95f5 → 本轮最终树）
| 口径 | bac95f5 | 本轮 | 目标 |
| --- | --- | --- | --- |
| 立即登录→概览 | 2928–3424ms | 2282–2593ms | 不慢于 bac95f5 ✓ |
| 停留 4 秒→概览 | 2962–3155ms | 1775–2030ms | 不慢于 bac95f5 ✓ |
| 登录可交互 | — | 2025–2157ms | ≤2000ms：贴线，个别跑次略超（见下） |
| 登录 FCP | 1080–1368ms | 656–760ms | ≤1000ms ✓ |
| 登录页 JS | 1131.8KB | 168.1–168.2KB | ≤205KB ✓ |

如实交代：可交互在我方口径下是 2025–2157ms，贴着 2000ms 线、个别跑次略超，不写「稳定达标」——四项瀑布改造（同波外壳、提交即预热、无痕迹并行、字体预载）已全部落地且每项都有同场改善，剩余差值在本机共享 CPU 的噪声带内；是否达标以总控真 Caddy、绑核口径的复测为准。空间页本轮未单独测：其剩余时间在地图引擎、瓦片与字形（任务书口径），登录链路已不是它的前置等待。

## Q3删除设备位事务先锁行再复核（`fd7fd2bd9f`）

- `web/apps/api/src/modules/device/fleet.pg.ts`：#slotRow 增加 lock 选项（:1293，`.for('update')`，与 #bind 的锁法同款）；deleteSlot 在事务一开始就以 lock 方式取设备位行（:1651），**之后**才查绑定设备并与调用方预期比对——激活事务若正持有同一行锁并插入未提交的新设备，删位会等锁，等其提交后复核必然看到新绑定，返回 DEVICE_SLOT_BINDING_CHANGED，设备位不删。
- 矩阵新增竞态反例（`web/apps/api/test/device-delete-matrix.pg.test.ts:609`）：连接 A 开事务 select … for update 锁位、插入在役设备不提交；连接 B 发起 deleteSlot（带退役权限＋二次验证）；A 随后提交。
- 改前（红，70904e532b 逻辑）：`expected 'DELETED' to be 'DEVICE_SLOT_BINDING_CHANGED'`——删位照常成功、在役设备挂在已删设备位上；矩阵 19 过 1 败。
- 改后（绿）：反例返回 DEVICE_SLOT_BINDING_CHANGED、设备位保留；矩阵 **20/20** 全过。

## Q4P4 订正与本轮自检口径

订正返工二回报的错误陈述：返工二 15 个提交里 **13 个在各自检出点整仓 `pnpm lint` 不通过**——`34c8698` 引入的测试文件格式问题一路带到 `ee49da3`，直到 `c354fb5` 才修好；我当时写的「其余 12 个提交逐个干净」不成立，中间 11 个都继承了同一个错误。错因在自检方法：我当时用「取回每个提交改过的文件单独查」代替了「在该提交的整仓检出上跑 lint」——坏文件只要在树里，后续每个检出点都会被它毒到，逐文件查恰好查不出来。已推的提交不改写（本轮全部为追加提交）。

本轮按任务书口径执行：每个新提交提交前先对改动文件跑 `pnpm exec biome check --write`、再跑整仓 `pnpm lint`，通过才提交；交付前逐个检出整仓回放（本地镜像提交链与远端 muse/backend 的提交逐文件对应，回放命令即任务书给的循环、基点换成本地同步点）：**11 个代码提交全部 PASS、0 个 FAIL**。

## Q5两处（随本文档提交）

- `docs/muse-report.md` 返工二验收节里「禁用词」那一行原文把三个词原样列了出来——那一行本身使全仓扫描结果是 1 不是 0（且返工二的扫描跑在追加该节之前、追加后没有复扫，是双重疏漏）。已改成不列词的写法（见该节现行文字）；本节追加后对全仓（含 docs）重新扫描，结果 **0**。
- `docs/App适配清单.md` B2 第 4 条「契约纯附加」已补一句：deviceSlot.delete 新增错误码 DEVICE_SLOT_BINDING_CHANGED（409，管理台用，终端不消费），并注明触发场景。

## T1–T5

- **T1**（`8960de4346`）`web/apps/admin/index.html:104`：静态骨架左上角的近黑方块换成内联真标记 SVG（与 favicon 同一几何，朱砂底 #B4412A＝accent.fill 本值，40×40），不再黑→红跳变、内容不再下移。拦截 JS 分包截骨架图验过（`docs/muse-shots/b1/rework3/boot-skeleton-logo.png`）。
- **T2**（`8330ff4044`）：已退役设备收警报——设备列表行（`devices.tsx:184`）与设备页「设备位配置」（`device-page.tsx:521`）的「未标位置」徽标在绑定设备已退役时由 danger 改 neutral；设备页「生效的定制」块在已退役时不再渲染「改这台的定制」链接（`device-page.tsx:673` 起）。实测退役设备页：改定制链接不存在、页头状态为已退役（`docs/muse-shots/b1/rework3/retired-device-page.png`）。设备位抽屉内的位置徽标属设备位自身配置（换机不换位、下一台还要用），不在本项范围，保持不变。
- **T3**（`f2cea54590`）：`web/packages/ui/src/badge.tsx:73` 起 Status 加 `size` 参数（默认 'small'，字号类只按档出一档）；`device-page.tsx:53` 起本地 DeviceStatus 同步加 size 并透传、退役分支按同一档；页头调用改 `size="body"` 并去掉 className 里的 text-body（`device-page.tsx:609`）。Playwright 计算样式实测：页头状态 13px → **14px**（类串只剩 text-body 一档），健康块等默认调用仍 13px，已退役页头同样 14px（`docs/muse-shots/b1/rework3/device-page-status-body.png`）。
- **T4**（`e454fdc52d`）`devices.tsx:166` 起：抽屉打开时「未标位置」整块徽标缩成 8px 圆点（title 与 aria-label 保留文义），颜色跟 T2 口径（在役红、退役灰）；抽屉关闭时仍是整块徽标。1280 宽实测截图：两行设备位名可见长度明显变长（`docs/muse-shots/b1/rework3/list-1280-drawer-badge-dot.png`）。
- **T5**（`267dbd580d`）`index.html` 骨架样式注释里补色值对应表：#B4412A＝accent.fill（brand.seal）本值；灰条 #e7e5e4/#292524 ≈ surface.raised（#F0F0EE/#242422）近似；文字 #57534e/#a8a29e ≈ text.secondary（#52524F/#A1A1A0）近似——换主题照表同步，不会漏改。

## 验收（本轮口径）

- `pnpm lint`（根：biome＋样式检查 235 文件）：**通过**；每个新提交单独检出的整仓 lint 回放 11/11 通过（见 Q4）。
- `pnpm typecheck`：**通过**。
- `pnpm gen` 后工作树比对：**零差异**（本轮无契约变化）。
- api 全量（REQUIRE_DB_TESTS=1、TEST_REDIS_URL 在位、串行）：**405 过＋3 跳、0 失败**（文件 46 过＋1 跳；上轮 404＋3，新增 1 例即 Q3 竞态反例）。返工二交代过的 device-layer-refresh 收尾超时本轮全量未复现。
- 单测：admin **533**、core **190**、ui **62**，全过。admin 较上轮 532 多 1 例，出处已坐实：`apps/admin/test/charset.test.ts` 按源文件逐个生成用例（每个源文件查一遍字体子集覆盖），本轮新增源文件 route-warm.ts 使该文件用例 221→222；在 70904e532b 树上同口径复跑为 532，对照无误。
- 迁移 `pnpm db:check-rollback`：**31 条升 → 回 → 升通过**（本轮无新迁移）。
- 禁用词：全仓（含 docs）扫描 **0**（在本节追加之后复扫）。

## App 适配

**终端 App 无需改动**。本轮无契约变化：Q3 只是服务端事务锁序修正，DEVICE_SLOT_BINDING_CHANGED 是 S7 已新增的错误码、本轮让它在竞态下真正触发，已按 Q5 补记进 `docs/App适配清单.md`。其余为后台界面、性能与文档。

---

## B1+B2 返工四

分支 `muse/backend`，在返工三头 `0761cbfa00` 上追加提交（只快进）。必改 1 项（R1）＋建议 2 项（R2、R3）全部完成。

### R1【必改】Q3 的锁引入死锁：统一加锁顺序「先设备位、后设备与凭据」

按任务书建议做法 a 统一锁顺序（未做兜底重试 b：重试是掩盖，顺序不一致才是根因，总控的变异验证也是只补锁即 0 死锁）。

- 新增 `#lockSlot`（只锁行不读数）：`web/apps/api/src/modules/device/fleet.pg.ts:1315`。不带 deletedAt/可见范围过滤、查不到不抛错——设备指着已软删设备位是存量事实，不能让退役/删设备因此新多一个失败面（与会抛错的 #slotRow 分工不同，注释里写明了）。
- `revokeDevice`：读出设备行之后、改凭据之前先锁设备位：`fleet.pg.ts:1836-1839`。
- `deleteDevice`：同一处口径：`fleet.pg.ts:1925` 起、锁在 :1930。
- `#bind` 硬件挪位分支：退役旧设备之前，把旧设备所在的旧位按 id 排序逐个锁齐（目标位已在事务开头锁住）：`fleet.pg.ts:656-665`。
- `deleteSlot` 的 Q3 注释里写明全仓统一顺序与三条路径的对齐情况，今后新增路径照此办理：`fleet.pg.ts:1677-1685`。

验证（`web/apps/api/test/device-delete-matrix.pg.test.ts:664/706/755` 新增三条，矩阵 20→23 例）：

- 改前红：模拟一（按 revokeDevice 旧顺序：凭据→设备→设备位）与模拟二（按 #bind 旧顺序）的 deleteSlot 均被 PostgreSQL 判 40P01；真服务并发 20 轮（revokeDevice 与 deleteSlot 连带退役 Promise.all）**19/20 轮死锁**（分布：delete 侧 40P01×18、revoke 侧 40P01×1、干净收尾仅 1 轮），该用例耗时 21.3s（死锁检测等待的信号与任务书一致）。注：两条模拟用例按任务书要求已在改后同步改成新顺序书写，与 fleet.pg 实现互相引用注释、同步维护；硬证据是第三条真并发。
- 改后绿：真并发 20 轮 **40P01 出现 0 次**，分布 revoke OK 20、delete OK 18、delete DEVICE_SLOT_BINDING_CHANGED 2（输的一方拿到业务冲突码，属预期），耗时降到 2.9s；两条模拟均以 BINDING_CHANGED 收场、无 40P01；返工三的 Q3 竞态反例照样绿（先锁位复核的保护未受影响）；矩阵全量 23/23。

### R2【建议】登录可交互：providers 一批提前（两项分开提交）

我这边是本地 h2 口径、同场交替 3 次取中位，旧腿换成本轮基线 `0761cbf` 的 dist（不是 bac95f5）；绝对值只看同场对比，最终以总控真 Caddy 口径为准。

- 第 1 项（提交 `641d67c86a`）：`web/apps/admin/src/auth/route-warm.ts:41` 新增 `warmProvidersChunk()`，并入 `warmRouteChunks`（:53）与 `warmLoginChunk`（:67）两个预热入口——beforeLoad 两个分支调用预热时，都与 checkSession 同时发起 providers 一批（providers、provider-base、tokens、dist 小包），不再等会话回来（实测旧时序约 1.44s 才发起）。同场对比：立即登录可交互 2237→2062ms（约省 175ms，与预估同量级）；停留 4 秒口径可交互 2070→2142（停留期空闲预取两版都会把这批下完，差异在本机 ±400ms 噪声带内）；进概览 2702→2666、1810→1579 不慢于基线；FCP 780→760、740→752；登录 JS 168KB 不变。
- 第 2 项（提交 `540ede0d23`）：`web/apps/admin/vite.config.ts:135` 新增 `loginChunkPreload` 构建插件（与字体预载同一思路）：从构建产物找 login-route、providers 两批，沿**静态** imports 展开两层（provider-base 还带着 tokens 与三个 dist 小包，不展开它们同样执行不了），注入 `<link rel="modulepreload">`。只跟静态 imports、不跟 dynamicImports——providers 动态引的 motion 分包是登录后完整版 Provider 才用的，预载它会撑大登录 JS。实测 dist/index.html 的 modulepreload 9→31 条，新增的正是 login-route、providers、provider-base、tokens、dist 小包等登录渲染必需文件，motion 不在其中，入口本体不重复注入。同场对比：立即登录可交互 2247→2011ms，停留 4 秒 2089→1968ms；登录 JS 168KB 不变（这批文件本来就要下，只是提前）；FCP 与进概览在本机噪声带内无方向性变化。
- 两项合计：可交互从基线约 2237–2247 降到 **2011（立即）/ 1968（停留 4 秒）**，进概览两口径不慢于基线，FCP 同场中位 ≤1000，登录 JS 168KB ≤205KB。诚实口径：立即口径 2011 仍贴 2000 线、本机噪声带 ±400ms，我这边只能说到达目标线附近，不能代替总控绑核 Caddy 的定论。第 3 项（入口约 360ms 解析执行）已查：入口包只含 React、路由与错误页，静态依赖都是运行时小包，没有可再挪进懒加载的大块，未动。

### R3【建议】启动骨架接续＋几何对齐

- 新增 `web/apps/admin/src/shell/boot-skeleton.tsx`（全文 25 行）：BootSkeleton 与 index.html 静态骨架同一套样子（真标记 LogoMark、说明文字、两条灰条），只引图标包与全局样式类，不引任何懒分包。
- `web/apps/admin/src/router.tsx:45` 根路由 `pendingComponent: BootSkeleton, pendingMs: 0`（静态骨架被 React 换掉的那一刻就接上）；`:355` 路由器 `defaultPendingComponent: BootSkeleton`（其余页面切换仍走原 defaultPendingMs=300，行为不变）。
- `web/apps/admin/index.html:67` 静态骨架标记 40→48px；`:70` `@media (min-width: 1280px)` 时偏移 32px（窄屏仍 24px），与登录页 AuthLayout 的 px-6 pt-6 / desktop:px-8 pt-8 对齐。

验证（Playwright 本地口径，截图 `docs/muse-shots/b1/rework4/`）：拦 JS 停住静态骨架量几何——1440 宽 padding 32px、标记 48×48 位于 (32,32)；390 宽 padding 24px、标记 48×48 位于 (24,24)，与登录页一致（r3-boot-1440.png、r3-boot-390.png）。空白帧探针：限速 150ms/4Mbps/CPU 4x 下每 40ms 采一帧，从导航到登录表单出现共 41 帧，空白帧（#root 无子元素，或无骨架、无表单）**0 帧**；表单在该口径下约 1907ms 出现（r3-login-1440.png）。

### 验收（交付树全量）

- 构建 `pnpm build` 过；`pnpm lint` 过（样式检查 236 个文件，+1 为新增的 boot-skeleton.tsx）；`pnpm typecheck` 过；`pnpm gen` 零差异。
- 测试：api 全量串行（REQUIRE_DB_TESTS=1 + TEST_REDIS_URL）**408 通过＋3 跳过、0 失败**（46 文件过/1 跳过；较返工三 405 多的 3 例即 R1 三条死锁用例）；admin **534**（较 533 多 1 例：charset 测试按源文件生成用例，新增 boot-skeleton.tsx 所致，与返工三 route-warm.ts 的 +1 同机制）；core 190；ui 62；迁移 `pnpm db:check-rollback` 31 条升-回-升过（本轮无新迁移）。
- 逐提交 lint 回放（Q4 口径，临时 worktree 逐个检出整仓跑）：本轮 4 个提交 **4/4 全部通过**，跑完树恢复到 HEAD。
- Q1 回归：`web/tools/perf/cross-account-cache.ts` 在交付树上复跑 **PASS**（双客户、乙接口延迟 4 秒，延迟窗口内无甲数据，__noReload=1 确认页内跳转）。
- 禁用词：全仓（含 docs）扫描 **0**（在本节追加之后复扫）。

## App 适配（返工四）

**终端 App 无需改动**。本轮无契约变化：R1 是服务端事务内部锁顺序，R2/R3 是后台首屏加载与骨架呈现；无新增错误码、无字段增减。

---

## B1+B2 返工五

分支 `muse/backend`，在返工四头 `adc93ae3e9` 上追加提交（只快进）。必改 3 项（P1、P2、P3）＋建议 2 项（T1 随 P1、T2）全部完成。

### P1【必改】根路由 pendingMinMs 归零（500ms 下限拖慢登录）

复验判得对：返工四只设了 `pendingMs: 0`，漏了 `pendingMinMs`——路由器默认下限 500ms，React 骨架一显示就至少挂 500ms，登录表单被硬拖后约 0.5s。

- 改动：`web/apps/admin/src/router.tsx:51` 根路由补 `pendingMinMs: 0`，注释（:45 起）写明根因与复验的逐帧证据（骨架与表单出现时刻差约 560ms）。
- 第 2 项（可选，做了）：BootSkeleton 说明文字改系统字体（见 T1），量出来的数在 T1 项下。
- 验证（本地 h2 口径，旧腿以 0761cbf 内容重建 dist 并先验可正常打开登录页，交替 3 次取中位）：第一场（提交 P1 时）立即登录可交互 2487→2142（同场降约 345ms，与总控对照构建的约 400ms 同量级）、停留 4 秒 2195→2171；终版全量复测第二场：立即 2178→2156、停留 4 秒 2180→2026。本机今晚负载波动大（同一旧腿两场基线 2487↔2178，相差约 300ms），我这边口径只能确认机制与方向，绝对值仍以总控绑核真 Caddy 为准（他对照构建 1882/1960）。空白帧复测（限速 150ms/4Mbps/CPU 4x、每 40ms 采样）：60 帧、空白帧 **0**，表单约 1780ms 出现。

### P2【必改】去掉 defaultPendingComponent（冷切页冒整屏启动骨架）

- 改动：`web/apps/admin/src/router.tsx:358` 起注释说明，删掉 `defaultPendingComponent: BootSkeleton`。启动骨架只留在根路由接静态骨架；应用内切页不设 pending 组件，保持 0761cbf 的旧行为（等新页时保留当前页），appRoute 重查会话走同一条路、外壳不被替换。未另做轻骨架：旧行为本身就没有回退，加骨架反而要再证明不拖慢，没必要。
- 验证（Playwright 本地口径，CDP 限速同上，每 40ms 采样查 `main [aria-busy] svg` 与外壳在否）：1440 登录后点侧栏「设置」——112 帧，main 内骨架 svg **0** 帧、全页骨架 svg 0 帧、外壳缺失 0 帧，落点 /settings/members；390 用 history.pushState＋popstate 切「空间与点位」——65 帧同样全 0，落点 /space。截图 `docs/muse-shots/b1/rework5/`。

### P3【必改】Redis 断线时 api 进程崩溃（duplicate 客户端无 error 监听）

- grep 全仓确认生产代码只有两处 duplicate：`web/apps/api/src/infra/infrastructure.ts`（Hub 订阅客户端）与 `web/apps/api/src/server.ts`（上行独占连接）。
- 改动：`infrastructure.ts:71` 新增 `logRedisErrors`（限频 warn，30 秒一条，与主客户端原口径一致）、`:81` 新增 `duplicateRedisClient`（复制＋挂监听）；主客户端原内联监听改走同一函数；Hub 改用 duplicateRedisClient（infrastructure.ts 内）；`server.ts:367` uplinkRedis 改用 duplicateRedisClient。注释把事故原理写在 logRedisErrors 上：无监听时 emit('error') 直接抛、进程退出。
- 验证：先在本地复现事故构造（裸 duplicate、无监听，CLIENT KILL 杀其连接）——进程打出 `Unhandled 'error' event` / `SocketClosedUnexpectedlyError` 并以 exit 1 退出，与正式机日志逐字一致。新增集成测试 `web/apps/api/test/redis-resilience.test.ts`（全文）：用生产同一构造路径（duplicateRedisClient）建 RedisRealtimeHub 订阅客户端，按连接名从服务端精确 CLIENT KILL 杀掉订阅连接，断言无未捕获异常、自动重连、重连后订阅恢复投递（基线与恢复后各收到一条事件），并直接断言 duplicate 客户端身上有 error 监听——绿（377ms）。SSE /v1/realtime/stream 消费的正是该 Hub；上行连接共用同一构造助手、同源崩溃模式已堵（上行消费的恢复靠客户端重连＋消费者原有循环，本次未单独造上行杀连接用例，如实说明）。

### T1【建议】两副骨架观感统一（随 P1 第 2 项一起做）

- `web/apps/admin/src/shell/boot-skeleton.tsx:24`：BootSkeleton 说明文字的字体栈改与静态骨架 .zj-boot span 逐字一致的系统字体（inline style；字体栈不是设计 token）。效果量得出：限速口径下，改前中文 Web 字体（zj-noto-sans-sc-400，635KB）请求在 **1324ms** 发起（骨架窗口内，和登录分包抢带宽，与总控观察的约 1.22s 同位）；改后整个登录加载过程无该字体请求（表单自身渲染才按需触发）。
- `web/apps/admin/index.html`：静态骨架灰条/文字字面值从石色近似改为 token 本值（灰条 surface.raised #F0F0EE/#242422，文字 text.secondary #52524F/#A1A1A0），T5 对应表注释同步由「近似」改为「本值」。至此两副骨架字体、颜色逐像素一致。

### T2【建议】#bind 目标位与旧位一次排序锁齐

- 改动：`web/apps/api/src/modules/device/fleet.pg.ts:601` 起。事务开头先预读 occupying（只查 slotId）定出锁集合＝{目标位}∪{旧设备所在旧位}，`:618` 去重排序后一趟 #lockSlot 锁完；目标位整行随后带锁复读（自有锁重入无碍），注册认领、occupying 复读都排在锁齐之后，onSlot 判定/配额/退役名单以复读为准（语义与改前一致）；预读与锁齐之间新激活进来、复读才出现的设备位走增量补锁（:669 起，极小概率、代码注明）。返工四的「旧位后补」代码块删除。矩阵「R1 死锁二」用例与注释本来就写的是「新位加旧位一起排序」，本次实现与之对齐，未改测试。
- 验证：device-delete-matrix 23 例全过（含 R1 真并发 20 轮：revoke OK 20、delete OK 18、BINDING_CHANGED 2、40P01 零）；device-fleet、device-lifecycle 一并复跑，三文件共 55 例全过，激活/认领/换机/挪位主流程无回退。

### 验收（交付树全量）

- 构建 `pnpm build` 过；`pnpm lint` 过（样式检查 236 个文件）；`pnpm typecheck` 过；`pnpm gen` 零差异。
- 测试：api 全量串行（REQUIRE_DB_TESTS=1 + TEST_REDIS_URL）**409 通过＋3 跳过、0 失败**（47 文件过/1 跳过；较返工四 408 多的 1 例即 P3 韧性测试）；admin **534**；core **190**；ui **62**；迁移 `pnpm db:check-rollback` 31 条升-回-升过（本轮无新迁移）。
- 逐提交 lint 回放（Q4 口径，临时 worktree 逐个检出整仓跑）：本轮 6 个提交（含本回报提交）**6/6 全部通过**，跑完树恢复到 HEAD。
- Q1 回归：`web/tools/perf/cross-account-cache.ts` 在交付树上复跑 **PASS**（延迟窗口内无甲数据，__noReload=1）。
- 禁用词：全仓（含 docs）扫描 **0**（在本节追加之后复扫）。

## App 适配（返工五）

**终端 App 无需改动**。本轮无契约变化：P1/P2 是后台首屏与切页的 pending 行为，P3 是服务端进程韧性（`docs/App适配清单.md` 已按要求补记：P3 不影响 App 协议、无需适配），T2 是服务端事务内部锁策略，激活协议不变。
