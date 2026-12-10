import { Meta, StoryObj } from '@storybook/react-vite'

import { Badge } from '@/ui'

import { BadgeStatus } from './examples/badge.status'
import { BadgeVariants } from './examples/badge.variants'

const meta = {
  title: 'Data display/Badge',
  component: Badge,
  args: { children: 'Badge', variant: 'default' },
} satisfies Meta<typeof Badge>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {}

export const Variants: Story = { render: () => <BadgeVariants /> }

export const StatusInATable: Story = { name: 'Status in a table', render: () => <BadgeStatus /> }
