import { Meta, StoryObj } from '@storybook/react-vite'

import { SeparatorBasic } from './examples/separator.basic'

const meta = { title: 'Layout/Separator' } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

export const HorizontalAndVertical: Story = {
  name: 'Horizontal and vertical',
  render: () => <SeparatorBasic />,
}
