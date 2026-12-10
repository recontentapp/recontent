import { Meta, StoryObj } from '@storybook/react-vite'

import { Heading } from '@/ui'

import { HeadingLevels } from './examples/heading.levels'

const meta = {
  title: 'Foundations/Heading',
  component: Heading,
  args: { children: 'Design system', level: 2 },
} satisfies Meta<typeof Heading>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {}

export const Levels: Story = { render: () => <HeadingLevels /> }
