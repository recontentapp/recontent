import { definePattern } from './helpers'

export default definePattern({
  id: 'card-section-layout',
  name: 'Card Section Layout',
  category: 'layout',
  status: 'recommended',
  description: 'Structured surface grouping related content with clear action hierarchy.',
  whenNotToUse: ['Modal confirmation flows — use Dialog instead.'],
  tags: ['card', 'layout', 'actions'],
  anatomy: {
    slot: 'root',
    component: 'Card',
    children: [
      { slot: 'header', component: 'CardHeader', cardinality: '0..1' },
      { slot: 'body', component: 'CardBody', cardinality: '1' },
      { slot: 'footer', component: 'CardFooter', cardinality: '0..1' },
    ],
  },
  rules: [
    {
      id: 'card-single-primary-cta',
      severity: 'warning',
      when: { component: 'Card' },
      assert: {
        kind: 'max_descendants',
        match: { component: 'Button', props: { variant: 'primary' } },
        max: 1,
        stopAt: { component: ['Popover', 'Dialog'] },
      },
      message: 'Card should contain at most one primary Button (excluding nested Cards/Overlays).',
      suggestion: 'Keep one primary CTA per Card and use secondary/ghost for other actions.',
    },
    {
      id: 'card-requires-immediate-body',
      severity: 'info',
      when: { component: 'Card' },
      assert: {
        kind: 'requires_child',
        match: { component: 'CardBody' },
        depth: 'immediate',
      },
      message: 'Card should have CardBody as an immediate child.',
      suggestion: 'Place <CardBody> directly under <Card> without intermediate wrappers.',
    },
    {
      id: 'card-footer-requires-card',
      severity: 'error',
      when: { component: 'CardFooter' },
      assert: {
        kind: 'requires_ancestor',
        match: { component: 'Card' },
      },
      message: 'CardFooter must be rendered inside a Card.',
      suggestion: 'Move CardFooter inside <Card> or use Dialog.Footer inside <Dialog>.',
    },
    {
      id: 'no-legacy-button-variant',
      severity: 'warning',
      when: { component: 'Button' },
      assert: {
        kind: 'prop_constraints',
        props: { variant: { forbidden: ['legacy'] } },
      },
      message: 'Button variant="legacy" is deprecated.',
      suggestion: 'Replace variant="legacy" with "secondary" or "ghost".',
    },
  ],
})
