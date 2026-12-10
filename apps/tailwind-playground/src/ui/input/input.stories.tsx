import { Meta, StoryObj } from '@storybook/react-vite'

import { Input } from '@/ui'

import { InputBasic } from './examples/input.basic'
import { InputControlled } from './examples/input.controlled'

const meta = {
  title: 'Forms/Input',
  component: Input,
  args: { placeholder: 'Email' },
} satisfies Meta<typeof Input>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {}

export const Basic: Story = { render: () => <InputBasic /> }

export const Controlled: Story = { render: () => <InputControlled /> }
