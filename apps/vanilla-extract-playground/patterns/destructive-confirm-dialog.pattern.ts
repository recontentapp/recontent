import { definePattern } from './helpers'

export default definePattern({
  id: 'destructive-confirm-dialog',
  name: 'Destructive Confirmation Dialog',
  category: 'overlay',
  status: 'recommended',
  description: 'Confirms irreversible actions affecting multiple records or high-impact state.',
  whenToUse: [
    'Deleting workspace resources, revoking tokens, or other irreversible bulk mutations.',
  ],
  whenNotToUse: [
    'Reversible single-item deletes — prefer an immediate action with an Undo Toast.',
    'Long multi-field forms — use a dedicated route instead.',
  ],
  tags: ['modal', 'confirmation', 'overlay'],
  anatomy: {
    slot: 'root',
    component: 'Dialog',
    condition: {
      descendants: { match: { component: 'Button', props: { variant: 'destructive' } }, min: 1 },
    },
    severity: 'warning',
    children: [
      { slot: 'header', component: 'Dialog.Header', cardinality: '1', ownedByParent: true },
      { slot: 'body', component: 'Dialog.Body', cardinality: '1', ownedByParent: true },
      {
        slot: 'footer',
        component: 'Dialog.Footer',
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
      id: 'dialog-footer-single-primary',
      severity: 'warning',
      when: 'Dialog.Footer',
      assert: {
        kind: 'maxDescendants',
        match: { component: 'Button', props: { variant: ['primary', 'destructive'] } },
        max: 1,
        stopAt: 'Popover',
      },
      message: 'Dialog.Footer should contain at most one primary or destructive Button.',
      suggestion: 'Downgrade secondary actions to variant="secondary" or variant="ghost".',
    },
    {
      id: 'dialog-footer-min-action',
      severity: 'warning',
      when: 'Dialog.Footer',
      assert: {
        kind: 'minDescendants',
        match: 'Button',
        min: 1,
      },
      message: 'Dialog.Footer must include at least one Button action.',
      suggestion: 'Add a dismiss or confirm Button inside Dialog.Footer.',
    },
    {
      id: 'dialog-requires-header',
      severity: 'warning',
      when: 'Dialog',
      assert: {
        kind: 'requiresChild',
        match: 'Dialog.Header',
        depth: 'semantic',
      },
      message: 'Dialog requires a semantic child Dialog.Header.',
      suggestion: 'Render <Dialog.Header title="..." /> directly or inside Box/Stack.',
    },
    {
      id: 'dialog-header-requires-title',
      severity: 'warning',
      when: 'Dialog.Header',
      assert: {
        kind: 'propConstraints',
        props: { title: { required: true } },
      },
      message: 'Dialog.Header requires a title prop for accessible labeling.',
      suggestion: 'Pass a non-empty title prop to Dialog.Header.',
    },
  ],
})
