# 对比度报告

> 由 web/packages/tokens/tokens.source.json 生成（在 web/ 下运行 pnpm gen），勿手改。门槛：文字 ≥4.5:1（WCAG AA 正文），焦点环 ≥3:1（WCAG 1.4.11）。
> 半透明底（如 accent.subtle）先叠在 surface.card 上再计算。

全部 158 项达标。

## 浅色

| 前景                  | 背景                                        | 对比度 | 门槛 | 用途                                                 |
| --------------------- | ------------------------------------------- | ------ | ---- | ---------------------------------------------------- |
| text.primary          | surface.sidebar                             | 16.30  | 4.5  | 主文字                                               |
| text.secondary        | surface.sidebar                             | 7.12   | 4.5  | 次文字                                               |
| text.muted            | surface.sidebar                             | 4.72   | 4.5  | 弱文字（说明、元信息）                               |
| accent.primary        | surface.sidebar                             | 5.11   | 4.5  | 朱砂文字：关键数字、"您在这里"                       |
| status.success        | surface.sidebar                             | 4.99   | 4.5  | 成功文字与图标                                       |
| status.warning        | surface.sidebar                             | 5.18   | 4.5  | 警告文字与图标                                       |
| status.danger         | surface.sidebar                             | 5.39   | 4.5  | 危险文字与图标                                       |
| status.info           | surface.sidebar                             | 6.04   | 4.5  | 信息文字与图标（石青）                               |
| accent.secondary      | surface.sidebar                             | 6.04   | 4.5  | 文字链接、地图选中项说明（石青）                     |
| focus.ring            | surface.sidebar                             | 16.30  | 3    | 焦点环（非文字，WCAG 1.4.11 ≥3:1）                   |
| text.primary          | surface.page                                | 17.19  | 4.5  | 主文字                                               |
| text.secondary        | surface.page                                | 7.51   | 4.5  | 次文字                                               |
| text.muted            | surface.page                                | 4.98   | 4.5  | 弱文字（说明、元信息）                               |
| accent.primary        | surface.page                                | 5.39   | 4.5  | 朱砂文字：关键数字、"您在这里"                       |
| status.success        | surface.page                                | 5.26   | 4.5  | 成功文字与图标                                       |
| status.warning        | surface.page                                | 5.46   | 4.5  | 警告文字与图标                                       |
| status.danger         | surface.page                                | 5.68   | 4.5  | 危险文字与图标                                       |
| status.info           | surface.page                                | 6.37   | 4.5  | 信息文字与图标（石青）                               |
| accent.secondary      | surface.page                                | 6.37   | 4.5  | 文字链接、地图选中项说明（石青）                     |
| focus.ring            | surface.page                                | 17.19  | 3    | 焦点环（非文字，WCAG 1.4.11 ≥3:1）                   |
| text.primary          | surface.card                                | 17.95  | 4.5  | 主文字                                               |
| text.secondary        | surface.card                                | 7.84   | 4.5  | 次文字                                               |
| text.muted            | surface.card                                | 5.20   | 4.5  | 弱文字（说明、元信息）                               |
| accent.primary        | surface.card                                | 5.63   | 4.5  | 朱砂文字：关键数字、"您在这里"                       |
| status.success        | surface.card                                | 5.49   | 4.5  | 成功文字与图标                                       |
| status.warning        | surface.card                                | 5.70   | 4.5  | 警告文字与图标                                       |
| status.danger         | surface.card                                | 5.93   | 4.5  | 危险文字与图标                                       |
| status.info           | surface.card                                | 6.66   | 4.5  | 信息文字与图标（石青）                               |
| accent.secondary      | surface.card                                | 6.66   | 4.5  | 文字链接、地图选中项说明（石青）                     |
| focus.ring            | surface.card                                | 17.95  | 3    | 焦点环（非文字，WCAG 1.4.11 ≥3:1）                   |
| text.primary          | surface.raised                              | 15.73  | 4.5  | 主文字                                               |
| text.secondary        | surface.raised                              | 6.87   | 4.5  | 次文字                                               |
| text.muted            | surface.raised                              | 4.56   | 4.5  | 弱文字（说明、元信息）                               |
| accent.primary        | surface.raised                              | 4.93   | 4.5  | 朱砂文字：关键数字、"您在这里"                       |
| status.success        | surface.raised                              | 4.81   | 4.5  | 成功文字与图标                                       |
| status.warning        | surface.raised                              | 5.00   | 4.5  | 警告文字与图标                                       |
| status.danger         | surface.raised                              | 5.20   | 4.5  | 危险文字与图标                                       |
| status.info           | surface.raised                              | 5.83   | 4.5  | 信息文字与图标（石青）                               |
| accent.secondary      | surface.raised                              | 5.83   | 4.5  | 文字链接、地图选中项说明（石青）                     |
| focus.ring            | surface.raised                              | 15.73  | 3    | 焦点环（非文字，WCAG 1.4.11 ≥3:1）                   |
| text.primary          | surface.hover（叠在 surface.raised）        | 14.50  | 4.5  | 悬停行、菜单项上的主文字                             |
| text.secondary        | surface.hover（叠在 surface.card）          | 7.25   | 4.5  | 悬停行、菜单项上的次文字                             |
| text.muted            | surface.hover（叠在 surface.card）          | 4.81   | 4.5  | 悬停行上的弱文字（元信息）                           |
| text.inverse          | surface.inverse                             | 17.19  | 4.5  | 主按钮：墨底白字                                     |
| text.inverse          | surface.inverseHover                        | 14.89  | 4.5  | 主按钮悬停                                           |
| accent.onFill         | accent.fill                                 | 5.63   | 4.5  | 发布按钮：朱砂上的白字                               |
| accent.onFill         | accent.fillHover                            | 6.90   | 4.5  | 发布按钮悬停                                         |
| status.onDangerFill   | status.dangerFill                           | 5.93   | 4.5  | 危险按钮上的白字                                     |
| status.onDangerFill   | status.dangerFillHover                      | 7.58   | 4.5  | 危险按钮悬停                                         |
| accent.primary        | accent.subtle（叠在 surface.card）          | 5.02   | 4.5  | 选中态：浅朱砂底上的朱砂字                           |
| status.success        | status.successSubtle（叠在 surface.card）   | 4.93   | 4.5  | 成功徽标                                             |
| status.warning        | status.warningSubtle（叠在 surface.card）   | 5.11   | 4.5  | 警告徽标                                             |
| status.danger         | status.dangerSubtle（叠在 surface.card）    | 5.23   | 4.5  | 危险徽标                                             |
| status.info           | status.infoSubtle（叠在 surface.card）      | 5.92   | 4.5  | 信息徽标、信息提示条                                 |
| accent.secondaryHover | surface.card                                | 8.02   | 4.5  | 文字链接悬停                                         |
| accent.secondary      | accent.secondarySubtle（叠在 surface.card） | 5.92   | 4.5  | 石青浅底上的石青字                                   |
| brand.onSeal          | brand.seal                                  | 5.63   | 4.5  | 品牌印面上的白色小径（logo、图标）                   |
| tag.cinnabar.text     | tag.cinnabar.bg（叠在 surface.card）        | 5.97   | 4.5  | 标签「朱砂」：浅底同色加深字                         |
| tag.ochre.text        | tag.ochre.bg（叠在 surface.card）           | 6.09   | 4.5  | 标签「赭石」：浅底同色加深字                         |
| tag.gamboge.text      | tag.gamboge.bg（叠在 surface.card）         | 6.37   | 4.5  | 标签「藤黄」：浅底同色加深字                         |
| tag.malachite.text    | tag.malachite.bg（叠在 surface.card）       | 5.96   | 4.5  | 标签「石绿」：浅底同色加深字                         |
| tag.azurite.text      | tag.azurite.bg（叠在 surface.card）         | 6.93   | 4.5  | 标签「石青」：浅底同色加深字                         |
| tag.sky.text          | tag.sky.bg（叠在 surface.card）             | 5.27   | 4.5  | 标签「天青」：浅底同色加深字                         |
| tag.rouge.text        | tag.rouge.bg（叠在 surface.card）           | 6.12   | 4.5  | 标签「胭脂」：浅底同色加深字                         |
| tag.ink.text          | tag.ink.bg（叠在 surface.card）             | 9.10   | 4.5  | 标签「墨」：浅底同色加深字                           |
| dataviz.1             | surface.card                                | 6.01   | 3    | 数据色 1：图形对卡片 ≥3:1                            |
| dataviz.2             | surface.card                                | 1.92   | 1.8  | 数据色 2：只做带标签的面积填充，不做细线（豁免 3:1） |
| dataviz.3             | surface.card                                | 4.95   | 3    | 数据色 3：图形对卡片 ≥3:1                            |
| dataviz.4             | surface.card                                | 4.25   | 3    | 数据色 4：图形对卡片 ≥3:1                            |
| dataviz.5             | surface.card                                | 1.98   | 1.8  | 数据色 5：只做带标签的面积填充，不做细线（豁免 3:1） |
| dataviz.6             | surface.card                                | 10.72  | 3    | 数据色 6：图形对卡片 ≥3:1                            |
| dataviz.7             | surface.card                                | 3.65   | 3    | 数据色 7：图形对卡片 ≥3:1                            |
| dataviz.8             | surface.card                                | 13.36  | 3    | 数据色 8：图形对卡片 ≥3:1                            |
| map.poi               | surface.card                                | 17.95  | 3    | 地图标记与路线（图形 ≥3:1）                          |
| map.selected          | surface.card                                | 6.66   | 3    | 地图标记与路线（图形 ≥3:1）                          |
| map.youAreHere        | surface.card                                | 5.63   | 3    | 地图标记与路线（图形 ≥3:1）                          |
| map.device            | surface.card                                | 17.95  | 3    | 地图标记与路线（图形 ≥3:1）                          |
| map.route             | surface.card                                | 6.66   | 3    | 地图标记与路线（图形 ≥3:1）                          |
| map.poi               | map.poiRing                                 | 17.95  | 3    | 点位标记与白描边                                     |

