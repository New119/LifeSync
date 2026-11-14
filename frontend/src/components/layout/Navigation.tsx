import { NavLink } from 'react-router'
import { Icon } from '../ui/Icon'
import { destinations } from '../../lib/navigation'

export function Navigation({
  mobile = false,
  onNavigate,
}: {
  mobile?: boolean
  onNavigate?: () => void
}) {
  return (
    <nav
      aria-label={mobile ? 'モバイルナビゲーション' : 'メインナビゲーション'}
      className={mobile ? 'bottom-nav' : 'side-nav'}
    >
      {destinations.map(({ to, label, icon }) => (
        <NavLink
          key={to}
          to={to}
          end
          onClick={onNavigate}
          className={({ isActive }) =>
            `nav-link ${isActive ? 'is-active' : ''}`
          }
        >
          <Icon name={icon} />
          <span>{label}</span>
        </NavLink>
      ))}
    </nav>
  )
}
