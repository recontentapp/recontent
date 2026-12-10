import { ContextMenu as BaseContextMenu } from '@base-ui/react/context-menu'
import { ReactNode } from 'react'

import { cx } from '../lib/cx'
import { popupSurface } from '../lib/styles'
import { MenuCheckboxItem, MenuGroup, MenuItem, menuPopup, MenuSeparator } from '../menu/menu-items'

export type ContextMenuProps = {
  /** Area that opens the menu on right click or long press. */
  target: ReactNode
  /**
   * `ContextMenu.Item`, `ContextMenu.CheckboxItem`, `ContextMenu.Group` and
   * `ContextMenu.Separator` elements.
   */
  children: ReactNode
}

/**
 * Menu opened by right-clicking or long-pressing an area.
 *
 * @usage Context menus are hidden by nature: every action in one must also be reachable
 * elsewhere, for instance from a {@link DropdownMenu} on the same item.
 *
 * @example <caption>File</caption> ./examples/context-menu.file.tsx
 *
 * @stories ./context-menu.stories.tsx
 *
 * @link <caption>Base UI</caption> https://base-ui.com/react/components/context-menu
 *
 * @category Overlays
 */
function ContextMenuRoot({ target, children }: ContextMenuProps) {
  return (
    <BaseContextMenu.Root>
      <BaseContextMenu.Trigger className="select-none">{target}</BaseContextMenu.Trigger>
      <BaseContextMenu.Portal>
        <BaseContextMenu.Positioner className="z-50 outline-none">
          <BaseContextMenu.Popup className={cx(popupSurface, menuPopup)}>
            {children}
          </BaseContextMenu.Popup>
        </BaseContextMenu.Positioner>
      </BaseContextMenu.Portal>
    </BaseContextMenu.Root>
  )
}

export const ContextMenu = Object.assign(ContextMenuRoot, {
  Item: MenuItem,
  CheckboxItem: MenuCheckboxItem,
  Group: MenuGroup,
  Separator: MenuSeparator,
})
