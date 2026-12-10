import { Breadcrumb } from '@/ui'

export function BreadcrumbBasic() {
  return (
    <Breadcrumb
      items={[
        { label: 'Home', href: '#' },
        { label: 'Projects', href: '#projects' },
        { label: 'Design system', href: '#design-system' },
        { label: 'Tokens' },
      ]}
    />
  )
}
