import { Badge, Table, TableColumn } from '@/ui'

type Invoice = {
  id: string
  customer: string
  status: 'paid' | 'pending' | 'overdue'
  amount: number
}

const invoices: Invoice[] = [
  { id: 'INV-001', customer: 'Acme Inc.', status: 'paid', amount: 250 },
  { id: 'INV-002', customer: 'Globex', status: 'pending', amount: 1200 },
  { id: 'INV-003', customer: 'Initech', status: 'overdue', amount: 89.5 },
  { id: 'INV-004', customer: 'Umbrella', status: 'paid', amount: 4300 },
]

const statusVariants = { paid: 'success', pending: 'warning', overdue: 'destructive' } as const

const currency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })

const columns: TableColumn<Invoice>[] = [
  {
    id: 'id',
    header: 'Invoice',
    cell: (invoice) => <span className="font-medium">{invoice.id}</span>,
  },
  { id: 'customer', header: 'Customer', cell: (invoice) => invoice.customer },
  {
    id: 'status',
    header: 'Status',
    cell: (invoice) => <Badge variant={statusVariants[invoice.status]}>{invoice.status}</Badge>,
  },
  {
    id: 'amount',
    header: 'Amount',
    align: 'right',
    cell: (invoice) => currency.format(invoice.amount),
  },
]

export function TableInvoices() {
  return (
    <div className="w-[36rem]">
      <Table
        columns={columns}
        rows={invoices}
        rowKey={(invoice) => invoice.id}
        caption="Invoices issued in March."
      />
    </div>
  )
}
