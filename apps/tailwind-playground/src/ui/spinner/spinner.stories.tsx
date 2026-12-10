import { Meta, StoryObj } from '@storybook/react-vite'

import { Spinner } from '@/ui'

import { SpinnerSizes } from './examples/spinner.sizes'

const meta = {
  title: 'Feedback/Spinner',
  component: Spinner,
  args: { size: 'md' },
} satisfies Meta<typeof Spinner>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {}

export const Sizes: Story = { render: () => <SpinnerSizes /> }
