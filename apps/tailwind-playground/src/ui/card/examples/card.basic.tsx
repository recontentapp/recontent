import { Card, Text } from '@/ui'

export function CardBasic() {
  return (
    <div className="w-96">
      <Card title="Usage" description="Current billing period">
        <Text variant="lead">
          <span className="text-title">12,480</span> API calls
        </Text>
      </Card>
    </div>
  )
}
