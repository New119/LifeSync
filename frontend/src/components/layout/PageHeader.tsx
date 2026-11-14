import type { ReactNode } from 'react'

// Later screens can supply a Today action or an Add menu once those actions exist.
export function PageHeader({
  title,
  description,
  controls,
  actions,
}: {
  title: string
  description: string
  controls?: ReactNode
  actions?: ReactNode
}) {
  return (
    <header className="page-header">
      <div className="page-heading">
        <div>
          <p className="eyebrow">暮らしを、すっきり。</p>
          <h1 tabIndex={-1}>{title}</h1>
          <p className="muted">{description}</p>
        </div>
        {actions}
      </div>
      {controls && <div className="page-controls">{controls}</div>}
    </header>
  )
}
