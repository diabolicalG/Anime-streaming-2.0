import { useEffect, useState } from 'react';
import { api } from '../services/api';
import { useAuthStore } from '../store/useAuthStore';
import { usePlayerStore } from '../store/usePlayerStore';
import { externalLink } from '../lib/externalLink';

type Preferences = { theme: string; autoPlayNext: boolean; skipIntro: boolean; subtitleLang: string; audioPreference: 'auto' | 'sub' | 'dub'; videoQuality: string };

export default function SettingsPage() {
  const user = useAuthStore((state) => state.user);
  const setUser = useAuthStore((state) => state.setUser);
  const [section, setSection] = useState('Playback');
  const [prefs, setPrefs] = useState<Preferences>({
    theme: 'dark', autoPlayNext: true, skipIntro: false, subtitleLang: 'en', audioPreference: 'auto', videoQuality: 'auto',
  });
const [username, setUsername] = useState(user?.username ?? '');
const [saved, setSaved] = useState(false);
const [anilistConnected, setAnilistConnected] = useState(false);
const [anilistUsername, setAnilistUsername] = useState('');

  useEffect(() => {
    api.get('/api/user/preferences').then(({ data }) => setPrefs((p) => ({ ...p, ...data.data }))).catch(() => undefined);
  }, []);

  const savePreferences = async () => {
    const response = await api.patch('/api/user/preferences', prefs);
    const row = response.data.data;
    setPrefs((p) => ({ ...p, ...row }));
    if (user && row) {
      setUser({ ...user, preferences: { ...(user.preferences ?? {}), ...row } });
    }
    if (row?.audioPreference === 'sub' || row?.audioPreference === 'dub') {
      usePlayerStore.getState().setAudioMode(row.audioPreference);
    }
    setSaved(true);
    window.setTimeout(() => setSaved(false), 1800);
  };

  const saveProfile = async () => {
    const response = await api.patch('/api/user/profile', { username });
    setUser(response.data.data);
    setSaved(true);
    window.setTimeout(() => setSaved(false), 1800);
  };

  const connectAniList = async () => {
    const { data } = await api.get('/api/anilist/auth/url');
    const authUrl = data.data.authUrl;
    window.open(authUrl, '_blank', 'noopener,noreferrer');
    setSaved(true);
    window.setTimeout(() => setSaved(false), 1800);
  };

  const disconnectAniList = async () => {
    await api.patch('/api/user/preferences', { anilistToken: null, anilistUserId: null });
    setAnilistConnected(false);
    setAnilistUsername('');
    setSaved(true);
    window.setTimeout(() => setSaved(false), 1800);
  };

  useEffect(() => {
    if (user?.preferences?.anilistUserId) {
      setAnilistConnected(true);
      setAnilistUsername(user.preferences.anilistUsername || 'AniList account');
    }
  }, [user]);

  const sections = ['Account & security', 'Playback', 'Subtitles & audio', 'Notifications', 'Privacy', 'Devices', 'Connected services'];

  return (
    <div className="kuro-container kuro-page">
      <div className="kuro-page-head">
        <div className="kuro-eyebrow">SETTINGS</div>
        <h1 className="kuro-page-title">Settings & Preferences</h1>
        <p className="kuro-page-copy">Account risk stays separate from viewing choices, with explicit controls and confirmation-safe actions.</p>
      </div>

      <section className="kuro-section kuro-panel">
        <div className="kuro-settings-list">
          {sections.map((name) => (
            <button type="button" key={name} className="kuro-setting-row" onClick={() => setSection(name)} style={{ width: '100%', textAlign: 'left', background: section === name ? 'rgba(155,108,255,.07)' : 'transparent', color: 'inherit' }}>
              <span>{name}</span><span className="kuro-history-meta">{section === name ? 'Open' : ''}</span><span>›</span>
            </button>
          ))}
        </div>
      </section>

      <section className="kuro-section kuro-panel">
        <div className="kuro-toolbar">
          <div><div className="kuro-eyebrow">{section.toUpperCase()}</div><h2>{section}</h2></div>
          {saved ? <span className="kuro-history-meta">Saved</span> : null}
        </div>
        <div style={{ padding: 20, display: 'grid', gap: 16, maxWidth: 620 }}>
          {section === 'Account & security' && (
            <label className="kuro-field"><span>Username</span><input value={username} onChange={(e) => setUsername(e.target.value)} /></label>
          )}
          {section === 'Playback' && (
            <>
              <label className="kuro-field"><span>Video quality</span><select value={prefs.videoQuality} onChange={(e) => setPrefs({ ...prefs, videoQuality: e.target.value })}><option value="auto">Auto</option><option value="1080p">1080p</option><option value="720p">720p</option><option value="480p">480p</option></select></label>
              <label className="kuro-field"><span><input type="checkbox" checked={prefs.autoPlayNext} onChange={(e) => setPrefs({ ...prefs, autoPlayNext: e.target.checked })} /> Auto-play next episode</span></label>
              <label className="kuro-field"><span><input type="checkbox" checked={prefs.skipIntro} onChange={(e) => setPrefs({ ...prefs, skipIntro: e.target.checked })} /> Skip intro when timing data exists</span></label>
            </>
          )}
          {section === 'Subtitles & audio' && (
            <>
              <label className="kuro-field"><span>Preferred subtitle language</span><select value={prefs.subtitleLang} onChange={(e) => setPrefs({ ...prefs, subtitleLang: e.target.value })}><option value="en">English</option><option value="ja">Japanese</option><option value="es">Spanish</option><option value="fr">French</option></select></label>
              <label className="kuro-field"><span>Audio preference</span><select value={prefs.audioPreference} onChange={(e) => setPrefs({ ...prefs, audioPreference: e.target.value as Preferences['audioPreference'] })}><option value="auto">Auto</option><option value="sub">Sub</option><option value="dub">Dub</option></select></label>
            </>
          )}
          {['Notifications', 'Privacy', 'Devices'].includes(section) && (
            <div className="kuro-panel" style={{ padding: 20 }}>
              <p className="kuro-page-copy" style={{ margin: 0 }}>
                This section is represented in the current Kuro design system. Existing backend support is intentionally left unchanged until the corresponding feature contract is defined.
              </p>
            </div>
          )}
          {section === 'Connected services' && (
            <>
              <div style={{ marginBottom: 16 }}>
                <div style={{ fontSize: 14, fontWeight: 600 }}>AniList</div>
                <p className="kuro-page-copy" style={{ fontSize: 12, opacity: 0.7, margin: '4px 0' }}>
                  Sync your watch progress to AniList automatically when you finish watching an episode.
                </p>
              </div>
              {anilistConnected ? (
                <div className="kuro-panel" style={{ padding: 16, background: 'rgba(34,197,94,0.1)', border: '1px solid rgba(34,197,94,0.3)', borderRadius: 8 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 12 }}>
                    <div style={{ width: 32, height: 32, borderRadius: '50%', background: '#22c55e', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>✓</div>
                    <div>
                      <div style={{ fontWeight: 600 }}>{anilistUsername}</div>
                      <div style={{ fontSize: 12, opacity: 0.7 }}>Connected to AniList</div>
                    </div>
                  </div>
                  <button type="button" className="kuro-button kuro-button-outline" onClick={disconnectAniList}>Disconnect</button>
                </div>
              ) : (
                <button type="button" className="kuro-button kuro-button-primary" onClick={connectAniList}>
                  Connect to AniList
                </button>
              )}
            </>
          )}
          {section !== 'Connected services' && (
            <div><button type="button" className="kuro-button kuro-button-primary" onClick={() => void (section === 'Account & security' ? saveProfile() : savePreferences())}>Save changes</button></div>
          )}
        </div>
      </section>
    </div>
  );
}
