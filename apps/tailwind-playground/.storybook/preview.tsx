import { Preview } from '@storybook/react-vite'

import { Toaster } from '@/ui'

import '../src/index.css'

const preview: Preview = {
  globalTypes: {
    mode: {
      description: 'Color scheme',
      toolbar: { title: 'Mode', items: ['light', 'dark'], dynamicTitle: true },
    },
    brand: {
      description: 'Brand hue',
      toolbar: { title: 'Brand', items: ['indigo', 'teal', 'rose'], dynamicTitle: true },
    },
  },
  initialGlobals: { mode: 'light', brand: 'indigo' },
  parameters: { layout: 'centered' },
  decorators: [
    (Story, context) => {
      // Theme classes go on <html> so portalled overlays (dialogs, menus, toasts) inherit them.
      const { classList } = document.documentElement
      classList.toggle('mode-dark', context.globals.mode === 'dark')
      classList.toggle('brand-teal', context.globals.brand === 'teal')
      classList.toggle('brand-rose', context.globals.brand === 'rose')

      return (
        <>
          <Story />
          <Toaster />
        </>
      )
    },
  ],
}

export default preview
