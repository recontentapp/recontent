import { useEffect, useState } from 'react'

import { Progress } from '@/ui'

export function ProgressUpload() {
  const [value, setValue] = useState(10)

  useEffect(() => {
    const timer = setInterval(() => setValue((current) => (current >= 100 ? 0 : current + 10)), 600)

    return () => clearInterval(timer)
  }, [])

  return (
    <div className="grid w-80 gap-6">
      <Progress value={value} label="Uploading report.pdf" showValue />
      <Progress value={null} label="Preparing export" />
    </div>
  )
}
