import { Meta, StoryObj } from '@storybook/react-vite'

import { Checkbox } from '@/ui'

import { CheckboxWithDescription } from './examples/checkbox.description'
import { CheckboxIndeterminate } from './examples/checkbox.indeterminate'

const meta = {
  title: 'Forms/Checkbox',
  component: Checkbox,
  args: { label: 'Accept terms and conditions' },
} satisfies Meta<typeof Checkbox>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {}

export const WithDescription: Story = {
  name: 'With description',
  render: () => <CheckboxWithDescription />,
}

export const Indeterminate: Story = { render: () => <CheckboxIndeterminate /> }
