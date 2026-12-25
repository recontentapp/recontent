import { definePattern } from './helpers'

export const modalComposition = definePattern({
  id: 'modal-composition',
  name: 'Modal Composition',
  category: 'overlay',
  status: 'recommended',
  description:
    'Enforces strict Header → Body → Footer anatomy on namespace-exported Modal.Root, including destructive confirmation ordering and nested Modal.Header.Badge.',
  whenToUse: ['Destructive confirmations or focused editing dialogs using Modal.*'],
  whenNotToUse: ['Inline expandable content — use Disclosure instead.'],
  tags: ['modal', 'overlay', 'namespace', 'anatomy'],
  anatomy: {
    slot: 'root',
    component: 'Modal.Root',
    severity: 'warning',
    order: 'strict',
    strictSlots: true,
    condition: {
      descendants: { match: { component: 'Button', props: { variant: 'destructive' } }, min: 1 },
    },
    children: [
      {
        slot: 'header',
        component: 'Modal.Header',
        cardinality: '1',
        ownedByParent: true,
        children: [
          {
            slot: 'badge',
            component: 'Modal.Header.Badge',
            cardinality: '0..1',
            ownedByParent: true,
          },
        ],
      },
      {
        slot: 'body',
        component: 'Modal.Body',
        cardinality: '1',
        ownedByParent: true,
      },
      {
        slot: 'footer',
        component: 'Modal.Footer',
        cardinality: '1',
        ownedByParent: true,
        order: 'strict',
        children: [
          {
            slot: 'cancel',
            component: 'Button',
            props: { variant: ['secondary', 'ghost'] },
            cardinality: '1',
          },
          {
            slot: 'confirm',
            component: 'Button',
            props: { variant: 'destructive' },
            cardinality: '1',
          },
        ],
      },
    ],
  },
  rules: [
    {
      id: 'no-nested-modal',
      severity: 'error',
      when: 'Modal.Root',
      assert: {
        kind: 'forbidsDescendant',
        match: 'Modal.Root',
      },
      message: 'Do not nest a Modal.Root inside another Modal.Root.',
    },
    {
      id: 'modal-footer-single-primary',
      severity: 'warning',
      when: 'Modal.Footer',
      assert: {
        kind: 'maxDescendants',
        match: { component: 'Button', props: { variant: ['primary', 'destructive'] } },
        max: 1,
      },
      message: 'Modal.Footer must contain at most one primary or destructive Button.',
    },
    {
      id: 'modal-footer-min-action',
      severity: 'warning',
      when: 'Modal.Footer',
      assert: {
        kind: 'minDescendants',
        match: 'Button',
        min: 1,
      },
      message: 'Modal.Footer must include at least one Button action.',
    },
    {
      id: 'modal-header-requires-title',
      severity: 'error',
      when: 'Modal.Header',
      assert: {
        kind: 'propConstraints',
        props: { title: { required: true } },
      },
      message: 'Modal.Header requires a non-empty `title` prop.',
    },
  ],
})
