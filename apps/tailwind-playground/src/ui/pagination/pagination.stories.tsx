import { Meta, StoryObj } from '@storybook/react-vite'

import { PaginationBasic } from './examples/pagination.basic'

const meta = { title: 'Navigation/Pagination' } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

export const Controlled: Story = { render: () => <PaginationBasic /> }
