import { Meta, StoryObj } from '@storybook/react-vite'

import { AlertDialogDelete } from './examples/alert-dialog.delete'

const meta = { title: 'Overlays/AlertDialog' } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

export const Delete: Story = { render: () => <AlertDialogDelete /> }
