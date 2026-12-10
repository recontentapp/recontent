import { Meta, StoryObj } from '@storybook/react-vite'

import { CardBasic } from './examples/card.basic'
import { CardWithFooter } from './examples/card.footer'

const meta = { title: 'Layout/Card' } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

export const Basic: Story = { render: () => <CardBasic /> }

export const WithActionAndFooter: Story = {
  name: 'With action and footer',
  render: () => <CardWithFooter />,
}
