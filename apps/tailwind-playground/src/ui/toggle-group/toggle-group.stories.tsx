import { Meta, StoryObj } from '@storybook/react-vite'

import { ToggleGroupAlignment } from './examples/toggle-group.alignment'
import { ToggleGroupFormatting } from './examples/toggle-group.formatting'

const meta = { title: 'Actions/ToggleGroup' } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

export const SingleChoice: Story = { name: 'Single choice', render: () => <ToggleGroupAlignment /> }

export const MultipleChoice: Story = {
  name: 'Multiple choice',
  render: () => <ToggleGroupFormatting />,
}
