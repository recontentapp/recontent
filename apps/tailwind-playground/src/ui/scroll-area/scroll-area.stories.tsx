import { Meta, StoryObj } from '@storybook/react-vite'

import { ScrollAreaTags } from './examples/scroll-area.tags'

const meta = { title: 'Layout/ScrollArea' } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

export const TagList: Story = { name: 'Tag list', render: () => <ScrollAreaTags /> }
