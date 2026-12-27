import { useQuery } from '@tanstack/react-query';
import { api, fetchAggregatorStatus } from '../services/api';

interface BackendHealth {
  status: string;
  timestamp: string;
}

interface SyncStatus {
  pending: number;
  running: number;
  success: number;
  failure: number;
  partial: number;
}

interface AggregatorStatus {
  enabled: boolean;
  reachable: boolean;
  status: number | null;
  latencyMs: number | null;
  service: string | null;
  error: string | null;
}

export default function StatusPage() {
  const { data: backend } = useQuery<BackendHealth>({
    queryKey: ['status', 'backend'],
    queryFn: async () => {
      const res = await api.get<{ success: boolean; data: BackendHealth }>('/api/health');
      return res.data.data;
    },
    staleTime: 30 * 1000,
    retry: 1,
  });

  const { data: sync } = useQuery<SyncStatus>({
    queryKey: ['status', 'sync'],
    queryFn: async () => {
      const res = await api.get<{ success: boolean; data: SyncStatus }>('/api/sync/status');
      return res.data.data;
    },
    staleTime: 30 * 1000,
    retry: 1,
  });

  const { data: aggregator, isError: aggError } = useQuery<AggregatorStatus>({
    queryKey: ['status', 'aggregator'],
    queryFn: async () => fetchAggregatorStatus(),
    staleTime: 30 * 1000,
    retry: 1,
  });

  const aggregatorStatus = aggError ? null : aggregator ?? null;

  const statusColor = (status: string) => {
    switch (status?.toLowerCase()) {
      case 'ok':
      case 'healthy':
        return 'var(--kuro-success)';
      case 'degraded':
      case 'warning':
        return 'var(--kuro-warning)';
      case 'error':
      case 'down':
      case 'unhealthy':
        return '#f44356';
      default:
        return 'var(--kuro-muted)';
    }
  };

  return (
    <div className="kuro-container kuro-page">
      <div className="kuro-page-head">
        <div className="kuro-eyebrow">SYSTEM STATUS</div>
        <h1 className="kuro-page-title">System Status</h1>
        <p className="kuro-page-copy">
          Current health of backend services, sync scheduler, and API aggregator.
        </p>
      </div>

      {/* Status cards grid */}
      <div
        className="kuro-page-container"
        style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 16, marginBottom: 28 }}
      >
        {/* Backend status */}
        <div className="kuro-panel" style={{ padding: 20 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12 }}>
            <div
              style={{
                width: 10,
                height: 10,
                borderRadius: '50%',
                background: statusColor(backend?.status ?? 'unknown'),
              }}
            />
            <div>
              <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: 0.05, textTransform: 'uppercase', color: 'var(--kuro-muted-2)' }}>
                Backend API
              </div>
              <div style={{ fontSize: 20, fontWeight: 700 }}>{backend?.status?.toUpperCase() ?? '—'}</div>
            </div>
          </div>
          {backend?.timestamp && (
            <div style={{ fontSize: 11, color: 'var(--kuro-muted-2)' }}>
              Last checked: {new Date(backend.timestamp).toLocaleTimeString()}
            </div>
          )}
        </div>

        {/* Sync status */}
        <div className="kuro-panel" style={{ padding: 20 }}>
          <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: 0.05, textTransform: 'uppercase', color: 'var(--kuro-muted-2)', marginBottom: 12 }}>
            Sync Scheduler
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <div style={{ padding: 12, background: 'rgba(255,255,255,0.03)', borderRadius: 8, textAlign: 'center' }}>
              <div style={{ fontSize: 11, color: 'var(--kuro-muted-2)', marginBottom: 4 }}>Pending</div>
              <div style={{ fontSize: 20, fontWeight: 700 }}>{sync?.pending ?? '—'}</div>
            </div>
            <div style={{ padding: 12, background: 'rgba(255,255,255,0.03)', borderRadius: 8, textAlign: 'center' }}>
              <div style={{ fontSize: 11, color: 'var(--kuro-muted-2)', marginBottom: 4 }}>Running</div>
              <div style={{ fontSize: 20, fontWeight: 700 }}>{sync?.running ?? '—'}</div>
            </div>
            <div style={{ padding: 12, background: 'rgba(99,102,241,0.1)', borderRadius: 8, textAlign: 'center' }}>
              <div style={{ fontSize: 11, color: 'var(--kuro-accent)', marginBottom: 4 }}>Success</div>
              <div style={{ fontSize: 20, fontWeight: 700, color: 'var(--kuro-accent)' }}>{sync?.success ?? '—'}</div>
            </div>
            <div style={{ padding: 12, background: 'rgba(244,67,86,0.1)', borderRadius: 8, textAlign: 'center' }}>
              <div style={{ fontSize: 11, color: '#f44356', marginBottom: 4 }}>Failed</div>
              <div style={{ fontSize: 20, fontWeight: 700, color: '#f44356' }}>{sync?.failure ?? '—'}</div>
            </div>
          </div>
        </div>

        {/* Aggregator status */}
        <div className="kuro-panel" style={{ padding: 20 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12 }}>
            <div
              style={{
                width: 10,
                height: 10,
                borderRadius: '50%',
                background: aggregatorStatus?.reachable ? 'var(--kuro-success)' : aggregatorStatus === null ? 'var(--kuro-muted)' : '#f44356',
              }}
            />
            <div>
              <div style={{ fontSize: 11, fontWeight: 600, letterSpacing: 0.05, textTransform: 'uppercase', color: 'var(--kuro-muted-2)' }}>
                API Aggregator
              </div>
              <div style={{ fontSize: 20, fontWeight: 700 }}>
                {aggregatorStatus?.reachable ? 'ONLINE' : aggregatorStatus === null ? 'N/A' : 'OFFLINE'}
              </div>
            </div>
          </div>
          {aggregatorStatus && (
            <div style={{ fontSize: 11, color: 'var(--kuro-muted-2)', marginBottom: 10 }}>
              {aggregatorStatus.enabled ? 'Enabled' : 'Disabled'} · {aggregatorStatus.latencyMs ?? '—'}ms · {aggregatorStatus.service ?? '—'}
            </div>
          )}
          {aggregatorStatus && aggregatorStatus.error && (
            <div style={{ fontSize: 11, color: '#f44356', marginBottom: 10 }}>
              {aggregatorStatus.error}
            </div>
          )}
        </div>
      </div>

      {/* Details section */}
      <section className="kuro-section">
        <div className="kuro-section-head">
          <div className="kuro-eyebrow">SERVICE COMPONENTS</div>
          <h2 className="kuro-section-title">Component Status</h2>
        </div>
        <div className="kuro-page-container" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div
            className="kuro-panel"
            style={{ padding: 16, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16 }}
          >
            <span style={{ fontSize: 13 }}>Backend API</span>
            <span
              style={{
                fontSize: 11,
                fontWeight: 600,
                padding: '2px 8px',
                borderRadius: 4,
                background: backend?.status?.toLowerCase() === 'ok' ? 'rgba(99,102,241,0.1)' : 'rgba(244,67,86,0.1)',
                color: backend?.status?.toLowerCase() === 'ok' ? 'var(--kuro-success)' : '#f44356',
              }}
            >
              {backend?.status?.toUpperCase() ?? 'Unknown'}
            </span>
          </div>
          <div
            className="kuro-panel"
            style={{ padding: 16, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16 }}
          >
            <span style={{ fontSize: 13 }}>API Aggregator</span>
            <span
              style={{
                fontSize: 11,
                fontWeight: 600,
                padding: '2px 8px',
                borderRadius: 4,
                background: aggregatorStatus?.reachable ? 'rgba(99,102,241,0.1)' : 'rgba(244,67,86,0.1)',
                color: aggregatorStatus?.reachable ? 'var(--kuro-success)' : '#f44356',
              }}
            >
              {aggregatorStatus?.reachable ? 'Online' : 'Offline'}
            </span>
          </div>
          <div
            className="kuro-panel"
            style={{ padding: 16, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16 }}
          >
            <span style={{ fontSize: 13 }}>Sync Scheduler</span>
            <span
              style={{
                fontSize: 11,
                fontWeight: 600,
                padding: '2px 8px',
                borderRadius: 4,
                background: 'rgba(99,102,241,0.1)',
                color: 'var(--kuro-accent)',
              }}
            >
              Active
            </span>
          </div>
        </div>
      </section>
    </div>
  );
}
