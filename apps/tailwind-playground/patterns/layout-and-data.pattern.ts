import { definePattern } from './helpers'

export const layoutAndData = definePattern({
  id: 'layout-and-data',
  name: 'Layout & Data Display',
  category: 'layout',
  status: 'recommended',
  description:
    'Prevents nested Cards, enforces Accordion item ownership and unique values, and flags deprecated components.',
  tags: ['card', 'accordion', 'tabs', 'deprecation'],
  anatomy: {
    slot: 'root',
    component: 'Accordion',
    severity: 'warning',
    children: [
      {
        slot: 'item',
        component: 'Accordion.Item',
        cardinality: '1..*',
        ownedByParent: true,
      },
    ],
  },
  rules: [
    {
      id: 'no-nested-card',
      severity: 'warning',
      when: 'Card',
      assert: {
        kind: 'forbidsDescendant',
        match: 'Card',
        stopAt: ['Dialog', 'Sheet', 'Popover'],
      },
      message: 'Do not nest a Card inside another Card.',
      suggestion: 'Use a Separator to divide sections inside a single Card.',
    },
    {
      id: 'card-single-primary-cta',
      severity: 'warning',
      when: 'Card',
      assert: {
        kind: 'maxDescendants',
        match: { component: 'Button', props: { variant: 'primary' } },
        max: 1,
        stopAt: ['Dialog', 'Sheet', 'Popover', 'AlertDialog'],
      },
      message: 'Card should contain at most one primary Button.',
      suggestion: 'Use variant="secondary", "outline", or "ghost" for secondary card actions.',
    },
    {
      id: 'accordion-unique-item-values',
      severity: 'error',
      when: 'Accordion',
      assert: {
        kind: 'uniqueProp',
        match: 'Accordion.Item',
        prop: 'value',
      },
      message: 'Each Accordion.Item inside an Accordion must have a unique `value` prop.',
    },
    {
      id: 'no-deprecated-loader',
      severity: 'warning',
      assert: {
        kind: 'forbidsComponent',
        match: 'Loader',
        useInstead: 'Spinner',
      },
      message: 'Loader is deprecated.',
      suggestion: 'Replace <Loader /> with <Spinner />.',
    },
    {
      id: 'tabs-non-empty-items',
      severity: 'warning',
      when: 'Tabs',
      assert: {
        kind: 'propConstraints',
        props: {
          tabs: {
            every: {
              object: {
                value: { required: true },
                label: { required: true },
              },
            },
          },
        },
      },
      message: 'Every entry in Tabs `tabs` must define both `value` and `label`.',
    },
  ],
})
