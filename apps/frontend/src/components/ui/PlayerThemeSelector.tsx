import { usePlayerStore } from '../../store/usePlayerStore';

export type PlayerTheme = 'default' | 'midnight' | 'sakura' | 'neon' | 'retro' | 'forest';

const THEME_CONFIG: Record<PlayerTheme, { name: string; description: string; color: string; accent: string }> = {
  default: { name: 'Default', description: 'Clean indigo accent', color: '#6366f1', accent: '#6366f1' },
  midnight: { name: 'Midnight', description: 'Deep navy with silver accents', color: '#1e293b', accent: '#94a3b8' },
  sakura: { name: 'Sakura', description: 'Soft pink and cream', color: '#f472b6', accent: '#ec4899' },
  neon: { name: 'Neon', description: 'Vibrant cyberpunk aesthetic', color: '#22d3ee', accent: '#06b6d4' },
  retro: { name: 'Retro', description: 'Warm amber and brown tones', color: '#d97706', accent: '#b45309' },
  forest: { name: 'Forest', description: 'Deep greens and earth tones', color: '#16a34a', accent: '#15803d' },
};

export function PlayerThemeSelector() {
  const playerTheme = usePlayerStore((s) => s.playerTheme);
  const setPlayerTheme = usePlayerStore((s) => s.setPlayerTheme);

  return (
    <div className="flex flex-col gap-2">
      <span className="text-xs font-medium text-[var(--kuro-muted-2)] uppercase tracking-wider">Player Theme</span>
      <div className="flex flex-wrap gap-2">
        {Object.entries(THEME_CONFIG).map(([key, config]) => {
          const isActive = playerTheme === key;
          return (
            <button
              key={key}
              type="button"
              onClick={() => setPlayerTheme(key as PlayerTheme)}
              className={`flex items-center gap-2 px-3 py-2 rounded-lg border text-sm transition-colors ${
                isActive
                  ? 'border-[var(--kuro-accent)] bg-[var(--kuro-accent)] text-white shadow-[var(--kuro-focus)]'
                  : 'border-[var(--kuro-border)] text-[var(--kuro-text)] hover:border-[var(--kuro-accent-2)] hover:text-[var(--kuro-accent-2)]'
              }`}
            >
              <div
                className="w-4 h-4 rounded-full"
                style={{
                  background: config.accent,
                  boxShadow: `0 0 0 2px ${config.color}`,
                }}
              />
              <span className={isActive ? 'font-medium' : ''}>{config.name}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export default PlayerThemeSelector;
