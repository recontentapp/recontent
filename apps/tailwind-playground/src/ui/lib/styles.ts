// Class strings shared by several components. Full literals so Tailwind's scanner picks them up.

export const focusRing =
  'outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring'

/** Floating surface behind menus, selects, popovers and hover cards. */
export const popupSurface =
  'origin-(--transform-origin) rounded-lg border bg-popover text-popover-foreground shadow-md outline-none transition-[opacity,scale] duration-fast data-ending-style:scale-95 data-ending-style:opacity-0 data-starting-style:scale-95 data-starting-style:opacity-0'

/** Row inside a menu, select or combobox list. */
export const listItem =
  'flex cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-body outline-none select-none data-disabled:pointer-events-none data-disabled:opacity-50 data-highlighted:bg-accent data-highlighted:text-accent-foreground'

/** Border, background and focus treatment of text-like form controls. */
export const controlSurface =
  'w-full rounded-md border border-input bg-background text-body shadow-xs transition-[color,box-shadow,border-color] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/25 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50 data-invalid:border-destructive data-invalid:ring-destructive/20'

export const backdrop =
  'fixed inset-0 bg-overlay transition-opacity duration-normal data-ending-style:opacity-0 data-starting-style:opacity-0'
