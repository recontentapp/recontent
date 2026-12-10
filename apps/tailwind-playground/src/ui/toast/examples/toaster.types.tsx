import { Button, toast } from '@/ui'

export function ToasterTypes() {
  return (
    <div className="flex gap-2">
      <Button
        variant="outline"
        onClick={() => toast.show('Event created', { description: 'Sunday, December 3 at 9:00' })}
      >
        Default
      </Button>
      <Button variant="outline" onClick={() => toast.success('Invoice sent')}>
        Success
      </Button>
      <Button
        variant="outline"
        onClick={() => toast.error('Could not save', { description: 'Check your connection.' })}
      >
        Error
      </Button>
    </div>
  )
}
