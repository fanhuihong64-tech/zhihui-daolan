/**
 * @zhijing/intent：⌘K 命令面板的意图解析。
 * 用法：createIntentEngine().parse('去示例景区把离线设备列出来', ctx) → 排好序的候选 + 是否需要澄清。
 * 详见 README.md。
 */
export * from './adapters.js'
export * from './aliases.js'
export * from './catalog.js'
export * from './engine.js'
export * from './explain.js'
export * from './frecency.js'
export { analyze, ruleProvider, scoreActions } from './rules.js'
export { parseTerminalCustomize } from './terminal.js'
export { editDistance, findPhrase, normalize, phraseKey, pinyinOf } from './text.js'
export { parseChineseNumber, parseTime } from './time.js'
export * from './types.js'
