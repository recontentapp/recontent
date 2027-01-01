import { definePattern } from './helpers'

export const cardAndToolbar = definePattern({
  id: 'card-and-toolbar',
  name: 'Card & Toolbar Composition',
  category: 'layout',
  status: 'recommended',
  description:
    'Enforces Card slot hierarchy across transparent Box/Stack wrappers, Toolbar group and separator structure, and deprecation of LegacyButton.',
  tags: ['card', 'toolbar', 'layout', 'navigation'],
  anatomy: {
    slot: 'root',
    component: 'Card',
    severity: 'warning',
    children: [
      { slot: 'header', component: 'Card.Header', cardinality: '0..1', ownedByParent: true },
      { slot: 'body', component: 'Card.Body', cardinality: '1', ownedByParent: true },
      { slot: 'footer', component: 'Card.Footer', cardinality: '0..1', ownedByParent: true },
    ],
  },
  rules: [
    {
      id: 'card-slot-order',
      severity: 'warning',
      when: 'Card',
      assert: {
        kind: 'siblingOrder',
        order: ['Card.Header', 'Card.Body', 'Card.Footer'],
      },
      message: 'Card slots must appear in order: Card.Header, Card.Body, Card.Footer.',
    },
    {
      id: 'card-single-primary-cta',
      severity: 'warning',
      when: 'Card',
      assert: {
        kind: 'maxDescendants',
        match: { component: 'Button', props: { variant: 'primary' } },
        max: 1,
        stopAt: ['Modal.Root'],
      },
      message: 'Card should contain at most one primary Button.',
    },
    {
      id: 'toolbar-button-requires-group',
      severity: 'error',
      when: 'Toolbar.Button',
      assert: {
        kind: 'requiresParent',
        match: 'Toolbar.Group',
        depth: 'semantic',
      },
      message: 'Toolbar.Button must be placed inside a Toolbar.Group.',
    },
    {
      id: 'toolbar-no-adjacent-separators',
      severity: 'warning',
      when: 'Toolbar.Separator',
      assert: {
        kind: 'forbidsSibling',
        match: 'Toolbar.Separator',
        adjacent: true,
      },
      message: 'Do not place two Toolbar.Separator elements directly next to each other.',
    },
    {
      id: 'toolbar-unique-button-values',
      severity: 'error',
      when: 'Toolbar',
      assert: {
        kind: 'uniqueProp',
        match: 'Toolbar.Button',
        prop: 'value',
      },
      message: 'Each Toolbar.Button inside a Toolbar must have a unique `value`.',
    },
    {
      id: 'icon-only-button-aria-label',
      severity: 'error',
      when: {
        component: ['Button', 'Toolbar.Button'],
        props: { iconOnly: true },
      },
      assert: {
        kind: 'propConstraints',
        props: {
          'aria-label': { required: true },
        },
      },
      message: 'Icon-only Button or Toolbar.Button must provide an `aria-label` prop.',
    },
    {
      id: 'no-legacy-button',
      severity: 'warning',
      assert: {
        kind: 'forbidsComponent',
        match: 'LegacyButton',
        useInstead: 'Button',
      },
      message: 'LegacyButton is deprecated; use Button instead.',
    },
  ],
})
