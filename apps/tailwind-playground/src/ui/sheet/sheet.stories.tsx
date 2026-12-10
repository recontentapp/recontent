import { Meta, StoryObj } from '@storybook/react-vite'

import { SheetFilters } from './examples/sheet.filters'

const meta = { title: 'Overlays/Sheet' } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

export const Filters: Story = { render: () => <SheetFilters /> }
