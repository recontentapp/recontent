import { Meta, StoryObj } from '@storybook/react-vite'

import { Switch } from '@/ui'

import { SwitchSettings } from './examples/switch.settings'

const meta = {
  title: 'Forms/Switch',
  component: Switch,
  args: { label: 'Airplane mode' },
} satisfies Meta<typeof Switch>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {}

export const SettingsList: Story = { name: 'Settings list', render: () => <SwitchSettings /> }
