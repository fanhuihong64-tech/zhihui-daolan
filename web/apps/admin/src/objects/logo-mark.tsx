/**
 * 「径」主标（按 ref/logo-c2.png 复刻，不改 @zhijing/icons）：
 * 左「彳」两撇一竖用墨黑，右半是连续的「圣」字形圆头粗笔（朱砂→赭金渐变），
 * 右下角是「终点圆点 + 细环」。栅格 528 × 461，笔画一律圆头、等粗。
 * 颜色全部取 --zj-obj-* 变量（写在 style 上，便于单独导出截图）；物件 token 还没加载时
 * （启动骨架）退回共享包的墨色与朱砂。
 */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 528 461"
      role="img"
      aria-label="知径"
      xmlns="http://www.w3.org/2000/svg"
    >
      <defs>
        <linearGradient
          id="zj-objects-logo-sweep"
          gradientUnits="userSpaceOnUse"
          x1="200"
          y1="20"
          x2="520"
          y2="420"
        >
          <stop
            offset="0"
            style={{ stopColor: 'var(--zj-obj-accent, var(--zj-accent-primary))' }}
          />
          <stop offset="1" style={{ stopColor: 'var(--zj-obj-gold, var(--zj-accent-primary))' }} />
        </linearGradient>
      </defs>
      <g
        fill="none"
        strokeWidth="52"
        strokeLinecap="round"
        strokeLinejoin="round"
        style={{ stroke: 'var(--zj-obj-ink, var(--zj-text-primary))' }}
      >
        <path d="M132 30 26 146" />
        <path d="M14 288 152 110" />
        <path d="M116 170V432" strokeWidth="50" />
      </g>
      <g
        fill="none"
        strokeWidth="48"
        strokeLinecap="round"
        strokeLinejoin="round"
        style={{ stroke: 'url(#zj-objects-logo-sweep)' }}
      >
        <path d="M218 38h180c38 0 48 42 20 70-36 40-96 84-192 134" />
        <path d="M348 182c72-10 148 24 140 68-8 42-56 58-92 50" />
        <path d="M302 274c-22 48-80 68-96 98-14 26 26 42 94 42h132" />
      </g>
      <path
        d="M340 245v157"
        fill="none"
        strokeWidth="46"
        strokeLinecap="round"
        style={{ stroke: 'var(--zj-obj-ink, var(--zj-text-primary))' }}
      />
      <circle
        cx="491"
        cy="414"
        r="12"
        style={{ fill: 'var(--zj-obj-accent, var(--zj-accent-primary))' }}
      />
      <circle
        cx="491"
        cy="414"
        r="27"
        fill="none"
        strokeWidth="6"
        style={{ stroke: 'var(--zj-obj-accent, var(--zj-accent-primary))' }}
      />
    </svg>
  )
}
