import { ComponentType, useEffect, useState } from 'react'

import { Heading, Select, Switch, Text, Toaster } from '@/ui'

import { WorkspacePatternsDemo } from './patterns-demo/WorkspacePatternsDemo'

// Every documented example, so this page doubles as a visual check of the whole library.
const modules = import.meta.glob<Record<string, ComponentType>>('./ui/*/examples/*.tsx', {
  eager: true,
})

const sections = Object.entries(modules).reduce<Record<string, [string, ComponentType][]>>(
  (acc, [path, module]) => {
    const component = path.split('/')[2]

    for (const [name, Example] of Object.entries(module)) {
      ;(acc[component] ??= []).push([name, Example])
    }

    return acc
  },
  {},
)

const brands = [
  { value: 'indigo', label: 'Indigo' },
  { value: 'teal', label: 'Teal' },
  { value: 'rose', label: 'Rose' },
]

export function App() {
  const [dark, setDark] = useState(false)
  const [brand, setBrand] = useState<string | null>('indigo')

  useEffect(() => {
    const { classList } = document.documentElement
    classList.toggle('mode-dark', dark)
    classList.toggle('brand-teal', brand === 'teal')
    classList.toggle('brand-rose', brand === 'rose')
  }, [dark, brand])

  return (
    <main className="mx-auto grid max-w-5xl gap-12 px-6 py-12">
      <header className="flex flex-wrap items-end justify-between gap-6">
        <div className="grid gap-2">
          <Heading level={1}>Playground UI</Heading>
          <Text variant="lead" tone="muted">
            Every component example, themed by{' '}
            <Text as="span" variant="code">
              recontent.config.ts
            </Text>
            .
          </Text>
        </div>
        <div className="flex items-center gap-6">
          <div className="w-32">
            <Select options={brands} value={brand} onValueChange={setBrand} />
          </div>
          <Switch label="Dark mode" checked={dark} onCheckedChange={setDark} />
        </div>
      </header>

      <WorkspacePatternsDemo />

      {Object.entries(sections).map(([component, examples]) => (
        <section key={component} className="grid gap-4">
          <Heading level={2} size="heading">
            {component}
          </Heading>
          <div className="grid gap-4 md:grid-cols-2">
            {examples.map(([name, Example]) => (
              <div
                key={name}
                className="flex min-h-40 items-center justify-center overflow-x-auto rounded-xl border p-6"
              >
                <Example />
              </div>
            ))}
          </div>
        </section>
      ))}
      <Toaster />
    </main>
  )
}
