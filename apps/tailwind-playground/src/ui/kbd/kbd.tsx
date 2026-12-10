export type KbdProps = {
  /** Keys pressed together, in order: `['⌘', 'K']`. */
  keys: string[]
}

/**
 * Keyboard shortcut hint.
 *
 * @usage Use the platform's symbols (`⌘`, `⌥`, `⇧`) and title-case letters. Pair it with the
 * action it triggers, for instance as the `shortcut` of a {@link DropdownMenu} item.
 *
 * @example <caption>Shortcut</caption>
 * <Kbd keys={['⌘', 'K']} />
 * @example <caption>In a sentence</caption> ./examples/kbd.sentence.tsx
 *
 * @stories ./kbd.stories.tsx
 *
 * @category Data display
 */
export function Kbd({ keys }: KbdProps) {
  return (
    <span className="inline-flex items-center gap-1">
      {keys.map((key) => (
        <kbd
          key={key}
          className="inline-flex h-5 min-w-5 items-center justify-center rounded-sm border bg-muted px-1 font-sans text-caption font-medium text-muted-foreground"
        >
          {key}
        </kbd>
      ))}
    </span>
  )
}
