import { Meta, StoryObj } from '@storybook/react-vite'

import { Toggle } from '@/ui'

import { ToggleWithText } from './examples/toggle.text'

const meta = {
  title: 'Actions/Toggle',
  component: Toggle,
  args: { icon: 'bold', label: 'Bold' },
} satisfies Meta<typeof Toggle>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {}

export const WithText: Story = { name: 'With text', render: () => <ToggleWithText /> }
