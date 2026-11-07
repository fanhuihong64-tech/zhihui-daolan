export type ClassValue = string | false | null | undefined | 0

/** 拼接类名，丢弃假值。组件库只用 token 类名，所以不需要冲突合并。 */
export function cx(...values: ClassValue[]): string {
  return values.filter(Boolean).join(' ')
}
