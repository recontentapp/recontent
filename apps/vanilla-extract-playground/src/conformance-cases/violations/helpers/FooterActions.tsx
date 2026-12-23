import { Button, Stack } from '../../../components'
import { DeepPrimaryButton } from './DeepAction'

// Parameter type annotation containing nested `(...) => ...` tests `indexLocalComponents` parameter parsing!
export function FooterActions({ onSave }: { onSave?: (id: string) => void }) {
  return (
    <Stack direction="row">
      <Button variant="destructive" onClick={() => onSave?.('confirm')}>
        Confirm Delete
      </Button>
      <DeepPrimaryButton />
    </Stack>
  )
}
