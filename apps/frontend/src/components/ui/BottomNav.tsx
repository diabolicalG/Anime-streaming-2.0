import { NavLink } from 'react-router-dom';
import { Home, TrendingUp, Calendar, Bookmark, Search } from 'lucide-react';

interface BottomNavItem {
  to: string;
  label: string;
  icon: React.ElementType;
}

const BOTTOM_NAV_ITEMS: BottomNavItem[] = [
  { to: '/', label: 'Home', icon: Home },
  { to: '/trending', label: 'Trending', icon: TrendingUp },
  { to: '/seasonal', label: 'Schedule', icon: Calendar },
  { to: '/watchlist', label: 'Library', icon: Bookmark },
  { to: '/search', label: 'Search', icon: Search },
];

export function BottomNav() {
  return (
    <nav className="kuro-bottom-nav" aria-label="Bottom navigation">
      {BOTTOM_NAV_ITEMS.map((item) => {
        const Icon = item.icon;
        return (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.to === '/'}
            className={({ isActive }) =>
              `kuro-bottom-nav-link${isActive ? ' is-active' : ''}`
            }
          >
            <Icon size={20} strokeWidth={1.6} />
            <span>{item.label}</span>
          </NavLink>
        );
      })}
    </nav>
  );
}
