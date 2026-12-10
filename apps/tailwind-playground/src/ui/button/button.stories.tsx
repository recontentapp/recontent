import { Meta, StoryObj } from '@storybook/react-vite'

import { Button } from '@/ui'

import { ButtonWithIcon } from './examples/button.icon'
import { ButtonLoading } from './examples/button.loading'
import { ButtonSizes } from './examples/button.sizes'
import { ButtonVariants } from './examples/button.variants'

const meta = {
  title: 'Actions/Button',
  component: Button,
  args: { children: 'Button', variant: 'primary', size: 'md' },
} satisfies Meta<typeof Button>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {}

export const Variants: Story = { render: () => <ButtonVariants /> }

export const Sizes: Story = { render: () => <ButtonSizes /> }

export const WithAnIcon: Story = { name: 'With an icon', render: () => <ButtonWithIcon /> }

export const Loading: Story = { render: () => <ButtonLoading /> }
