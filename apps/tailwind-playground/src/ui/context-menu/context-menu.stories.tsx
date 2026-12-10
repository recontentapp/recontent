import { Meta, StoryObj } from '@storybook/react-vite'

import { ContextMenuFile } from './examples/context-menu.file'

const meta = { title: 'Overlays/ContextMenu' } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

export const File: Story = { render: () => <ContextMenuFile /> }
