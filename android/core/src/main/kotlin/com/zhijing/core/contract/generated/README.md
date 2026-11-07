# 契约生成的 Kotlin 类型

设备协议（配网、激活、心跳、内容同步、远程运维指令）的 Kotlin 类型由 `web/tools/codegen` 从
`web/packages/contract` 生成到本目录（包名 `com.zhijing.core.contract.generated`），勿手改。CI 检查两边一致。

M1 设备网关开工时接入生成器；在此之前本目录为空，`com.zhijing.core.activation` 只定义接口不发请求。
