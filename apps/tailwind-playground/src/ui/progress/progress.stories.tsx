import { Meta, StoryObj } from '@storybook/react-vite'

import { Progress } from '@/ui'

import { ProgressUpload } from './examples/progress.upload'

const meta = {
  title: 'Feedback/Progress',
  component: Progress,
  args: { value: 60, label: 'Uploading', showValue: true },
} satisfies Meta<typeof Progress>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {}

export const LiveUpload: Story = { name: 'Live upload', render: () => <ProgressUpload /> }
