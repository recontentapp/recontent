import { Meta, StoryObj } from '@storybook/react-vite'

import { PopoverDimensions } from './examples/popover.dimensions'

const meta = { title: 'Overlays/Popover' } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

export const Dimensions: Story = { render: () => <PopoverDimensions /> }
