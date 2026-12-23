import './clean-tokens.css'
import type { ButtonProps } from '../../src/components'
import {
  Box,
  Button,
  Card,
  CardBody,
  CardFooter,
  CardHeader,
  Dialog,
  Popover,
  Stack,
  Sticker,
} from '../../src/components'

// TypeScript generic arrow function — `<T extends object>` MUST NOT be misparsed as an open JSX tag!
// oxlint-disable-next-line func-style
const pickFirst = <T extends object>(items: T[]): T | undefined => items[0]

type GenericListProps<T> = { items: T[]; label: string }
function GenericList<T>({ items, label }: GenericListProps<T>) {
  return (
    <Box padding="sm">
      <span>
        {label}: {items.length}
      </span>
    </Box>
  )
}

export function WrapperTolerantDialog({
  open,
  dynamicTitle,
  items,
  buttonSize,
}: {
  open: boolean
  dynamicTitle: string
  items: { id: string }[]
  buttonSize?: ButtonProps['size']
}) {
  const first = pickFirst(items)

  return (
    <Stack direction="column" gap="lg">
      <Dialog open={open}>
        {/* Transparent HTML + DS layout wrappers around Dialog.Header satisfy semantic_child */}
        <div style={{ color: 'var(--text-primary)', padding: 0 }}>
          <Box padding="md">
            <Stack direction="row" gap="sm">
              <Dialog.Header title={dynamicTitle} />
              <Sticker tilt="right">Safe</Sticker>
            </Stack>
          </Box>
        </div>

        <Dialog.Body>
          {/* Contractions / apostrophes inside conditional JSX MUST NOT break brace balancing! */}
          {open && (
            <p>
              Don't worry — you can't lose unsaved work here, and it's reversible for {first?.id}.
            </p>
          )}
          {items.length < 3 && <GenericList<string> items={['a', 'b']} label="Items" />}
        </Dialog.Body>

        <Dialog.Footer>
          <Button variant="secondary" size={buttonSize}>
            Cancel
          </Button>
          <Button variant="destructive">Delete</Button>
          {/* Popover is a stopAt boundary: a primary button inside it does NOT violate Dialog.Footer */}
          <Popover open={open}>
            <Button variant="primary">Learn more</Button>
          </Popover>
        </Dialog.Footer>
      </Dialog>

      {/* Nested Card inside Card: same-selector shadowing lets each Card have its own primary CTA */}
      <Card>
        <CardHeader>
          <Sticker tilt="left">Outer</Sticker>
        </CardHeader>
        <CardBody>
          <Button variant="primary">Outer primary</Button>
          <Card>
            <CardBody>
              <Button variant="primary">Inner primary</Button>
            </CardBody>
            <CardFooter>
              <Button variant="ghost">Inner ghost</Button>
            </CardFooter>
          </Card>
        </CardBody>
        <CardFooter>
          <Button variant="secondary">Outer secondary</Button>
        </CardFooter>
      </Card>
    </Stack>
  )
}
