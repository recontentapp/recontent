// Items shared by `DropdownMenu` and `ContextMenu`: Base UI builds both on the same menu parts.
import { Menu } from '@base-ui/react/menu'
import { ReactNode } from 'react'

import { Icon, IconName } from '../icon/icon'
import { cx } from '../lib/cx'
import { listItem } from '../lib/styles'

export type MenuItemProps = {
  /** Called when the item is clicked or chosen with the keyboard. */
  onSelect?: () => void
  /** Icon drawn before the label. */
  icon?: IconName
  /** Shortcut hint shown at the end, such as `⌘S`. Display only: bind the keys yourself. */
  shortcut?: string
  /**
   * Colors the item as `destructive`. Confirm with an `AlertDialog` before acting.
   * @default false
   */
  destructive?: boolean
  /** @default false */
  disabled?: boolean
  children: ReactNode
}

/** Action in a menu. */
export function MenuItem({
  onSelect,
  icon,
  shortcut,
  destructive = false,
  disabled = false,
  children,
}: MenuItemProps) {
  return (
    <Menu.Item
      onClick={onSelect}
      disabled={disabled}
      className={cx(
        listItem,
        destructive &&
          'text-destructive data-highlighted:bg-destructive/10 data-highlighted:text-destructive',
      )}
    >
      {icon && <Icon name={icon} />}
      <span className="flex-1">{children}</span>
      {shortcut && (
        <span className="text-caption tracking-widest text-muted-foreground">{shortcut}</span>
      )}
    </Menu.Item>
  )
}

export type MenuCheckboxItemProps = {
  /** Controlled checked state. */
  checked?: boolean
  /** Initial checked state when uncontrolled. */
  defaultChecked?: boolean
  /** Called with the next checked state. */
  onCheckedChange?: (checked: boolean) => void
  children: ReactNode
}

/** Menu item that toggles a setting, keeping the menu open. */
export function MenuCheckboxItem({
  checked,
  defaultChecked,
  onCheckedChange,
  children,
}: MenuCheckboxItemProps) {
  return (
    <Menu.CheckboxItem
      checked={checked}
      defaultChecked={defaultChecked}
      onCheckedChange={onCheckedChange ? (next) => onCheckedChange(next) : undefined}
      closeOnClick={false}
      className={cx(listItem, 'pl-8')}
    >
      <Menu.CheckboxItemIndicator className="absolute left-2 flex">
        <Icon name="check" />
      </Menu.CheckboxItemIndicator>
      {children}
    </Menu.CheckboxItem>
  )
}

export type MenuGroupProps = {
  /** Heading of the group. */
  label: string
  children: ReactNode
}

/** Labelled set of related menu items. */
export function MenuGroup({ label, children }: MenuGroupProps) {
  return (
    <Menu.Group>
      <Menu.GroupLabel className="px-2 py-1.5 text-caption font-medium text-muted-foreground">
        {label}
      </Menu.GroupLabel>
      {children}
    </Menu.Group>
  )
}

/** Line between groups of menu items. */
export function MenuSeparator() {
  return <Menu.Separator className="-mx-1 my-1 h-px bg-border" />
}

export const menuPopup = 'min-w-48 p-1'
