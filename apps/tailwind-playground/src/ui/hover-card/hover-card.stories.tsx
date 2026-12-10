import { Meta, StoryObj } from '@storybook/react-vite'

import { HoverCardProfile } from './examples/hover-card.profile'

const meta = { title: 'Overlays/HoverCard' } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

export const Profile: Story = { render: () => <HoverCardProfile /> }
