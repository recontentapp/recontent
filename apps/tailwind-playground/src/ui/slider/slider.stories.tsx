import { Meta, StoryObj } from '@storybook/react-vite'

import { Slider } from '@/ui'

import { SliderInField } from './examples/slider.field'

const meta = {
  title: 'Forms/Slider',
  component: Slider,
  args: { defaultValue: 50 },
} satisfies Meta<typeof Slider>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {}

export const InAField: Story = { name: 'In a field', render: () => <SliderInField /> }
