import { Meta, StoryObj } from '@storybook/react-vite'

import { CollapsibleSettings } from './examples/collapsible.settings'

const meta = { title: 'Data display/Collapsible' } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

export const AdvancedSettings: Story = {
  name: 'Advanced settings',
  render: () => <CollapsibleSettings />,
}
