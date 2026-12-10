import { Meta, StoryObj } from '@storybook/react-vite'

import { Alert } from '@/ui'

import { AlertWithAction } from './examples/alert.action'
import { AlertVariants } from './examples/alert.variants'

const meta = {
  title: 'Feedback/Alert',
  component: Alert,
  args: {
    title: 'Heads up!',
    children: 'You can add components to your app using the CLI.',
    variant: 'info',
  },
} satisfies Meta<typeof Alert>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {}

export const Variants: Story = { render: () => <AlertVariants /> }

export const WithAction: Story = { name: 'With action', render: () => <AlertWithAction /> }
