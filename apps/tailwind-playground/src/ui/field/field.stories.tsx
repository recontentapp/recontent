import { Meta, StoryObj } from '@storybook/react-vite'

import { FieldBasic } from './examples/field.basic'
import { FieldError } from './examples/field.error'
import { FieldSignUpForm } from './examples/field.form'

const meta = { title: 'Forms/Field' } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

export const Basic: Story = { render: () => <FieldBasic /> }

export const Error: Story = { render: () => <FieldError /> }

export const SignUpForm: Story = { name: 'Sign-up form', render: () => <FieldSignUpForm /> }
