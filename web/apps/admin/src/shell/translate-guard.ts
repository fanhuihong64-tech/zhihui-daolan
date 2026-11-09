/**
 * 浏览器「翻译此页」防崩溃。
 *
 * Chrome / Edge 的网页翻译（以及一些翻译插件）会把页面里的文字节点换成它自己的 <font> 节点。React 之后更新
 * 或卸载这些文字时，按原来的父子关系调用 removeChild / insertBefore，找不到节点就抛
 * 「Failed to execute 'removeChild' on 'Node'」，整页落到错误兜底页「这一页出错了」。
 * 翻译还会把文案改走样（「知识库」被译成「库知识」、「概览」成了「概述」）。
 *
 * 两层处理：
 * 1. index.html 声明 translate="no" 与 <meta name="google" content="notranslate">，浏览器不再提示或自动翻译后台；
 * 2. 万一仍被翻译（用户强制翻译、插件不认上面的声明），这里让这两个 DOM 调用在节点已被挪走时安静地跳过，
 *    页面不再崩溃（React 官方 issue #11538 推荐的兜底做法）。
 */
type NodeProto = {
  removeChild: <T>(this: unknown, child: T) => T
  insertBefore: <T>(this: unknown, node: T, ref: unknown) => T
}
type HasParent = { parentNode: unknown }

const PATCHED = Symbol.for('zj.translateGuard')

export function patchNodeForTranslate(proto: NodeProto): boolean {
  const marked = proto as NodeProto & { [PATCHED]?: true }
  if (marked[PATCHED]) return false
  const removeChild = proto.removeChild
  const insertBefore = proto.insertBefore
  proto.removeChild = function <T>(this: unknown, child: T): T {
    if ((child as HasParent | null)?.parentNode !== this) return child
    return removeChild.call(this, child) as T
  }
  proto.insertBefore = function <T>(this: unknown, node: T, ref: unknown): T {
    if (ref && (ref as HasParent).parentNode !== this) return node
    return insertBefore.call(this, node, ref) as T
  }
  marked[PATCHED] = true
  return true
}

export function installTranslateGuard() {
  if (typeof Node === 'undefined') return
  patchNodeForTranslate(Node.prototype as unknown as NodeProto)
}
