import { Table } from '@/ui'

type Member = { email: string; role: string }

export function TableEmpty() {
  return (
    <div className="w-[28rem]">
      <Table<Member>
        columns={[
          { id: 'email', header: 'Email', cell: (member) => member.email },
          { id: 'role', header: 'Role', cell: (member) => member.role },
        ]}
        rows={[]}
        rowKey={(member) => member.email}
        emptyMessage="No pending invitations."
      />
    </div>
  )
}
