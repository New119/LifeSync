import type { TransactionKind } from './transactions'
// OpenAPI CategoryResponse / CategoryList. Read only, owned by current_user.
export interface Category {
  id: string
  name: string
  kind: TransactionKind
  sort_order: number
}
export interface CategoryList {
  items: Category[]
}
