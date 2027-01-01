import { FormEvent, useState } from 'react'

import {
  Accordion,
  AlertDialog,
  Badge,
  Button,
  Card,
  ContextMenu,
  Dialog,
  DropdownMenu,
  Field,
  Heading,
  Input,
  Select,
  Separator,
  Sheet,
  Tabs,
  Text,
  Textarea,
  Tooltip,
  toast,
} from '@/ui'

import { DialogFooterActions } from './DialogFooterActions'

const regionOptions = [
  { value: 'us-east', label: 'US East' },
  { value: 'eu-west', label: 'EU West' },
  { value: 'ap-south', label: 'AP South' },
]

export function WorkspacePatternsDemo() {
  const [name, setName] = useState('Acme Design System')
  const [region, setRegion] = useState<string | null>('eu-west')
  const [notes, setNotes] = useState('Shared tokens, patterns, and Base UI primitives.')
  const [dialogMode, setDialogMode] = useState<'edit' | 'delete'>('edit')

  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    toast.success('Workspace saved', { description: `${name} (${region ?? 'default'})` })
  }

  return (
    <section className="grid gap-6">
      <div className="grid gap-1">
        <Heading level={2} size="heading">
          Composed Patterns Showcase
        </Heading>
        <Text tone="muted">
          Exercises Recontent composition patterns: overlays, named prop slots, cross-file helper
          inlining, mutually exclusive guards, forms, and menu subcomponent ownership.
        </Text>
      </div>

      <div className="grid gap-6 md:grid-cols-2">
        <Card
          title="Workspace settings"
          description="Configured via typed patterns in patterns/."
          action={
            <DropdownMenu
              trigger={
                <Tooltip content="Workspace options">
                  <Button variant="ghost" icon="ellipsis" label="Workspace options" />
                </Tooltip>
              }
            >
              <DropdownMenu.Group label="Actions">
                <DropdownMenu.Item icon="settings" onSelect={() => setDialogMode('edit')}>
                  Edit mode
                </DropdownMenu.Item>
                <DropdownMenu.Item
                  icon="trash"
                  destructive
                  onSelect={() => setDialogMode('delete')}
                >
                  Archive mode
                </DropdownMenu.Item>
              </DropdownMenu.Group>
              <DropdownMenu.Separator />
              <DropdownMenu.CheckboxItem defaultChecked>
                Enforce patterns in CI
              </DropdownMenu.CheckboxItem>
            </DropdownMenu>
          }
          footer={
            <>
              <Dialog
                trigger={<Button variant="outline">Quick action</Button>}
                title={dialogMode === 'edit' ? 'Edit workspace' : 'Archive workspace'}
                description="Footer actions are inlined from DialogFooterActions.tsx."
                footer={
                  <DialogFooterActions
                    mode={dialogMode}
                    onConfirm={() => toast.show(`Confirmed (${dialogMode})`)}
                  />
                }
              >
                <Field label="Confirmation note">
                  <Input defaultValue={name} />
                </Field>
              </Dialog>

              <AlertDialog
                trigger={<Button variant="destructive">Delete workspace</Button>}
                title="Delete this workspace?"
                description="All tokens and snapshots will be permanently removed."
                confirmLabel="Delete workspace"
                destructive
                onConfirm={() => toast.error('Workspace deleted')}
              />
            </>
          }
        >
          <form onSubmit={handleSubmit} className="grid gap-4">
            <Field label="Workspace name" required>
              <Input value={name} onValueChange={setName} />
            </Field>
            <Field label="Primary region" description="Used for edge snapshot delivery.">
              <Select options={regionOptions} value={region} onValueChange={setRegion} />
            </Field>
            <Field label="Notes">
              <Textarea value={notes} onValueChange={setNotes} rows={3} />
            </Field>
            <Separator />
            <div className="flex items-center justify-between gap-2">
              <Badge variant="secondary">Patterns active</Badge>
              <Button type="submit" variant="primary">
                Save settings
              </Button>
            </div>
          </form>
        </Card>

        <Card
          title="Overlays, menus & data display"
          description="Right-click the preview box or inspect the FAQ accordion."
          footer={
            <Sheet
              trigger={<Button variant="outline">Open audit sheet</Button>}
              title="Conformance audit"
              description="Sheet.Close is verified to stay inside Sheet."
              footer={
                <Sheet.Close>
                  <Button variant="secondary">Close sheet</Button>
                </Sheet.Close>
              }
            >
              <Tabs
                tabs={[
                  {
                    value: 'summary',
                    label: 'Summary',
                    content: <Text tone="muted">All composed rules verified statically.</Text>,
                  },
                  {
                    value: 'rules',
                    label: 'Rules',
                    content: (
                      <Text tone="muted">
                        Checks overlays, forms, layout, and Tailwind token styling.
                      </Text>
                    ),
                  },
                ]}
              />
            </Sheet>
          }
        >
          <div className="grid gap-4">
            <ContextMenu
              target={
                <div className="rounded-lg border border-dashed bg-muted p-4 text-center text-caption text-muted-foreground">
                  Right-click here for ContextMenu
                </div>
              }
            >
              <ContextMenu.Group label="Context">
                <ContextMenu.Item icon="copy" onSelect={() => toast.show('Copied token')}>
                  Copy token path
                </ContextMenu.Item>
                <ContextMenu.Item icon="info" onSelect={() => toast.show('Opened docs')}>
                  Open docs
                </ContextMenu.Item>
              </ContextMenu.Group>
            </ContextMenu>

            <Accordion defaultValue={['patterns']}>
              <Accordion.Item value="patterns" title="Why typed patterns?">
                Component names, prop keys, and literal values are checked against your TypeScript
                barrel.
              </Accordion.Item>
              <Accordion.Item value="introspection" title="How does introspection help?">
                Recontent cross-checks patterns against introspected components and exports
                recontent.json for agents.
              </Accordion.Item>
            </Accordion>
          </div>
        </Card>
      </div>
    </section>
  )
}
