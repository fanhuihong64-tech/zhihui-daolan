/**
 * 对象存储接口。两种驱动实现同一组操作、同样的语义：
 * - key 是桶内路径（`a/b/c.jpg`），不以 / 开头，不含 `..`
 * - put 覆盖同名对象；get / head 对不存在的对象返回 null，不抛异常
 * - 元数据只有 contentType 与 byteSize（与 S3 的 Content-Type / Content-Length 对应）
 */
export interface StoredObjectInfo {
  key: string
  contentType: string
  byteSize: number
}

export interface StoredObject extends StoredObjectInfo {
  body: Uint8Array
}

export interface ObjectStorage {
  /** 驱动名，写进日志与就绪检查 */
  readonly driver: 'fs' | 's3'
  put(key: string, body: Uint8Array, options: { contentType: string }): Promise<StoredObjectInfo>
  get(key: string): Promise<StoredObject | null>
  head(key: string): Promise<StoredObjectInfo | null>
  /**
   * 按字节范围读（PMTiles 等按偏移取的大文件）。范围越过文件末尾时返回实际读到的部分；
   * 对象不存在返回 null。
   */
  getRange(key: string, offset: number, length: number): Promise<Uint8Array | null>
  delete(key: string): Promise<void>
}

const KEY_PATTERN = /^(?!\/)(?!.*(?:^|\/)\.\.?(?:\/|$))[A-Za-z0-9!_.*'()\-/]{1,1024}$/

/** 校验对象 key：只允许 S3 推荐的安全字符，禁止绝对路径与 . / .. 段 */
export function assertObjectKey(key: string): void {
  if (!KEY_PATTERN.test(key) || key.endsWith('/')) throw new Error(`非法的对象 key：${key}`)
}
