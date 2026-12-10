import { Meta, StoryObj } from '@storybook/react-vite'

import { DialogControlled } from './examples/dialog.controlled'
import { DialogEditProfile } from './examples/dialog.edit-profile'

const meta = { title: 'Overlays/Dialog' } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

export const EditProfile: Story = { name: 'Edit profile', render: () => <DialogEditProfile /> }

export const Controlled: Story = { render: () => <DialogControlled /> }
