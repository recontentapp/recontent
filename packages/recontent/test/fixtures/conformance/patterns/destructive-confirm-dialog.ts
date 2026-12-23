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
    children: [
      { slot: 'header', component: 'Dialog.Header', cardinality: '1' },
      { slot: 'body', component: 'Dialog.Body', cardinality: '1' },
      {
        slot: 'footer',
        component: 'Dialog.Footer',
        cardinality: '1',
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
      when: { component: 'Dialog.Footer' },
      assert: {
        kind: 'max_descendants',
        match: { component: 'Button', props: { variant: ['primary', 'destructive'] } },
        max: 1,
        stopAt: { component: 'Popover' },
      },
      message: 'Dialog.Footer should contain at most one primary or destructive Button.',
      suggestion: 'Downgrade secondary actions to variant="secondary" or variant="ghost".',
    },
    {
      id: 'dialog-footer-min-action',
      severity: 'warning',
      when: { component: 'Dialog.Footer' },
      assert: {
        kind: 'min_descendants',
        match: { component: 'Button' },
        min: 1,
      },
      message: 'Dialog.Footer must include at least one Button action.',
      suggestion: 'Add a dismiss or confirm Button inside Dialog.Footer.',
    },
    {
      id: 'dialog-requires-header',
      severity: 'warning',
      when: { component: 'Dialog' },
      assert: {
        kind: 'requires_child',
        match: { component: 'Dialog.Header' },
        depth: 'semantic_child',
      },
      message: 'Dialog requires a semantic child Dialog.Header.',
      suggestion: 'Render <Dialog.Header title="..." /> directly or inside Box/Stack.',
    },
    {
      id: 'dialog-header-requires-title',
      severity: 'warning',
      when: { component: 'Dialog.Header' },
      assert: {
        kind: 'prop_constraints',
        props: { title: { required: true } },
      },
      message: 'Dialog.Header requires a title prop for accessible labeling.',
      suggestion: 'Pass a non-empty title prop to Dialog.Header.',
    },
    {
      id: 'no-nested-dialog',
      severity: 'error',
      when: { component: 'Dialog' },
      assert: {
        kind: 'forbids_descendant',
        match: { component: 'Dialog' },
      },
      message: 'Do not nest a Dialog inside another Dialog.',
      suggestion: 'Transition steps inside one Dialog body or promote to a dedicated route.',
    },
    {
      id: 'dialog-footer-requires-dialog',
      severity: 'error',
      when: { component: 'Dialog.Footer' },
      assert: {
        kind: 'requires_ancestor',
        match: { component: 'Dialog' },
      },
      message: 'Dialog.Footer must be rendered inside a Dialog.',
      suggestion: 'Wrap Dialog.Footer inside <Dialog> or use CardFooter for card actions.',
    },
  ],
  exampleTsx: `<Dialog open>
  <Dialog.Header title="Delete workspace?" />
  <Dialog.Body>This action cannot be undone.</Dialog.Body>
  <Dialog.Footer>
    <Button variant="secondary">Cancel</Button>
    <Button variant="destructive">Delete</Button>
  </Dialog.Footer>
</Dialog>`,
})
