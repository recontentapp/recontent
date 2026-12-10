import { Meta, StoryObj } from '@storybook/react-vite'

import { Skeleton } from '@/ui'

import { SkeletonProfile } from './examples/skeleton.profile'

const meta = {
  title: 'Feedback/Skeleton',
  component: Skeleton,
  args: { shape: 'block', width: '16rem', height: '8rem' },
} satisfies Meta<typeof Skeleton>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {}

export const ProfileRow: Story = { name: 'Profile row', render: () => <SkeletonProfile /> }
