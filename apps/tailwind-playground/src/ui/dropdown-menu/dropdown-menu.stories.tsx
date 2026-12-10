import { Meta, StoryObj } from '@storybook/react-vite'

import { DropdownMenuAccount } from './examples/dropdown-menu.account'
import { DropdownMenuCheckboxes } from './examples/dropdown-menu.checkboxes'

const meta = { title: 'Overlays/DropdownMenu' } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

export const AccountMenu: Story = { name: 'Account menu', render: () => <DropdownMenuAccount /> }

export const CheckboxItems: Story = {
  name: 'Checkbox items',
  render: () => <DropdownMenuCheckboxes />,
}
