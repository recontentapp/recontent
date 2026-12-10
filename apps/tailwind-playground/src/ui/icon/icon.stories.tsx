import { Meta, StoryObj } from '@storybook/react-vite'

import { Icon } from '@/ui'

import { IconGallery } from './examples/icon.gallery'
import { IconSizes } from './examples/icon.sizes'

const meta = {
  title: 'Foundations/Icon',
  component: Icon,
  args: { name: 'settings', size: 'lg' },
} satisfies Meta<typeof Icon>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {}

export const Sizes: Story = { render: () => <IconSizes /> }

export const Gallery: Story = { render: () => <IconGallery /> }
