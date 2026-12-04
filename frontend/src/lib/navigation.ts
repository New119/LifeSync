import type { IconName } from '../components/ui/Icon'

export const destinations: {
  to: string
  label: string
  icon: IconName
  description: string
}[] = [
  {
    to: '/',
    label: 'ホーム',
    icon: 'home',
    description: '予定とお金を、ひとつの場所で。',
  },
  {
    to: '/calendar',
    label: 'カレンダー',
    icon: 'calendar',
    description: '日々の予定を見渡す場所。',
  },
  {
    to: '/work',
    label: 'シフト',
    icon: 'work',
    description: '勤務先・シフトと給与の見込み。',
  },
  {
    to: '/transactions',
    label: '家計簿',
    icon: 'transactions',
    description: '毎日の収入と支出を整理。',
  },
  {
    to: '/budget',
    label: '予算',
    icon: 'budget',
    description: 'ひと月のお金の見通しを。',
  },
]
