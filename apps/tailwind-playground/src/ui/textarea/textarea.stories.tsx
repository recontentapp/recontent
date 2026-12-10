import { Meta, StoryObj } from '@storybook/react-vite'

import { Textarea } from '@/ui'

import { TextareaBasic } from './examples/textarea.basic'

const meta = {
  title: 'Forms/Textarea',
  component: Textarea,
  args: { placeholder: 'Type your message here.' },
} satisfies Meta<typeof Textarea>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {}

export const Basic: Story = { render: () => <TextareaBasic /> }
