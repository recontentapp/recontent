import * as stylex from '@stylexjs/stylex'
import { ReactNode } from 'react'

import { vars } from '../generated/stylex/tokens.stylex'

const styles = stylex.create({
  list: {
    listStyle: 'none',
    margin: 0,
    padding: 0,
    display: 'flex',
    flexDirection: 'column',
    gap: vars.systemSpacingXs,
  },
  item: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: vars.systemSpacingSm,
    paddingBlock: vars.systemSpacingSm,
    paddingInline: vars.systemSpacingMd,
    borderRadius: vars.systemRadiusSm,
    backgroundColor: vars.systemColorsBackground,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: vars.systemColorsBorder,
    fontSize: vars.systemTypographyBodyFontSize,
    color: vars.systemColorsText,
  },
  empty: {
    padding: vars.systemSpacingMd,
    textAlign: 'center',
    color: vars.systemColorsTextMuted,
    fontSize: vars.systemTypographyCaptionFontSize,
  },
})

export type DataListProps<T extends { id: string }, K extends keyof T = keyof T> = {
  /** Array of records to display. */
  items: readonly T[]
  /** Property key used as the primary label when `renderItem` is omitted. */
  labelKey: K
  /** Optional custom row renderer receiving each typed record. */
  renderItem?: (item: T) => ReactNode
  /**
   * Message displayed when `items` is empty.
   * @default 'No items'
   */
  emptyLabel?: string
}

/**
 * Multi-parameter generic list component with constrained type parameters and optional render prop.
 *
 * @usage Pass a typed `items` array and `labelKey`, or customize rows with `renderItem`.
 * @example <caption>Token list</caption>
 * <DataList items={[{ id: '1', name: 'system.colors.accent' }]} labelKey="name" />
 * @category Data display
 */
export function DataList<T extends { id: string }, K extends keyof T = keyof T>({
  items,
  labelKey,
  renderItem,
  emptyLabel = 'No items',
}: DataListProps<T, K>) {
  if (items.length === 0) {
    return <p {...stylex.props(styles.empty)}>{emptyLabel}</p>
  }

  return (
    <ul {...stylex.props(styles.list)}>
      {items.map((item) => (
        <li key={item.id} {...stylex.props(styles.item)}>
          {renderItem ? renderItem(item) : String(item[labelKey])}
        </li>
      ))}
    </ul>
  )
}
