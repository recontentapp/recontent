import { Meta, StoryObj } from '@storybook/react-vite'

import { TooltipIconButton } from './examples/tooltip.icon-button'
import { TooltipSides } from './examples/tooltip.sides'

const meta = { title: 'Overlays/Tooltip' } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

export const IconButton: Story = { name: 'Icon button', render: () => <TooltipIconButton /> }

export const Sides: Story = { render: () => <TooltipSides /> }
