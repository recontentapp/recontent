import { Meta, StoryObj } from '@storybook/react-vite'

import { ComboboxBasic } from './examples/combobox.basic'

const meta = { title: 'Forms/Combobox' } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

export const Basic: Story = { render: () => <ComboboxBasic /> }
