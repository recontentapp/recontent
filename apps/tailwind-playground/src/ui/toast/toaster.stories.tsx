import { Meta, StoryObj } from '@storybook/react-vite'

import { ToasterSetup } from './examples/toaster.setup'
import { ToasterTypes } from './examples/toaster.types'
import { ToasterUndo } from './examples/toaster.undo'

const meta = { title: 'Feedback/Toaster' } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

export const Setup: Story = { render: () => <ToasterSetup /> }

export const Types: Story = { render: () => <ToasterTypes /> }

export const UndoAction: Story = { name: 'Undo action', render: () => <ToasterUndo /> }
