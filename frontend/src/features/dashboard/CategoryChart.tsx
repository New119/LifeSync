import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import type { CategoryExpense } from '../../types/summaries'
import { yen } from '../transactions/transactionState'
export default function CategoryChart({ items }: { items: CategoryExpense[] }) {
  return (
    <div
      className="category-chart"
      aria-hidden="true"
      data-testid="category-chart"
    >
      <ResponsiveContainer
        width="100%"
        height={Math.max(210, items.length * 54 + 50)}
        minWidth={0}
        initialDimension={{ width: 320, height: 260 }}
      >
        <BarChart
          data={items}
          layout="vertical"
          margin={{ top: 8, right: 12, left: 0, bottom: 8 }}
          accessibilityLayer={false}
        >
          <CartesianGrid stroke="#E2E8F0" horizontal={false} />
          <XAxis
            type="number"
            tickFormatter={(v) => yen(Number(v))}
            tick={{ fontSize: 11 }}
            tickCount={3}
          />
          <YAxis
            type="category"
            dataKey="name"
            width={90}
            tick={{ fontSize: 12 }}
          />
          <Tooltip
            formatter={(value) => yen(Number(value))}
            labelStyle={{ overflowWrap: 'anywhere' }}
          />
          <Bar
            dataKey="amount_yen"
            name="支出金額"
            fill="#2563EB"
            radius={[0, 4, 4, 0]}
            isAnimationActive={false}
            barSize={22}
          />
        </BarChart>
      </ResponsiveContainer>
    </div>
  )
}
