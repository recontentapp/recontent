import { Meta, StoryObj } from '@storybook/react-vite'

import { AspectRatioImage } from './examples/aspect-ratio.image'

const meta = { title: 'Layout/AspectRatio' } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

export const WidescreenImage: Story = {
  name: 'Widescreen image',
  render: () => <AspectRatioImage />,
}
