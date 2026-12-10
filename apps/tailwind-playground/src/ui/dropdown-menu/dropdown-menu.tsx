import { Menu } from '@base-ui/react/menu'
import { ReactElement, ReactNode } from 'react'

import { cx } from '../lib/cx'
import { popupSurface } from '../lib/styles'
import { MenuCheckboxItem, MenuGroup, MenuItem, menuPopup, MenuSeparator } from '../menu/menu-items'

export type DropdownMenuProps = {
  /** Element that opens the menu, usually a {@link Button}. */
  trigger: ReactElement
  /**
   * Alignment of the menu against the trigger.
   * @default 'start'
   */
  align?: 'start' | 'center' | 'end'
  /**
   * `DropdownMenu.Item`, `DropdownMenu.CheckboxItem`, `DropdownMenu.Group` and
   * `DropdownMenu.Separator` elements.
   */
  children: ReactNode
}

/**
 * List of actions opened from a button.
 *
 * @usage Group related items and separate destructive ones at the end. Show shortcuts for
 * actions that have one. Prefer visible buttons when there are fewer than three actions.
 *
 * @example <caption>Account menu</caption> ./examples/dropdown-menu.account.tsx
 * @example <caption>Checkbox items</caption> ./examples/dropdown-menu.checkboxes.tsx
 *
 * @stories ./dropdown-menu.stories.tsx
 *
 * @link <caption>Base UI</caption> https://base-ui.com/react/components/menu
 * @link <caption>WAI-ARIA</caption> https://www.w3.org/WAI/ARIA/apg/patterns/menu-button/
 *
 * @category Overlays
 */
function DropdownMenuRoot({ trigger, align = 'start', children }: DropdownMenuProps) {
  return (
    <Menu.Root>
      <Menu.Trigger render={trigger} />
      <Menu.Portal>
        <Menu.Positioner align={align} sideOffset={6} className="z-50 outline-none">
          <Menu.Popup className={cx(popupSurface, menuPopup)}>{children}</Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  )
}

export const DropdownMenu = Object.assign(DropdownMenuRoot, {
  Item: MenuItem,
  CheckboxItem: MenuCheckboxItem,
  Group: MenuGroup,
  Separator: MenuSeparator,
})
