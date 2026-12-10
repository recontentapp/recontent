import { Meta, StoryObj } from '@storybook/react-vite'

import { Avatar } from '@/ui'

import { AvatarFallback } from './examples/avatar.fallback'
import { AvatarStacked } from './examples/avatar.stacked'

const meta = {
  title: 'Data display/Avatar',
  component: Avatar,
  args: { name: 'Ada Lovelace', size: 'md' },
} satisfies Meta<typeof Avatar>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {}

export const ImageAndFallback: Story = {
  name: 'Image and fallback',
  render: () => <AvatarFallback />,
}

export const Stacked: Story = { render: () => <AvatarStacked /> }
