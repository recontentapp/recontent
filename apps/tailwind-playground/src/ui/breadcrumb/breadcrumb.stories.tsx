import { Meta, StoryObj } from '@storybook/react-vite'

import { Breadcrumb } from '@/ui'

import { BreadcrumbBasic } from './examples/breadcrumb.basic'

const meta = {
  title: 'Navigation/Breadcrumb',
  component: Breadcrumb,
  args: { items: [{ label: 'Home', href: '#' }, { label: 'Settings' }] },
} satisfies Meta<typeof Breadcrumb>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {}

export const Basic: Story = { render: () => <BreadcrumbBasic /> }
