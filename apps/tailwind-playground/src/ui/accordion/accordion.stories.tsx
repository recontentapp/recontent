import { Meta, StoryObj } from '@storybook/react-vite'

import { AccordionFaq } from './examples/accordion.faq'
import { AccordionMultiple } from './examples/accordion.multiple'

const meta = { title: 'Data display/Accordion' } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

export const Faq: Story = { name: 'FAQ', render: () => <AccordionFaq /> }

export const MultipleOpen: Story = { name: 'Multiple open', render: () => <AccordionMultiple /> }
