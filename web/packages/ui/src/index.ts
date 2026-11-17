/**
 * @zhijing/ui：墨白 MONO 组件库。
 * 使用前：入口 CSS 依次引入 tailwindcss → @zhijing/tokens/tokens.css → @zhijing/tokens/tailwind.css
 * → @zhijing/fonts/fonts.css → @zhijing/ui/styles.css，并 @source 本包 src；根组件包一层 <ZjProvider>。
 */
export { Avatar, type AvatarProps, initials } from './avatar.tsx'
export {
  Badge,
  type BadgeProps,
  type BadgeTone,
  Notice,
  type NoticeProps,
  type NoticeTone,
  Status,
  type StatusKind,
  type StatusProps,
  TAG_COLORS,
  Tag,
  type TagColor,
  type TagProps,
} from './badge.tsx'
export {
  Button,
  type ButtonProps,
  type ButtonSize,
  type ButtonVariant,
  buttonClass,
  IconButton,
  type IconButtonProps,
} from './button.tsx'
export { Checkbox, type CheckboxProps } from './checkbox.tsx'
export { ColorPicker, type ColorPickerProps, type ColorSwatchOption } from './color-picker.tsx'
export {
  Combobox,
  type ComboboxOption,
  type ComboboxProps,
  filterOptions,
} from './combobox.tsx'
export {
  type Command,
  CommandPalette,
  type CommandPaletteProps,
  useCommandPaletteHotkey,
} from './command-palette.tsx'
export { Dialog, DialogClose, type DialogProps } from './dialog.tsx'
export { EmptyState, type EmptyStateProps } from './empty-state.tsx'
export {
  Field,
  type FieldProps,
  Input,
  type InputProps,
  Textarea,
  type TextareaProps,
} from './field.tsx'
export { Kbd, type KbdProps, keyLabel } from './kbd.tsx'
export {
  contrastOf,
  darkenTo,
  hexToHsv,
  hsvToRgb,
  normalizeHex,
  rgbToHex,
  WHITE,
} from './lib/color.ts'
export { cx } from './lib/cx.ts'
export {
  type MotionPreference,
  usePresets,
  useReduceMotion,
  ZjLightProvider,
  type ZjLightProviderProps,
  ZjProvider,
  type ZjProviderProps,
} from './lib/motion.tsx'
export { setSheetPresent } from './lib/sheet-presence.ts'
export {
  floatingSurface,
  focusRing,
  icon,
  iconLg,
  menuItem,
  menuPanel,
  textLink,
} from './lib/styles.ts'
export { type Breakpoint, useBreakpoint, useMediaQuery } from './lib/use-media.ts'
export {
  ContextMenu,
  type ContextMenuProps,
  Menu,
  type MenuEntry,
  type MenuProps,
} from './menu.tsx'
export { Popover, type PopoverProps } from './popover.tsx'
export { RadioGroup, type RadioGroupProps, type RadioOption } from './radio.tsx'
export { Select, type SelectOption, type SelectProps } from './select.tsx'
export {
  SHEET_DISMISS_OFFSET,
  SHEET_DISMISS_VELOCITY,
  Sheet,
  type SheetProps,
  shouldDismissSheet,
} from './sheet.tsx'
export { Skeleton, SkeletonList, type SkeletonProps } from './skeleton.tsx'
export { Switch, type SwitchProps } from './switch.tsx'
export { type Column, DataTable, type DataTableProps } from './table.tsx'
export { type TabItem, Tabs, type TabsProps } from './tabs.tsx'
export {
  ToastCard,
  type ToastCardProps,
  type ToastInput,
  ToastProvider,
  type ToastTone,
  useToast,
} from './toast.tsx'
export { Tooltip, type TooltipProps } from './tooltip.tsx'
