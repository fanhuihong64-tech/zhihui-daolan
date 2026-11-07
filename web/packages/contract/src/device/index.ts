/**
 * 设备协议命名空间 `device.*`（M1 启用）。
 * 指令、回执、心跳、期望状态清单将在这里定义，并由 tools/codegen 生成 Go（网关）与 Kotlin（安卓）类型。
 * TODO(M1)：定义 deviceHeartbeat、deviceCommand、deviceAck、desiredStateManifest。
 */

export const DEVICE_NAMESPACE = 'device' as const

/** 设备协议 JSON Schema 清单（M1 填充，codegen 读取）。 */
export const deviceSchemas = {} as const
