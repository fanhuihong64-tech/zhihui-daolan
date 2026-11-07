# 对比度报告

> 由 web/packages/tokens/tokens.source.json 生成（在 web/ 下运行 pnpm gen），勿手改。门槛：文字 ≥4.5:1（WCAG AA 正文），焦点环 ≥3:1（WCAG 1.4.11）。
> 半透明底（如 accent.subtle）先叠在 surface.card 上再计算。

全部 90 项达标。

## 浅色

| 前景                | 背景                                      | 对比度 | 门槛 | 用途                               |
| ------------------- | ----------------------------------------- | ------ | ---- | ---------------------------------- |
| text.primary        | surface.sidebar                           | 16.30  | 4.5  | 主文字                             |
| text.secondary      | surface.sidebar                           | 7.12   | 4.5  | 次文字                             |
| text.muted          | surface.sidebar                           | 4.72   | 4.5  | 弱文字（说明、元信息）             |
| accent.primary      | surface.sidebar                           | 5.11   | 4.5  | 朱砂文字：关键数字、"您在这里"     |
| status.success      | surface.sidebar                           | 4.70   | 4.5  | 成功文字与图标                     |
| status.warning      | surface.sidebar                           | 4.73   | 4.5  | 警告文字与图标                     |
| status.danger       | surface.sidebar                           | 4.89   | 4.5  | 危险文字与图标                     |
| focus.ring          | surface.sidebar                           | 16.30  | 3    | 焦点环（非文字，WCAG 1.4.11 ≥3:1） |
| text.primary        | surface.page                              | 17.19  | 4.5  | 主文字                             |
| text.secondary      | surface.page                              | 7.51   | 4.5  | 次文字                             |
| text.muted          | surface.page                              | 4.98   | 4.5  | 弱文字（说明、元信息）             |
| accent.primary      | surface.page                              | 5.39   | 4.5  | 朱砂文字：关键数字、"您在这里"     |
| status.success      | surface.page                              | 4.96   | 4.5  | 成功文字与图标                     |
| status.warning      | surface.page                              | 4.98   | 4.5  | 警告文字与图标                     |
| status.danger       | surface.page                              | 5.15   | 4.5  | 危险文字与图标                     |
| focus.ring          | surface.page                              | 17.19  | 3    | 焦点环（非文字，WCAG 1.4.11 ≥3:1） |
| text.primary        | surface.card                              | 17.95  | 4.5  | 主文字                             |
| text.secondary      | surface.card                              | 7.84   | 4.5  | 次文字                             |
| text.muted          | surface.card                              | 5.20   | 4.5  | 弱文字（说明、元信息）             |
| accent.primary      | surface.card                              | 5.63   | 4.5  | 朱砂文字：关键数字、"您在这里"     |
| status.success      | surface.card                              | 5.18   | 4.5  | 成功文字与图标                     |
| status.warning      | surface.card                              | 5.20   | 4.5  | 警告文字与图标                     |
| status.danger       | surface.card                              | 5.38   | 4.5  | 危险文字与图标                     |
| focus.ring          | surface.card                              | 17.95  | 3    | 焦点环（非文字，WCAG 1.4.11 ≥3:1） |
| text.primary        | surface.raised                            | 15.73  | 4.5  | 主文字                             |
| text.secondary      | surface.raised                            | 6.87   | 4.5  | 次文字                             |
| text.muted          | surface.raised                            | 4.56   | 4.5  | 弱文字（说明、元信息）             |
| accent.primary      | surface.raised                            | 4.93   | 4.5  | 朱砂文字：关键数字、"您在这里"     |
| status.success      | surface.raised                            | 4.54   | 4.5  | 成功文字与图标                     |
| status.warning      | surface.raised                            | 4.56   | 4.5  | 警告文字与图标                     |
| status.danger       | surface.raised                            | 4.72   | 4.5  | 危险文字与图标                     |
| focus.ring          | surface.raised                            | 15.73  | 3    | 焦点环（非文字，WCAG 1.4.11 ≥3:1） |
| text.primary        | surface.hover（叠在 surface.raised）      | 14.50  | 4.5  | 悬停行、菜单项上的主文字           |
| text.secondary      | surface.hover（叠在 surface.card）        | 7.25   | 4.5  | 悬停行、菜单项上的次文字           |
| text.muted          | surface.hover（叠在 surface.card）        | 4.81   | 4.5  | 悬停行上的弱文字（元信息）         |
| text.inverse        | surface.inverse                           | 17.19  | 4.5  | 主按钮：墨底白字                   |
| text.inverse        | surface.inverseHover                      | 14.89  | 4.5  | 主按钮悬停                         |
| accent.onFill       | accent.fill                               | 5.63   | 4.5  | 发布按钮：朱砂上的白字             |
| accent.onFill       | accent.fillHover                          | 6.90   | 4.5  | 发布按钮悬停                       |
| status.onDangerFill | status.dangerFill                         | 5.38   | 4.5  | 危险按钮上的白字                   |
| status.onDangerFill | status.dangerFillHover                    | 6.66   | 4.5  | 危险按钮悬停                       |
| accent.primary      | accent.subtle（叠在 surface.card）        | 5.02   | 4.5  | 选中态：浅朱砂底上的朱砂字         |
| status.success      | status.successSubtle（叠在 surface.card） | 4.66   | 4.5  | 成功徽标                           |
| status.warning      | status.warningSubtle（叠在 surface.card） | 4.67   | 4.5  | 警告徽标                           |
| status.danger       | status.dangerSubtle（叠在 surface.card）  | 4.76   | 4.5  | 危险徽标                           |

