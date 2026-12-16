'use client'

import { ReactNode, useSyncExternalStore } from 'react'
import { Link } from 'vocs'

import { ArrowUpRightIcon, MoonIcon, SunIcon } from './Icons.tsx'

type Theme = 'dark' | 'light'

const VOCS_THEME_STORAGE_KEY = 'vocs-theme'

const DISABLE_TRANSITIONS_CSS =
  '*,*::before,*::after{-webkit-transition:none!important;-moz-transition:none!important;-o-transition:none!important;-ms-transition:none!important;transition:none!important}'

function readResolvedTheme(): Theme {
  const attr = document.documentElement.getAttribute('data-vocs-theme')

  if (attr === 'light' || attr === 'dark') {
    return attr
  }

  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

function getServerTheme(): Theme {
  return 'dark'
}

function subscribeToVocsTheme(onStoreChange: () => void) {
  const observer = new MutationObserver(onStoreChange)

  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-vocs-theme'],
  })

  return () => {
    observer.disconnect()
  }
}

function applyVocsTheme(next: Theme) {
  localStorage.setItem(VOCS_THEME_STORAGE_KEY, next)

  const html = document.documentElement
  const style = document.createElement('style')
  style.appendChild(document.createTextNode(DISABLE_TRANSITIONS_CSS))
  document.head.appendChild(style)

  html.setAttribute('data-vocs-theme', next)
  html.style.colorScheme = next

  void window.getComputedStyle(document.body)
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      document.head.removeChild(style)
    })
  })
}

/** Holds the landing shell and syncs its theme toggle with Vocs' `vocs-theme` state. */
export function LandingRoot({ children }: { children: ReactNode }) {
  const theme = useSyncExternalStore(subscribeToVocsTheme, readResolvedTheme, getServerTheme)

  function toggleTheme() {
    applyVocsTheme(theme === 'dark' ? 'light' : 'dark')
  }

  return (
    <div className="lp-root">
      <header className="lp-header">
        <div className="lp-chassis lp-header-inner">
          <Link to="/" className="lp-logo">
            <img
              src="/logo-dark.svg"
              alt="Recontent"
              width={168}
              height={23}
              className="lp-logo-dark"
            />
            <img
              src="/logo-light.svg"
              alt="Recontent"
              width={168}
              height={23}
              className="lp-logo-light"
            />
          </Link>
          <div className="lp-header-right">
            <nav aria-label="Main">
              <ul className="lp-nav">
                <li>
                  <Link to="/introduction/getting-started">DOCS</Link>
                </li>
                <li>
                  <Link to="/playground">PLAYGROUND</Link>
                </li>
                <li>
                  <a
                    target="_blank"
                    rel="noopener noreferrer"
                    href="https://github.com/recontentapp/recontent/releases"
                  >
                    <span>CHANGELOG</span>
                    <ArrowUpRightIcon />
                  </a>
                </li>
                <li>
                  <a
                    target="_blank"
                    rel="noopener noreferrer"
                    href="https://github.com/recontentapp/recontent"
                  >
                    <span>GITHUB</span>
                    <ArrowUpRightIcon />
                  </a>
                </li>
              </ul>
            </nav>
            <button
              type="button"
              className="lp-hw-toggle"
              aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
              onClick={toggleTheme}
            >
              {theme === 'dark' ? <SunIcon /> : <MoonIcon />}
            </button>
          </div>
        </div>
      </header>

      <main>{children}</main>
    </div>
  )
}
