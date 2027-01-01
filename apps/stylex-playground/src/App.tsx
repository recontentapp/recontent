import {
  Badge,
  Banner,
  Box,
  Button,
  Card,
  DataList,
  Disclosure,
  FormatTokenName,
  Modal,
  Stack,
  Toolbar,
} from '@stylex-playground/ui'
import * as stylex from '@stylexjs/stylex'
import { useState } from 'react'

import { ModalActions } from './demos/ModalActions'
import { refColorNeutral, refColorPrimary } from './generated/stylex/scales'
import { getTheme } from './generated/stylex/themes'
import { vars } from './generated/stylex/tokens.stylex'

const styles = stylex.create({
  page: {
    minHeight: '100vh',
    display: 'flex',
    justifyContent: 'center',
    alignItems: 'flex-start',
    padding: vars.systemSpacingXl,
    backgroundColor: vars.systemColorsBackground,
    color: vars.systemColorsText,
    fontFamily: vars.systemFontFamily,
    transitionProperty: 'background-color, color',
    transitionDuration: '150ms',
  },
  container: {
    width: '100%',
    maxWidth: '48rem',
    display: 'flex',
    flexDirection: 'column',
    gap: vars.systemSpacingLg,
  },
  eyebrow: {
    fontSize: vars.systemTypographyCaptionFontSize,
    fontWeight: vars.systemTypographyCaptionFontWeight,
    letterSpacing: vars.systemTypographyCaptionLetterSpacing,
    textTransform: 'uppercase',
    color: vars.systemColorsAccent,
  },
  title: {
    fontSize: vars.systemTypographyHeadingFontSize,
    fontWeight: vars.systemTypographyHeadingFontWeight,
    margin: 0,
  },
  copy: {
    fontSize: vars.systemTypographyBodyFontSize,
    lineHeight: vars.systemTypographyBodyLineHeight,
    color: vars.systemColorsTextMuted,
    margin: 0,
  },
  swatchRow: {
    display: 'flex',
    gap: vars.systemSpacingSm,
  },
  swatch: {
    width: vars.systemSpacingXl,
    height: vars.systemSpacingXl,
    borderRadius: vars.systemRadiusSm,
    borderWidth: vars.systemBorderWidth,
    borderStyle: 'solid',
    borderColor: vars.systemColorsBorder,
  },
  code: {
    fontFamily: vars.systemFontFamilyMono,
    fontSize: vars.systemTypographyCodeFontSize,
  },
})

const primaryShades = [100, 300, 500, 700, 900] as const
const neutralShades = [100, 300, 500, 700, 900] as const

const tokenSummaryItems = [
  { id: 'accent', path: 'system.colors.accent', layer: 'system' },
  { id: 'surface', path: 'system.colors.surface', layer: 'system' },
  { id: 'card-padding', path: 'components.card.padding', layer: 'components' },
]

