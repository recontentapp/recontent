import { Meta, StoryObj } from '@storybook/react-vite'

import { TableEmpty } from './examples/table.empty'
import { TableInvoices } from './examples/table.invoices'

const meta = { title: 'Data display/Table' } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

export const Invoices: Story = { render: () => <TableInvoices /> }

export const Empty: Story = { render: () => <TableEmpty /> }
