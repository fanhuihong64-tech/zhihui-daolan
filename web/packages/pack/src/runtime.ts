/**
 * 浏览器也能用的那一半（@zhijing/pack/runtime）：语种回退与讲解选择、路网寻路、终端定制运行规则。
 * 不含收集与签名（那些依赖 Node 的 fs / crypto / 对象存储）。后台的终端网页预览与安卓终端读同一份内容包、用同一套规则。
 */
export * from './routes.ts'
export * from './select.ts'
export * from './terminal.ts'
