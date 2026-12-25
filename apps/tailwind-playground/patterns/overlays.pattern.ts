import { definePattern } from './helpers'

export const overlayComposition = definePattern({
  id: 'overlay-composition',
  name: 'Overlay Composition',
  category: 'overlay',
  status: 'recommended',
  description:
    'Enforces modal, sheet, tooltip, and menu composition rules including named prop slots (`trigger`, `footer`) and subcomponent ownership.',
  whenToUse: [
    'Composing Dialog, Sheet, AlertDialog, Popover, Tooltip, DropdownMenu, or ContextMenu.',
  ],
  whenNotToUse: ['Inline disclosures — use Collapsible or Accordion instead of floating overlays.'],
  tags: ['overlay', 'dialog', 'sheet', 'menu', 'tooltip'],
  anatomy: {
    slot: 'root',
    component: 'Dialog',
    severity: 'warning',
    children: [
      {
        slot: 'trigger',
        component: 'Button',
        inProp: 'trigger',
        cardinality: '0..1',
        depth: 'immediate',
        strictSlots: true,
      },
      {
        slot: 'close',
        component: 'Dialog.Close',
        inProp: 'footer',
        cardinality: '0..*',
        depth: 'descendant',
      },
    ],
  },
  rules: [
    {
      id: 'no-nested-dialog',
      severity: 'error',
      when: ['Dialog', 'AlertDialog'],
      assert: {
        kind: 'forbidsDescendant',
        match: ['Dialog', 'AlertDialog'],
      },
      message: 'Do not nest a Dialog or AlertDialog inside another modal overlay.',
      suggestion: 'Transition steps inside one Dialog or promote the secondary flow to a route.',
    },
    {
      id: 'dialog-close-requires-overlay',
      severity: 'error',
      when: 'Dialog.Close',
      assert: {
        kind: 'requiresAncestor',
        match: ['Dialog', 'Sheet'],
      },
      message: 'Dialog.Close must be rendered inside a Dialog or Sheet.',
      suggestion: 'Move Dialog.Close inside a Dialog or Sheet footer/body.',
    },
    {
      id: 'sheet-close-requires-sheet',
      severity: 'error',
      when: 'Sheet.Close',
      assert: {
        kind: 'requiresAncestor',
        match: 'Sheet',
      },
      message: 'Sheet.Close must be rendered inside a Sheet.',
      suggestion: 'Use Dialog.Close inside a Dialog, or place Sheet.Close inside a Sheet.',
    },
    {
      id: 'no-nested-tooltip',
      severity: 'error',
      when: 'Tooltip',
      assert: {
        kind: 'forbidsDescendant',
        match: 'Tooltip',
      },
      message: 'Do not nest a Tooltip inside another Tooltip.',
    },
    {
      id: 'dropdown-item-requires-dropdown',
      severity: 'error',
      when: [
        'DropdownMenu.Item',
        'DropdownMenu.CheckboxItem',
        'DropdownMenu.Group',
        'DropdownMenu.Separator',
      ],
      assert: {
        kind: 'requiresAncestor',
        match: 'DropdownMenu',
      },
      message: 'DropdownMenu subcomponents must be rendered inside a DropdownMenu.',
      suggestion: 'Use ContextMenu.* subcomponents inside ContextMenu.',
    },
    {
      id: 'context-menu-item-requires-context-menu',
      severity: 'error',
      when: [
        'ContextMenu.Item',
        'ContextMenu.CheckboxItem',
        'ContextMenu.Group',
        'ContextMenu.Separator',
      ],
      assert: {
        kind: 'requiresAncestor',
        match: 'ContextMenu',
      },
      message: 'ContextMenu subcomponents must be rendered inside a ContextMenu.',
      suggestion: 'Use DropdownMenu.* subcomponents inside DropdownMenu.',
    },
    {
      id: 'dialog-footer-single-primary',
      severity: 'warning',
      when: 'Dialog',
      assert: {
        kind: 'maxDescendants',
        match: { component: 'Button', props: { variant: ['primary', 'destructive'] } },
        max: 1,
        inProp: 'footer',
        stopAt: ['Popover', 'Dialog', 'Sheet'],
      },
      message: 'Dialog footer should contain at most one primary or destructive Button.',
      suggestion: 'Downgrade secondary actions to variant="outline" or variant="ghost".',
    },
  ],
})
