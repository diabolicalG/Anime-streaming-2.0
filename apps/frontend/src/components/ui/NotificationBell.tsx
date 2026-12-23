import { useCallback, useEffect, useState } from 'react';
import { Bell, BellOff, X, ChevronRight } from 'lucide-react';
import { api } from '../../services/api';
import { useAuthStore } from '../../store/useAuthStore';

interface Notification {
  id: string;
  type: string;
  title: string;
  body: string;
  link?: string;
  read: boolean;
  createdAt: string;
}

export function NotificationBell() {
  const { user } = useAuthStore((s) => ({ user: s.user }));
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);

  const fetchNotifications = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      const { data } = await api.get('/api/user/notifications');
      const notifs = data.data ?? [];
      setNotifications(notifs);
      setUnreadCount(notifs.filter((n: Notification) => !n.read).length);
    } catch {
      setNotifications([]);
      setUnreadCount(0);
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    fetchNotifications();
    const interval = setInterval(fetchNotifications, 60000);
    return () => clearInterval(interval);
  }, [user, fetchNotifications]);

  const markRead = async (id: string) => {
    try {
      await api.post(`/api/user/notifications/${id}/read`);
      setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)));
      setUnreadCount((c) => Math.max(0, c - 1));
    } catch {
      // Ignore errors
    }
  };

  const markAllRead = async () => {
    await Promise.all(notifications.filter((n) => !n.read).map((n) => markRead(n.id)));
  };

  return (
    <div className="relative">
      <button
        type="button"
        className="kuro-icon-button relative"
        onClick={() => setOpen(!open)}
        aria-label={`Notifications${unreadCount > 0 ? `: ${unreadCount} unread` : ''}`}
        aria-expanded={open}
        aria-haspopup="menu"
      >
        {unreadCount > 0 ? <BellOff size={18} className="text-[var(--kuro-accent-2)]" /> : <Bell size={18} />}
        {unreadCount > 0 && (
          <span className="absolute top-1 right-1 w-3 h-3 bg-[var(--kuro-accent)] rounded-full border-2 border-[var(--kuro-surface)]"></span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 mt-2 w-80 bg-[var(--kuro-surface)] border border-[var(--kuro-border)] rounded-lg shadow-[var(--kuro-shadow-3)] z-[50]">
          <div className="px-4 py-3 border-b-[var(--kuro-border)]">
            <h3 className="text-sm font-semibold text-[var(--kuro-text)]">Notifications</h3>
            <button
              type="button"
              className="text-xs text-[var(--kuro-accent)] hover:text-[var(--kuro-accent-2)]"
              onClick={markAllRead}
              disabled={unreadCount === 0}
            >
              Mark all as read
            </button>
          </div>
          <div className="max-h-[400px] overflow-y-auto">
            {loading ? (
              <div className="p-4 text-center text-[var(--kuro-muted)]">Loading...</div>
            ) : notifications.length === 0 ? (
              <div className="p-8 text-center text-[var(--kuro-muted)]">
                <Bell size={32} className="mx-auto mb-2 opacity-50" />
                <p>No notifications</p>
              </div>
            ) : (
              notifications.map((n) => (
                <div
                  key={n.id}
                  className="p-4 border-b-[var(--kuro-border)] hover:bg-[var(--kuro-surface-2)] cursor-pointer"
                  onClick={() => {
                    if (!n.read) markRead(n.id);
                    if (n.link) window.location.href = n.link;
                  }}
                >
                  <div className="flex items-start gap-3">
                    <div className="flex-shrink-0 mt-0.5">
                      {n.type === 'new_episode' ? (
                        <ChevronRight size={16} className="text-[var(--kuro-accent)]" />
                      ) : (
                        <X size={16} className="text-[var(--kuro-muted)]" />
                      )}
                    </div>
                    <div>
                      <div className="text-sm font-medium text-[var(--kuro-text)]">{n.title}</div>
                      <div className="text-xs text-[var(--kuro-muted-2)]">{n.body}</div>
                      <div className="text-xs text-[var(--kuro-muted-2)] mt-1">
                        {new Date(n.createdAt).toLocaleDateString()}
                      </div>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default NotificationBell;
