import { Meta, StoryObj } from '@storybook/react-vite'

import { Empty } from '@/ui'

import { EmptyFirstUse } from './examples/empty.first-use'
import { EmptyNoResults } from './examples/empty.no-results'

const meta = {
  title: 'Feedback/Empty',
  component: Empty,
  args: { title: 'No projects yet', description: 'Create a project to get started.' },
} satisfies Meta<typeof Empty>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {}

export const FirstUse: Story = { name: 'First use', render: () => <EmptyFirstUse /> }

export const NoResults: Story = { name: 'No results', render: () => <EmptyNoResults /> }
