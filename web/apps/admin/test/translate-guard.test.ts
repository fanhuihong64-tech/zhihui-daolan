import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { patchNodeForTranslate } from '../src/shell/translate-guard.ts'

/** 极简的节点：只有 parentNode 与 children，原生 removeChild / insertBefore 找不到子节点就抛错（同浏览器）。 */
class FakeNode {
  parentNode: FakeNode | null = null
  children: FakeNode[] = []
  removeChild<T>(child: T): T {
    const c = child as unknown as FakeNode
    const i = this.children.indexOf(c)
    if (i < 0) throw new Error("Failed to execute 'removeChild' on 'Node'")
    this.children.splice(i, 1)
    c.parentNode = null
    return child
  }
  insertBefore<T>(node: T, ref: unknown): T {
    const n = node as unknown as FakeNode
    const i = ref ? this.children.indexOf(ref as FakeNode) : this.children.length
    if (i < 0) throw new Error("Failed to execute 'insertBefore' on 'Node'")
    this.children.splice(i, 0, n)
    n.parentNode = this
    return node
  }
}

function append(parent: FakeNode, child: FakeNode) {
  parent.children.push(child)
  child.parentNode = parent
}

describe('浏览器翻译防崩溃', () => {
  it('index.html 声明不翻译', () => {
    const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8')
    expect(html).toMatch(/<html lang="zh-CN" translate="no">/)
    expect(html).toContain('<meta name="google" content="notranslate" />')
  })

  it('打补丁前：文字节点被翻译挪走后 removeChild 抛错（复现「这一页出错了」）', () => {
    const p = new FakeNode()
    const text = new FakeNode()
    append(p, text)
    // 翻译把文字节点换成 <font>
    const font = new FakeNode()
    append(font, text)
    p.children = [font]
    expect(() => p.removeChild(text)).toThrow(/removeChild/)
  })

  it('打补丁后：节点已被挪走时安静跳过，正常的增删照旧', () => {
    class Patched extends FakeNode {}
    expect(patchNodeForTranslate(Patched.prototype as never)).toBe(true)
    expect(patchNodeForTranslate(Patched.prototype as never)).toBe(false)

    const p = new Patched()
    const a = new Patched()
    const b = new Patched()
    append(p, a)
    // 正常插入、删除
    p.insertBefore(b, a)
    expect(p.children).toEqual([b, a])
    p.removeChild(b)
    expect(p.children).toEqual([a])

    // 翻译挪走 a 之后：删除、以 a 为参照插入都不抛错
    const font = new Patched()
    append(font, a)
    p.children = [font]
    expect(() => p.removeChild(a)).not.toThrow()
    expect(() => p.insertBefore(new Patched(), a)).not.toThrow()
  })
})