## 深色

| 前景                | 背景                                      | 对比度 | 门槛 | 用途                               |
| ------------------- | ----------------------------------------- | ------ | ---- | ---------------------------------- |
| text.primary        | surface.sidebar                           | 16.37  | 4.5  | 主文字                             |
| text.secondary      | surface.sidebar                           | 7.42   | 4.5  | 次文字                             |
| text.muted          | surface.sidebar                           | 5.60   | 4.5  | 弱文字（说明、元信息）             |
| accent.primary      | surface.sidebar                           | 5.56   | 4.5  | 朱砂文字：关键数字、"您在这里"     |
| status.success      | surface.sidebar                           | 8.66   | 4.5  | 成功文字与图标                     |
| status.warning      | surface.sidebar                           | 8.59   | 4.5  | 警告文字与图标                     |
| status.danger       | surface.sidebar                           | 5.58   | 4.5  | 危险文字与图标                     |
| focus.ring          | surface.sidebar                           | 16.37  | 3    | 焦点环（非文字，WCAG 1.4.11 ≥3:1） |
| text.primary        | surface.page                              | 15.60  | 4.5  | 主文字                             |
| text.secondary      | surface.page                              | 7.07   | 4.5  | 次文字                             |
| text.muted          | surface.page                              | 5.33   | 4.5  | 弱文字（说明、元信息）             |
| accent.primary      | surface.page                              | 5.30   | 4.5  | 朱砂文字：关键数字、"您在这里"     |
| status.success      | surface.page                              | 8.25   | 4.5  | 成功文字与图标                     |
| status.warning      | surface.page                              | 8.18   | 4.5  | 警告文字与图标                     |
| status.danger       | surface.page                              | 5.32   | 4.5  | 危险文字与图标                     |
| focus.ring          | surface.page                              | 15.60  | 3    | 焦点环（非文字，WCAG 1.4.11 ≥3:1） |
| text.primary        | surface.card                              | 14.71  | 4.5  | 主文字                             |
| text.secondary      | surface.card                              | 6.67   | 4.5  | 次文字                             |
| text.muted          | surface.card                              | 5.03   | 4.5  | 弱文字（说明、元信息）             |
| accent.primary      | surface.card                              | 5.00   | 4.5  | 朱砂文字：关键数字、"您在这里"     |
| status.success      | surface.card                              | 7.78   | 4.5  | 成功文字与图标                     |
| status.warning      | surface.card                              | 7.72   | 4.5  | 警告文字与图标                     |
| status.danger       | surface.card                              | 5.02   | 4.5  | 危险文字与图标                     |
| focus.ring          | surface.card                              | 14.71  | 3    | 焦点环（非文字，WCAG 1.4.11 ≥3:1） |
| text.primary        | surface.raised                            | 13.27  | 4.5  | 主文字                             |
| text.secondary      | surface.raised                            | 6.01   | 4.5  | 次文字                             |
| text.muted          | surface.raised                            | 4.54   | 4.5  | 弱文字（说明、元信息）             |
| accent.primary      | surface.raised                            | 4.51   | 4.5  | 朱砂文字：关键数字、"您在这里"     |
| status.success      | surface.raised                            | 7.02   | 4.5  | 成功文字与图标                     |
| status.warning      | surface.raised                            | 6.96   | 4.5  | 警告文字与图标                     |
| status.danger       | surface.raised                            | 4.53   | 4.5  | 危险文字与图标                     |
| focus.ring          | surface.raised                            | 13.27  | 3    | 焦点环（非文字，WCAG 1.4.11 ≥3:1） |
| text.primary        | surface.hover（叠在 surface.raised）      | 11.94  | 4.5  | 悬停行、菜单项上的主文字           |
| text.secondary      | surface.hover（叠在 surface.card）        | 6.08   | 4.5  | 悬停行、菜单项上的次文字           |
| text.muted          | surface.hover（叠在 surface.card）        | 4.59   | 4.5  | 悬停行上的弱文字（元信息）         |
| text.inverse        | surface.inverse                           | 15.32  | 4.5  | 主按钮：墨底白字                   |
| text.inverse        | surface.inverseHover                      | 13.06  | 4.5  | 主按钮悬停                         |
| accent.onFill       | accent.fill                               | 5.06   | 4.5  | 发布按钮：朱砂上的白字             |
| accent.onFill       | accent.fillHover                          | 5.63   | 4.5  | 发布按钮悬停                       |
| status.onDangerFill | status.dangerFill                         | 5.38   | 4.5  | 危险按钮上的白字                   |
| status.onDangerFill | status.dangerFillHover                    | 6.66   | 4.5  | 危险按钮悬停                       |
| accent.primary      | accent.subtle（叠在 surface.card）        | 4.56   | 4.5  | 选中态：浅朱砂底上的朱砂字         |
| status.success      | status.successSubtle（叠在 surface.card） | 6.84   | 4.5  | 成功徽标                           |
| status.warning      | status.warningSubtle（叠在 surface.card） | 6.73   | 4.5  | 警告徽标                           |
| status.danger       | status.dangerSubtle（叠在 surface.card）  | 4.59   | 4.5  | 危险徽标                           |
