import { Meta, StoryObj } from '@storybook/react-vite'

import { SelectBasic } from './examples/select.basic'
import { SelectInField } from './examples/select.field'

const meta = { title: 'Forms/Select' } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

export const Basic: Story = { render: () => <SelectBasic /> }

export const InAField: Story = { name: 'In a field', render: () => <SelectInField /> }
