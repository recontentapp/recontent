import { Meta, StoryObj } from '@storybook/react-vite'

import { TabsAccount } from './examples/tabs.account'

const meta = { title: 'Navigation/Tabs' } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

export const AccountSettings: Story = { name: 'Account settings', render: () => <TabsAccount /> }
