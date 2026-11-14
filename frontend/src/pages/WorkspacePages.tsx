import { Link } from 'react-router'
import { PageHeader } from '../components/layout/PageHeader'

export function NotFoundPage() {
  return (
    <>
      <PageHeader
        title="ページが見つかりません"
        description="URLを確認するか、ホームから移動してください。"
      />
      <section className="not-found">
        <span>404</span>
        <h2>お探しのページはありません</h2>
        <Link className="button button-primary" to="/">
          ホームに戻る
        </Link>
      </section>
    </>
  )
}