export function App() {
  const [mode, setMode] = useState<'light' | 'dark'>('light')
  const [brand, setBrand] = useState<'sky' | 'violet'>('sky')
  const [density, setDensity] = useState<'comfortable' | 'compact'>('comfortable')
  const [modalOpen, setModalOpen] = useState(false)
  const [showBanner, setShowBanner] = useState(true)

  const theme = getTheme({ mode, brand, density })

  return (
    <main {...stylex.props(theme, styles.page)}>
      <div {...stylex.props(styles.container)}>
        <Stack gap="sm">
          <span {...stylex.props(styles.eyebrow)}>StyleX + Recontent</span>
          <h1 {...stylex.props(styles.title)}>Recontent StyleX Playground</h1>
          <p {...stylex.props(styles.copy)}>
            Multi-axis StyleX themes, introspected components, and typed composition patterns.
          </p>
        </Stack>

        <Toolbar label="Theme axes">
          <Toolbar.Group label="Mode">
            <Toolbar.Button
              value="mode-light"
              active={mode === 'light'}
              onClick={() => setMode('light')}
            >
              Light
            </Toolbar.Button>
            <Toolbar.Button
              value="mode-dark"
              active={mode === 'dark'}
              onClick={() => setMode('dark')}
            >
              Dark
            </Toolbar.Button>
          </Toolbar.Group>
          <Toolbar.Separator />
          <Toolbar.Group label="Brand">
            <Toolbar.Button
              value="brand-sky"
              active={brand === 'sky'}
              onClick={() => setBrand('sky')}
            >
              Sky
            </Toolbar.Button>
            <Toolbar.Button
              value="brand-violet"
              active={brand === 'violet'}
              onClick={() => setBrand('violet')}
            >
              Violet
            </Toolbar.Button>
          </Toolbar.Group>
          <Toolbar.Separator />
          <Toolbar.Group label="Density">
            <Toolbar.Button
              value="density-comfortable"
              active={density === 'comfortable'}
              onClick={() => setDensity('comfortable')}
            >
              Comfortable
            </Toolbar.Button>
            <Toolbar.Button
              value="density-compact"
              active={density === 'compact'}
              onClick={() => setDensity('compact')}
            >
              Compact
            </Toolbar.Button>
          </Toolbar.Group>
        </Toolbar>

        {showBanner && (
          <Banner
            tone="info"
            title="Multi-axis StyleX themes active"
            dismissible
            onDismiss={() => setShowBanner(false)}
          >
            Active selection: {mode} / {brand} / {density}
          </Banner>
        )}

        <Card>
          <Card.Header title="Token palettes">
            <Badge tone="accent">StyleX vars</Badge>
          </Card.Header>
          <Card.Body>
            <Box as="section">
              <Stack gap="sm">
                <div {...stylex.props(styles.swatchRow)}>
                  {primaryShades.map((shade) => (
                    <span
                      key={shade}
                      {...stylex.props(styles.swatch)}
                      style={{ backgroundColor: refColorPrimary[shade] }}
                    />
                  ))}
                </div>
                <div {...stylex.props(styles.swatchRow)}>
                  {neutralShades.map((shade) => (
                    <span
                      key={shade}
                      {...stylex.props(styles.swatch)}
                      style={{ backgroundColor: refColorNeutral[shade] }}
                    />
                  ))}
                </div>
              </Stack>
            </Box>
          </Card.Body>
          <Card.Footer>
            <Button variant="secondary" onClick={() => setShowBanner(true)}>
              Show banner
            </Button>
            <Button variant="primary" onClick={() => setModalOpen(true)}>
              Open confirm modal
            </Button>
          </Card.Footer>
        </Card>

        <Card>
          <Card.Header title="Introspected components">
            <Badge tone="success">Generics & render props</Badge>
          </Card.Header>
          <Card.Body>
            <DataList
              items={tokenSummaryItems}
              labelKey="path"
              renderItem={(item) => (
                <>
                  <code {...stylex.props(styles.code)}>{FormatTokenName(item.path)}</code>
                  <Badge tone="neutral">{item.layer}</Badge>
                </>
              )}
            />
            <Disclosure summary="composition details">
              {({ open }) => (
                <span>
                  Modal, Card, and Toolbar structures are verified by Recontent patterns (panel{' '}
                  {open ? 'expanded' : 'collapsed'}).
                </span>
              )}
            </Disclosure>
          </Card.Body>
        </Card>

        <Modal.Root open={modalOpen} onClose={() => setModalOpen(false)}>
          <Modal.Header title="Reset playground theme">
            <Modal.Header.Badge tone="danger">Irreversible</Modal.Header.Badge>
          </Modal.Header>
          <Modal.Body>
            This resets mode, brand, and density selections back to their defaults.
          </Modal.Body>
          <ModalActions
            onCancel={() => setModalOpen(false)}
            onConfirm={() => {
              setMode('light')
              setBrand('sky')
              setDensity('comfortable')
              setModalOpen(false)
            }}
          />
        </Modal.Root>
      </div>
    </main>
  )
}
