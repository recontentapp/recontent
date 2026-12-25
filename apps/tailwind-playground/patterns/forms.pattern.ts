import { definePattern } from './helpers'

export const formComposition = definePattern({
  id: 'form-composition',
  name: 'Form Composition',
  category: 'form',
  status: 'recommended',
  description:
    'Ensures form controls are labelled with Field, icon-only buttons declare an accessible label, and forms keep a single primary submit action.',
  whenToUse: ['Building forms, settings panels, and filter controls.'],
  tags: ['form', 'field', 'accessibility', 'a11y'],
  anatomy: {
    slot: 'root',
    component: 'Field',
    severity: 'warning',
    children: [
      {
        slot: 'control',
        component: ['Input', 'Textarea', 'Select', 'Combobox', 'RadioGroup', 'Slider'],
        cardinality: '1',
        depth: 'semantic',
        allowConditional: true,
      },
    ],
  },
  rules: [
    {
      id: 'field-no-nested-field',
      severity: 'error',
      when: 'Field',
      assert: {
        kind: 'forbidsDescendant',
        match: 'Field',
      },
      message: 'Do not nest a Field inside another Field.',
    },
    {
      id: 'controls-require-field',
      severity: 'warning',
      when: ['Input', 'Textarea', 'Combobox', 'Slider'],
      condition: {
        notAncestor: 'Field',
      },
      assert: {
        kind: 'requiresAncestor',
        match: 'Field',
      },
      message:
        'Wrap form controls in a Field so the label and errors are wired for screen readers.',
      suggestion: 'Place the control inside <Field label="...">.',
    },
    {
      id: 'icon-button-requires-label',
      severity: 'error',
      when: {
        component: 'Button',
        props: { icon: { present: true } },
        hasChildren: false,
        hasTextChildren: false,
      },
      assert: {
        kind: 'propConstraints',
        props: {
          label: { required: true },
        },
      },
      message: 'Icon-only Button requires an accessible `label` prop.',
      suggestion: 'Add label="Describe the action" or pass visible text children.',
    },
    {
      id: 'form-single-submit-button',
      severity: 'warning',
      when: { htmlTag: 'form' },
      assert: {
        kind: 'maxDescendants',
        match: { component: 'Button', props: { type: 'submit' } },
        max: 1,
        stopAt: ['Dialog', 'Sheet', 'Popover'],
      },
      message: 'A form should contain at most one submit Button.',
      suggestion: 'Keep one type="submit" button and set type="button" on secondary actions.',
    },
    {
      id: 'alert-dialog-explicit-confirm',
      severity: 'warning',
      when: 'AlertDialog',
      assert: {
        kind: 'propConstraints',
        props: {
          confirmLabel: { not: ['OK', 'Ok', 'ok', 'Yes', 'Submit'] },
        },
      },
      message:
        'AlertDialog confirmLabel should name the specific action verb, never "OK" or "Yes".',
      suggestion: 'Use an explicit verb phrase like "Delete project" or "Revoke token".',
    },
  ],
})
