import { describe, expect, it } from 'vitest'
import { generateJsonSchemas } from '../src/json-schema.ts'
import { generateOpenApi } from '../src/openapi.ts'

describe('codegen', () => {
  it('OpenAPI 3.1 包含示例接口与实体组件', async () => {
    const doc = await generateOpenApi()
    expect(doc.openapi).toBe('3.1.1')
    expect(doc.paths?.['/v1/system/health']?.get).toBeDefined()
    expect(doc.paths?.['/v1/projects']?.get).toBeDefined()
    expect(doc.components?.schemas?.Project).toBeDefined()
  })

  it('契约元信息写进扩展字段', async () => {
    const doc = await generateOpenApi()
    const list = doc.paths?.['/v1/projects']?.get as Record<string, unknown>
    const health = doc.paths?.['/v1/system/health']?.get as Record<string, unknown>
    expect(list['x-zhijing-permission']).toBe('project.project.read')
    expect(health['x-zhijing-public']).toBe(true)
  })

  it('输出是确定的（两次生成完全一致，漂移检查才可靠）', async () => {
    expect(JSON.stringify(await generateOpenApi())).toBe(JSON.stringify(await generateOpenApi()))
    expect(JSON.stringify(generateJsonSchemas())).toBe(JSON.stringify(generateJsonSchemas()))
  })

  it('JSON Schema 覆盖实体与事件', () => {
    const names = generateJsonSchemas().map((s) => s.name)
    expect(names).toContain('entity.Project')
    expect(names).toContain('event.project.project.created')
    expect(names).toContain('entity.Space')
    expect(names).toContain('entity.Poi')
  })

  it('数据集格式导出为作者视角（带默认值的字段可省略）', () => {
    const dataset = generateJsonSchemas().find((s) => s.name === 'dataset.Dataset')
    expect(dataset).toBeDefined()
    // 带 meta id 的根 schema 以 $ref 指向 $defs 里的同名定义，取 required 时先解开这一层
    const schema = dataset?.schema as
      | { required?: string[]; $ref?: string; $defs?: Record<string, { required?: string[] }> }
      | undefined
    const root = schema?.$ref ? schema.$defs?.[schema.$ref.replace('#/$defs/', '')] : schema
    const required = root?.required ?? []
    expect(required).toEqual(
      expect.arrayContaining(['format', 'version', 'crs', 'project', 'spaces']),
    )
    expect(required).not.toContain('pois')
  })
})

describe('设备协议 → Go / Kotlin', async () => {
  const { buildModel } = await import('../src/targets/model.ts')
  const { renderGo, goName } = await import('../src/targets/go.ts')
  const { renderKotlin } = await import('../src/targets/kotlin.ts')
  const decls = buildModel(generateJsonSchemas())

  it('覆盖信封、心跳、指令、回执与匿名期请求响应', () => {
    const names = decls.map((d) => d.name)
    for (const n of [
      'DeviceEnvelope',
      'DeviceHeartbeatPayload',
      'DeviceCommandPayload',
      'DeviceCommandAck',
      'DeviceRegisterRequest',
      'DeviceTokenResponse',
      'DeviceCommandKind',
    ])
      expect(names).toContain(n)
  })

  it('Go：缩写大写、可空字段为指针、枚举为常量', () => {
    expect(goName('commandId')).toBe('CommandID')
    expect(goName('gatewayUrl')).toBe('GatewayURL')
    const go = renderGo(decls)
    expect(go).toContain('package protocol')
    expect(go).toMatch(/Error\s+\*DeviceErrorInfo\s+`json:"error,omitempty"`/)
    expect(go).toMatch(/DeviceMessageTypeCommandAck\s+DeviceMessageType = "command.ack"/)
  })

  it('Kotlin：可空字段默认 null，枚举带 SerialName', () => {
    const kt = renderKotlin(decls)
    expect(kt).toContain('val error: DeviceErrorInfo? = null,')
    expect(kt).toContain('@SerialName("command.ack")\n    COMMAND_ACK,')
  })

  it('输出确定', () => {
    expect(renderGo(buildModel(generateJsonSchemas()))).toBe(renderGo(decls))
  })
})
