'use client'

import type { EmittedFileEntry } from '../engine/types.ts'
import { CodeViewer } from './CodeViewer.tsx'

type OutputsPanelProps = {
  file: EmittedFileEntry | null
  htmlViewMode: 'preview' | 'source'
}

export function OutputsPanel({ file, htmlViewMode }: OutputsPanelProps) {
  if (!file) {
    return (
      <div className="pg-viewer">
        <div className="pg-viewer-empty">
          No files emitted. Add plugins like css(), tailwind(), typescript(), designMd(), or docs().
        </div>
      </div>
    )
  }

  const isHtml = file.path.endsWith('.html')

  if (isHtml && htmlViewMode === 'preview') {
    return (
      <div className="pg-viewer pg-viewer--iframe">
        <iframe
          title={file.path}
          className="pg-iframe"
          sandbox="allow-scripts"
          srcDoc={file.content}
        />
      </div>
    )
  }

  return (
    <div className="pg-viewer">
      <CodeViewer text={file.content} filePath={file.path} />
    </div>
  )
}
