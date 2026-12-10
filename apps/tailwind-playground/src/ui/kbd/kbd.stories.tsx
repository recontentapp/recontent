import { Meta, StoryObj } from '@storybook/react-vite'

import { Kbd } from '@/ui'

import { KbdSentence } from './examples/kbd.sentence'

const meta = {
  title: 'Data display/Kbd',
  component: Kbd,
  args: { keys: ['⌘', 'K'] },
} satisfies Meta<typeof Kbd>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {}

export const InASentence: Story = { name: 'In a sentence', render: () => <KbdSentence /> }
