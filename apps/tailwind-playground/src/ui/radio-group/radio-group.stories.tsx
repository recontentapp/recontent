import { Meta, StoryObj } from '@storybook/react-vite'

import { RadioGroupBasic } from './examples/radio-group.basic'
import { RadioGroupWithDescriptions } from './examples/radio-group.descriptions'

const meta = { title: 'Forms/RadioGroup' } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

export const Basic: Story = { render: () => <RadioGroupBasic /> }

export const WithDescriptions: Story = {
  name: 'With descriptions',
  render: () => <RadioGroupWithDescriptions />,
}
