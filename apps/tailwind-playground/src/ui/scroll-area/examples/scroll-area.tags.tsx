import { ScrollArea, Separator } from '@/ui'

const releases = Array.from({ length: 40 }, (_, index) => `v1.${40 - index}.0`)

export function ScrollAreaTags() {
  return (
    <div className="w-48 rounded-lg border">
      <ScrollArea maxHeight="18rem">
        <div className="p-4">
          <p className="mb-4 text-label">Releases</p>
          {releases.map((release) => (
            <div key={release}>
              <p className="py-2 text-code">{release}</p>
              <Separator />
            </div>
          ))}
        </div>
      </ScrollArea>
    </div>
  )
}
