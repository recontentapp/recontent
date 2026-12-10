import { Meta, StoryObj } from '@storybook/react-vite'

import { Text } from '@/ui'

import { TextTones } from './examples/text.tones'
import { TextVariants } from './examples/text.variants'

const meta = {
  title: 'Foundations/Text',
  component: Text,
  args: { children: 'The quick brown fox jumps over the lazy dog.' },
} satisfies Meta<typeof Text>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {}

export const Variants: Story = { render: () => <TextVariants /> }

export const Tones: Story = { render: () => <TextTones /> }
