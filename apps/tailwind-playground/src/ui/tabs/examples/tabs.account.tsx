import { Button, Card, Field, Input, Tabs } from '@/ui'

export function TabsAccount() {
  return (
    <div className="w-96">
      <Tabs
        tabs={[
          {
            value: 'account',
            label: 'Account',
            content: (
              <Card
                title="Account"
                description="Update your public profile."
                footer={<Button>Save</Button>}
              >
                <Field label="Name">
                  <Input defaultValue="Ada Lovelace" />
                </Field>
              </Card>
            ),
          },
          {
            value: 'password',
            label: 'Password',
            content: (
              <Card
                title="Password"
                description="You will be signed out of other sessions."
                footer={<Button>Update password</Button>}
              >
                <Field label="New password">
                  <Input type="password" />
                </Field>
              </Card>
            ),
          },
          { value: 'billing', label: 'Billing', content: null, disabled: true },
        ]}
      />
    </div>
  )
}