## 深色

| 前景                  | 背景                                        | 对比度 | 门槛 | 用途                               |
| --------------------- | ------------------------------------------- | ------ | ---- | ---------------------------------- |
| text.primary          | surface.sidebar                             | 16.37  | 4.5  | 主文字                             |
| text.secondary        | surface.sidebar                             | 7.42   | 4.5  | 次文字                             |
| text.muted            | surface.sidebar                             | 5.60   | 4.5  | 弱文字（说明、元信息）             |
| accent.primary        | surface.sidebar                             | 5.56   | 4.5  | 朱砂文字：关键数字、"您在这里"     |
| status.success        | surface.sidebar                             | 8.42   | 4.5  | 成功文字与图标                     |
| status.warning        | surface.sidebar                             | 9.90   | 4.5  | 警告文字与图标                     |
| status.danger         | surface.sidebar                             | 6.61   | 4.5  | 危险文字与图标                     |
| status.info           | surface.sidebar                             | 7.97   | 4.5  | 信息文字与图标（石青）             |
| accent.secondary      | surface.sidebar                             | 7.97   | 4.5  | 文字链接、地图选中项说明（石青）   |
| focus.ring            | surface.sidebar                             | 16.37  | 3    | 焦点环（非文字，WCAG 1.4.11 ≥3:1） |
| text.primary          | surface.page                                | 15.60  | 4.5  | 主文字                             |
| text.secondary        | surface.page                                | 7.07   | 4.5  | 次文字                             |
| text.muted            | surface.page                                | 5.33   | 4.5  | 弱文字（说明、元信息）             |
| accent.primary        | surface.page                                | 5.30   | 4.5  | 朱砂文字：关键数字、"您在这里"     |
| status.success        | surface.page                                | 8.02   | 4.5  | 成功文字与图标                     |
| status.warning        | surface.page                                | 9.44   | 4.5  | 警告文字与图标                     |
| status.danger         | surface.page                                | 6.29   | 4.5  | 危险文字与图标                     |
| status.info           | surface.page                                | 7.59   | 4.5  | 信息文字与图标（石青）             |
| accent.secondary      | surface.page                                | 7.59   | 4.5  | 文字链接、地图选中项说明（石青）   |
| focus.ring            | surface.page                                | 15.60  | 3    | 焦点环（非文字，WCAG 1.4.11 ≥3:1） |
| text.primary          | surface.card                                | 14.71  | 4.5  | 主文字                             |
| text.secondary        | surface.card                                | 6.67   | 4.5  | 次文字                             |
| text.muted            | surface.card                                | 5.03   | 4.5  | 弱文字（说明、元信息）             |
| accent.primary        | surface.card                                | 5.00   | 4.5  | 朱砂文字：关键数字、"您在这里"     |
| status.success        | surface.card                                | 7.57   | 4.5  | 成功文字与图标                     |
| status.warning        | surface.card                                | 8.90   | 4.5  | 警告文字与图标                     |
| status.danger         | surface.card                                | 5.94   | 4.5  | 危险文字与图标                     |
| status.info           | surface.card                                | 7.16   | 4.5  | 信息文字与图标（石青）             |
| accent.secondary      | surface.card                                | 7.16   | 4.5  | 文字链接、地图选中项说明（石青）   |
| focus.ring            | surface.card                                | 14.71  | 3    | 焦点环（非文字，WCAG 1.4.11 ≥3:1） |
| text.primary          | surface.raised                              | 13.27  | 4.5  | 主文字                             |
| text.secondary        | surface.raised                              | 6.01   | 4.5  | 次文字                             |
| text.muted            | surface.raised                              | 4.54   | 4.5  | 弱文字（说明、元信息）             |
| accent.primary        | surface.raised                              | 4.51   | 4.5  | 朱砂文字：关键数字、"您在这里"     |
| status.success        | surface.raised                              | 6.83   | 4.5  | 成功文字与图标                     |
| status.warning        | surface.raised                              | 8.03   | 4.5  | 警告文字与图标                     |
| status.danger         | surface.raised                              | 5.36   | 4.5  | 危险文字与图标                     |
| status.info           | surface.raised                              | 6.46   | 4.5  | 信息文字与图标（石青）             |
| accent.secondary      | surface.raised                              | 6.46   | 4.5  | 文字链接、地图选中项说明（石青）   |
| focus.ring            | surface.raised                              | 13.27  | 3    | 焦点环（非文字，WCAG 1.4.11 ≥3:1） |
| text.primary          | surface.hover（叠在 surface.raised）        | 11.94  | 4.5  | 悬停行、菜单项上的主文字           |
| text.secondary        | surface.hover（叠在 surface.card）          | 6.08   | 4.5  | 悬停行、菜单项上的次文字           |
| text.muted            | surface.hover（叠在 surface.card）          | 4.59   | 4.5  | 悬停行上的弱文字（元信息）         |
| text.inverse          | surface.inverse                             | 15.32  | 4.5  | 主按钮：墨底白字                   |
| text.inverse          | surface.inverseHover                        | 13.06  | 4.5  | 主按钮悬停                         |
| accent.onFill         | accent.fill                                 | 5.06   | 4.5  | 发布按钮：朱砂上的白字             |
| accent.onFill         | accent.fillHover                            | 5.63   | 4.5  | 发布按钮悬停                       |
| status.onDangerFill   | status.dangerFill                           | 5.93   | 4.5  | 危险按钮上的白字                   |
| status.onDangerFill   | status.dangerFillHover                      | 7.58   | 4.5  | 危险按钮悬停                       |
| accent.primary        | accent.subtle（叠在 surface.card）          | 4.56   | 4.5  | 选中态：浅朱砂底上的朱砂字         |
| status.success        | status.successSubtle（叠在 surface.card）   | 6.64   | 4.5  | 成功徽标                           |
| status.warning        | status.warningSubtle（叠在 surface.card）   | 7.68   | 4.5  | 警告徽标                           |
| status.danger         | status.dangerSubtle（叠在 surface.card）    | 5.32   | 4.5  | 危险徽标                           |
| status.info           | status.infoSubtle（叠在 surface.card）      | 6.32   | 4.5  | 信息徽标、信息提示条               |
| accent.secondaryHover | surface.card                                | 7.93   | 4.5  | 文字链接悬停                       |
| accent.secondary      | accent.secondarySubtle（叠在 surface.card） | 6.32   | 4.5  | 石青浅底上的石青字                 |
| brand.onSeal          | brand.seal                                  | 5.63   | 4.5  | 品牌印面上的白色小径（logo、图标） |
| tag.cinnabar.text     | tag.cinnabar.bg（叠在 surface.card）        | 5.95   | 4.5  | 标签「朱砂」：浅底同色加深字       |
| tag.ochre.text        | tag.ochre.bg（叠在 surface.card）           | 6.43   | 4.5  | 标签「赭石」：浅底同色加深字       |
| tag.gamboge.text      | tag.gamboge.bg（叠在 surface.card）         | 7.20   | 4.5  | 标签「藤黄」：浅底同色加深字       |
| tag.malachite.text    | tag.malachite.bg（叠在 surface.card）       | 7.35   | 4.5  | 标签「石绿」：浅底同色加深字       |
| tag.azurite.text      | tag.azurite.bg（叠在 surface.card）         | 7.05   | 4.5  | 标签「石青」：浅底同色加深字       |
| tag.sky.text          | tag.sky.bg（叠在 surface.card）             | 8.02   | 4.5  | 标签「天青」：浅底同色加深字       |
| tag.rouge.text        | tag.rouge.bg（叠在 surface.card）           | 6.05   | 4.5  | 标签「胭脂」：浅底同色加深字       |
| tag.ink.text          | tag.ink.bg（叠在 surface.card）             | 8.26   | 4.5  | 标签「墨」：浅底同色加深字         |
| dataviz.1             | surface.card                                | 6.34   | 3    | 数据色 1：图形对卡片 ≥3:1          |
| dataviz.2             | surface.card                                | 9.72   | 3    | 数据色 2：图形对卡片 ≥3:1          |
| dataviz.3             | surface.card                                | 5.37   | 3    | 数据色 3：图形对卡片 ≥3:1          |
| dataviz.4             | surface.card                                | 9.52   | 3    | 数据色 4：图形对卡片 ≥3:1          |
| dataviz.5             | surface.card                                | 10.63  | 3    | 数据色 5：图形对卡片 ≥3:1          |
| dataviz.6             | surface.card                                | 3.16   | 3    | 数据色 6：图形对卡片 ≥3:1          |
| dataviz.7             | surface.card                                | 6.59   | 3    | 数据色 7：图形对卡片 ≥3:1          |
| dataviz.8             | surface.card                                | 13.83  | 3    | 数据色 8：图形对卡片 ≥3:1          |
| map.poi               | surface.card                                | 14.71  | 3    | 地图标记与路线（图形 ≥3:1）        |
| map.selected          | surface.card                                | 7.16   | 3    | 地图标记与路线（图形 ≥3:1）        |
| map.youAreHere        | surface.card                                | 5.00   | 3    | 地图标记与路线（图形 ≥3:1）        |
| map.device            | surface.card                                | 14.71  | 3    | 地图标记与路线（图形 ≥3:1）        |
| map.route             | surface.card                                | 7.16   | 3    | 地图标记与路线（图形 ≥3:1）        |
| map.poi               | map.poiRing                                 | 14.71  | 3    | 点位标记与白描边                   |
