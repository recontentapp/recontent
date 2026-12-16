'use client'

import { lazy, Suspense, useSyncExternalStore } from 'react'

import { LogoMark } from './components/Icons.tsx'

import './playground-loading.css'

const LazyPlayground = lazy(() =>
  import('./Playground.tsx').then((mod) => ({ default: mod.Playground })),
)

function subscribeNoop() {
  return () => {}
}

function getClientSnapshot() {
  return true
}

function getServerSnapshot() {
  return false
}

function PlaygroundLoading() {
  return (
    <div className="pg-loading" role="status" aria-live="polite">
      <LogoMark className="pg-loading-logo" monochrome />
      <span>Loading playground…</span>
    </div>
  )
}

export function PlaygroundIsland() {
  const mounted = useSyncExternalStore(subscribeNoop, getClientSnapshot, getServerSnapshot)

  if (!mounted) {
    return <PlaygroundLoading />
  }

  return (
    <Suspense fallback={<PlaygroundLoading />}>
      <LazyPlayground />
    </Suspense>
  )
}
