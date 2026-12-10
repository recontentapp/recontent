// Public API of the design system: the entry `recontent inspect` and `docs()` introspect.
// Import components from `@/ui`, never from their files.

// Foundations
export { Heading } from './heading/heading'
export { Icon, iconNames } from './icon/icon'
export type { IconName } from './icon/icon'
export { Text } from './text/text'

// Actions
export { Button } from './button/button'
export type { ButtonVariant } from './button/button'
export { Toggle } from './toggle/toggle'
export { ToggleGroup } from './toggle-group/toggle-group'
export type { ToggleGroupOption } from './toggle-group/toggle-group'

// Forms
export { Checkbox } from './checkbox/checkbox'
export { Combobox } from './combobox/combobox'
export { Field } from './field/field'
export { Input } from './input/input'
export { RadioGroup } from './radio-group/radio-group'
export type { RadioOption } from './radio-group/radio-group'
export { Select } from './select/select'
export type { SelectOption } from './select/select'
export { Slider } from './slider/slider'
export { Switch } from './switch/switch'
export { Textarea } from './textarea/textarea'

// Data display
export { Accordion } from './accordion/accordion'
export { Avatar } from './avatar/avatar'
export { Badge } from './badge/badge'
export { Collapsible } from './collapsible/collapsible'
export { Kbd } from './kbd/kbd'
export { Table } from './table/table'
export type { TableColumn } from './table/table'

// Feedback
export { Alert } from './alert/alert'
export { Empty } from './empty/empty'
export { Progress } from './progress/progress'
export { Skeleton } from './skeleton/skeleton'
export { Loader, Spinner } from './spinner/spinner'
export { toast, Toaster } from './toast/toast'

// Overlays
export { AlertDialog } from './alert-dialog/alert-dialog'
export { ContextMenu } from './context-menu/context-menu'
export { Dialog } from './dialog/dialog'
export { DropdownMenu } from './dropdown-menu/dropdown-menu'
export { HoverCard } from './hover-card/hover-card'
export { Popover } from './popover/popover'
export { Sheet } from './sheet/sheet'
export { Tooltip } from './tooltip/tooltip'

// Navigation
export { Breadcrumb } from './breadcrumb/breadcrumb'
export type { BreadcrumbItem } from './breadcrumb/breadcrumb'
export { Pagination } from './pagination/pagination'
export { Tabs } from './tabs/tabs'
export type { TabItem } from './tabs/tabs'

// Layout
export { AspectRatio } from './aspect-ratio/aspect-ratio'
export { Card } from './card/card'
export { ScrollArea } from './scroll-area/scroll-area'
export { Separator } from './separator/separator'
