import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Container,
  Copy,
  Cpu,
  Database,
  Eye,
  FileText,
  Globe,
  HardDrive,
  Info,
  Lock,
  MemoryStick,
  Network,
  Play,
  Power,
  RefreshCw,
  RotateCw,
  Search,
  Server,
  ShieldAlert,
  ShieldCheck,
  Square,
  Terminal,
  WifiOff,
  X,
  XCircle,
} from 'lucide-react';
import { cn } from '../lib/utils';
import { useAuthSession, verifyServerSuperAdminSession } from '../lib/authSession';
import {
  AllowlistedLifecycleAction,
  AllowlistedServiceKey,
  DockerContainerDetails,
  DockerContainerInfo,
  EXISTING_VPS_SERVICES,
  VPS_BACKEND_ENDPOINTS,
  VpsAgentStatusResponse,
  VpsAuditLogEntry,
  VpsBackendConnectionState,
  VpsMetricSample,
  VpsResourceMetrics,
  VpsServiceStatus,
  executeVpsContainerAction,
  executeVpsServiceAction,
  getVpsAuditLogs,
  getVpsContainerDetails,
  getVpsContainerLogs,
  getVpsContainers,
  getVpsMetrics,
  getVpsServices,
  getVpsStatus,
} from '../lib/vpsAgentApi';

interface AdminVpsManagerProps {
  isSuperAdmin?: boolean;
  adminEmail?: string;
}

interface PendingActionConfirmation {
  kind: 'container' | 'service';
  targetId: string;
  targetName: string;
  action: AllowlistedLifecycleAction;
  description: string;
}

function formatBytes(bytes?: number | null): string {
  if (bytes === undefined || bytes === null || Number.isNaN(bytes) || bytes < 0) return '--';
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / Math.pow(1024, idx);
  return `${value >= 100 ? value.toFixed(0) : value.toFixed(value >= 10 ? 1 : 2)} ${units[idx]}`;
}

function formatRate(bytesPerSec?: number | null): string {
  if (bytesPerSec === undefined || bytesPerSec === null || Number.isNaN(bytesPerSec)) return '--';
  return `${formatBytes(bytesPerSec)}/s`;
}

function formatUptime(seconds?: number | null): string {
  if (seconds === undefined || seconds === null || Number.isNaN(seconds) || seconds < 0) {
    return '--';
  }
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h ${mins}m`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m`;
}

function formatTimestamp(iso?: string): string {
  if (!iso) return '--';
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return iso;
  return new Date(parsed).toLocaleString();
}

function ResourceSparkline({
  samples,
  accessor,
  strokeColor,
  fillColor,
}: {
  samples: VpsMetricSample[];
  accessor: (s: VpsMetricSample) => number;
  strokeColor: string;
  fillColor: string;
}) {
  if (!samples || samples.length < 2) {
    return (
      <div className="h-20 rounded-xl border border-white/5 bg-black/30 flex items-center justify-center text-[11px] text-gray-500 font-semibold">
        Waiting for live telemetry samples
      </div>
    );
  }

  const width = 320;
  const height = 72;
  const pad = 6;
  const values = samples.map((s) => Math.max(0, Math.min(100, accessor(s))));
  const stepX = (width - pad * 2) / Math.max(values.length - 1, 1);

  const points = values.map((val, i) => {
    const x = pad + i * stepX;
    const y = height - pad - (val / 100) * (height - pad * 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });

  const areaPoints = [
    `${pad},${height - pad}`,
    ...points,
    `${(pad + (values.length - 1) * stepX).toFixed(1)},${height - pad}`,
  ].join(' ');

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="w-full h-20 rounded-xl border border-white/5 bg-black/30 overflow-visible"
      preserveAspectRatio="none"
    >
      <polygon points={areaPoints} fill={fillColor} />
      <polyline
        fill="none"
        stroke={strokeColor}
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={points.join(' ')}
      />
    </svg>
  );
}

export function AdminVpsManager(_props: AdminVpsManagerProps) {
  const authSession = useAuthSession();

  const authContext = useMemo(() => {
    if (
      !authSession.firebaseReady ||
      !authSession.user ||
      !authSession.serverAdmin.isSuperAdmin ||
      !authSession.uid
    ) {
      return null;
    }
    return {
      uid: authSession.serverAdmin.uid || authSession.uid,
      email: authSession.serverAdmin.email || authSession.email || 'verified-super-admin',
      role: 'super_admin' as const,
    };
  }, [
    authSession.firebaseReady,
    authSession.user,
    authSession.uid,
    authSession.email,
    authSession.serverAdmin.isSuperAdmin,
    authSession.serverAdmin.uid,
    authSession.serverAdmin.email,
  ]);

  const hasSuperAdminAccess = Boolean(authContext && authContext.role === 'super_admin');

  const [connectionState, setConnectionState] = useState<VpsBackendConnectionState>('unconfigured');
  const [agentStatus, setAgentStatus] = useState<VpsAgentStatusResponse | null>(null);
  const [metrics, setMetrics] = useState<VpsResourceMetrics | null>(null);
  const [containers, setContainers] = useState<DockerContainerInfo[]>([]);
  const [services, setServices] = useState<VpsServiceStatus[]>([]);
  const [auditLogs, setAuditLogs] = useState<VpsAuditLogEntry[]>([]);

  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [autoRefresh, setAutoRefresh] = useState<boolean>(false);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error' | 'info';
    text: string;
  } | null>(null);
  const [showIntegrationGuide, setShowIntegrationGuide] = useState<boolean>(false);

  // Filters
  const [containerSearch, setContainerSearch] = useState('');
  const [containerFilter, setContainerFilter] = useState<'all' | 'running' | 'stopped' | 'issues'>(
    'all'
  );
  const [auditSearch, setAuditSearch] = useState('');

  // Busy states
  const [busyActionKey, setBusyActionKey] = useState<string | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<PendingActionConfirmation | null>(null);

  // Modals: Container Logs & Details
  const [logsModal, setLogsModal] = useState<{
    container: DockerContainerInfo;
    lines: string[];
    loading: boolean;
    error: string | null;
    tail: number;
    search: string;
    retrievedAt?: string;
  } | null>(null);

  const [detailsModal, setDetailsModal] = useState<{
    container: DockerContainerInfo;
    details: DockerContainerDetails | null;
    loading: boolean;
    error: string | null;
  } | null>(null);

  const showNotice = useCallback((type: 'success' | 'error' | 'info', text: string) => {
    setFeedback({ type, text });
  }, []);

  useEffect(() => {
    if (!feedback) return;
    const timer = window.setTimeout(() => setFeedback(null), 5000);
    return () => window.clearTimeout(timer);
  }, [feedback]);

  const loadAllVpsData = useCallback(
    async (isManualRefresh = false) => {
      if (!hasSuperAdminAccess || !authContext) {
        setConnectionState('unauthorized');
        setLoading(false);
        return;
      }

      if (isManualRefresh) setRefreshing(true);
      else setLoading(true);

      const statusRes = await getVpsStatus(authContext);
      setAgentStatus(statusRes.data);
      setConnectionState(statusRes.connectionState);

      if (!statusRes.ok || statusRes.connectionState !== 'connected') {
        setStatusError(
          statusRes.error ||
            'VPS management controls remain disabled until the secure VPS backend agent is connected.'
        );
        setMetrics(null);
        setContainers([]);
        setServices([]);
        setAuditLogs([]);
        setLoading(false);
        setRefreshing(false);
        return;
      }

      setStatusError(null);

      const [metricsRes, containersRes, servicesRes, auditRes] = await Promise.all([
        getVpsMetrics(authContext),
        getVpsContainers(authContext),
        getVpsServices(authContext),
        getVpsAuditLogs(authContext),
      ]);

      if (metricsRes.ok && metricsRes.data) setMetrics(metricsRes.data);
      if (containersRes.ok && Array.isArray(containersRes.data)) setContainers(containersRes.data);
      if (servicesRes.ok && Array.isArray(servicesRes.data)) setServices(servicesRes.data);
      if (auditRes.ok && Array.isArray(auditRes.data)) setAuditLogs(auditRes.data);

      const firstError =
        (!metricsRes.ok && metricsRes.error) ||
        (!containersRes.ok && containersRes.error) ||
        (!servicesRes.ok && servicesRes.error) ||
        null;
      if (firstError) {
        setStatusError(firstError);
      }

      setLoading(false);
      setRefreshing(false);
    },
    [authContext, hasSuperAdminAccess]
  );

  useEffect(() => {
    loadAllVpsData(false);
  }, [loadAllVpsData]);

  useEffect(() => {
    if (!autoRefresh || connectionState !== 'connected') return;
    const interval = window.setInterval(() => {
      loadAllVpsData(true);
    }, 15000);
    return () => window.clearInterval(interval);
  }, [autoRefresh, connectionState, loadAllVpsData]);

  const isBackendConnected = connectionState === 'connected' && Boolean(agentStatus?.connected);
  const isReadOnlyAgent = Boolean(agentStatus?.readOnly || metrics?.readOnly);

  const mergedServices = useMemo(() => {
    const byKey = new Map(services.map((s) => [s.key, s]));
    return EXISTING_VPS_SERVICES.map((def) => {
      const live = byKey.get(def.key);
      return {
        key: def.key,
        label: def.label,
        category: def.category,
        description: def.description,
        status: live?.status || ('unknown' as const),
        uptimeSeconds: live?.uptimeSeconds,
        pid: live?.pid,
        memoryBytes: live?.memoryBytes,
        supportedActions: live?.supportedActions || def.supportedActions,
        lastCheckedAt: live?.lastCheckedAt,
      };
    });
  }, [services]);

  const filteredContainers = useMemo(() => {
    const q = containerSearch.trim().toLowerCase();
    return containers.filter((c) => {
      const matchesQuery =
        !q ||
        c.name.toLowerCase().includes(q) ||
        c.shortId.toLowerCase().includes(q) ||
        c.image.toLowerCase().includes(q);
      if (!matchesQuery) return false;

      const st = (c.state || '').toLowerCase();
      if (containerFilter === 'running') return st === 'running';
      if (containerFilter === 'stopped') return st === 'exited' || st === 'created' || st === 'paused';
      if (containerFilter === 'issues') {
        return st === 'dead' || st === 'restarting' || c.health === 'unhealthy';
      }
      return true;
    });
  }, [containers, containerSearch, containerFilter]);

  const filteredAuditLogs = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    if (!q) return auditLogs;
    return auditLogs.filter(
      (entry) =>
        entry.actorEmail.toLowerCase().includes(q) ||
        entry.targetName.toLowerCase().includes(q) ||
        entry.action.toLowerCase().includes(q) ||
        (entry.message || '').toLowerCase().includes(q)
    );
  }, [auditLogs, auditSearch]);

  const runConfirmedOrDirectAction = async (
    kind: 'container' | 'service',
    targetId: string,
    targetName: string,
    action: AllowlistedLifecycleAction
  ) => {
    if (!isBackendConnected || !authContext) {
      showNotice('error', 'VPS backend agent is not connected. Action blocked for safety.');
      return;
    }

    const key = `${kind}:${targetId}:${action}`;
    setBusyActionKey(key);
    try {
      const res =
        kind === 'container'
          ? await executeVpsContainerAction(authContext, targetId, action)
          : await executeVpsServiceAction(
              authContext,
              targetId as AllowlistedServiceKey,
              action
            );

      if (res.ok) {
        showNotice(
          'success',
          res.data?.message || `${targetName}: "${action}" command executed via VPS agent.`
        );
        await loadAllVpsData(true);
      } else {
        showNotice('error', res.error || `Failed to ${action} ${targetName}.`);
      }
    } finally {
      setBusyActionKey(null);
      setPendingConfirm(null);
    }
  };

  const requestAction = (
    kind: 'container' | 'service',
    targetId: string,
    targetName: string,
    action: AllowlistedLifecycleAction
  ) => {
    if (!isBackendConnected) {
      showNotice(
        'info',
        'Controls are disabled until the secure VPS backend agent is configured and online.'
      );
      return;
    }

    if (isReadOnlyAgent) {
      showNotice(
        'info',
        'Read-only monitoring mode active: start, stop, restart, and Docker control actions are disabled.'
      );
      return;
    }

    // Require explicit confirmation before stopping or restarting any container or service
    if (action === 'stop' || action === 'restart') {
      setPendingConfirm({
        kind,
        targetId,
        targetName,
        action,
        description:
          action === 'stop'
            ? `Stopping "${targetName}" will halt its active processes until started again. Confirm you want to record and execute this stop action.`
            : `Restarting "${targetName}" may briefly interrupt active connections or streams for a few seconds. Confirm you want to record and execute this restart.`,
      });
      return;
    }

    runConfirmedOrDirectAction(kind, targetId, targetName, action);
  };

  const openLogsModal = async (container: DockerContainerInfo, tail = 150) => {
    if (!isBackendConnected || !authContext || isReadOnlyAgent) return;
    setLogsModal({
      container,
      lines: [],
      loading: true,
      error: null,
      tail,
      search: '',
    });
    const res = await getVpsContainerLogs(authContext, container.id, tail);
    setLogsModal((prev) =>
      prev && prev.container.id === container.id
        ? {
            ...prev,
            loading: false,
            lines: res.ok && res.data?.lines ? res.data.lines : [],
            retrievedAt: res.data?.retrievedAt,
            error: res.ok ? null : res.error || 'Failed to retrieve container logs.',
          }
        : prev
    );
  };

  const openDetailsModal = async (container: DockerContainerInfo) => {
    if (!isBackendConnected || !authContext || isReadOnlyAgent) return;
    setDetailsModal({
      container,
      details: null,
      loading: true,
      error: null,
    });
    const res = await getVpsContainerDetails(authContext, container.id);
    setDetailsModal((prev) =>
      prev && prev.container.id === container.id
        ? {
            ...prev,
            loading: false,
            details: res.ok ? res.data : null,
            error: res.ok ? null : res.error || 'Failed to inspect container details.',
          }
        : prev
    );
  };

  // Server-Verified Firebase Super Admin Hard Gate
  if (!hasSuperAdminAccess) {
    const isCheckingAuth = authSession.loading || authSession.serverAdmin.loading;
    return (
      <div className="bg-[#0a0d14]/60 border border-rose-500/20 rounded-2xl p-8 text-center backdrop-blur-md space-y-4">
        <div className="w-14 h-14 mx-auto rounded-2xl bg-rose-500/10 border border-rose-500/25 flex items-center justify-center">
          {isCheckingAuth ? (
            <RefreshCw className="text-primary animate-spin" size={24} />
          ) : (
            <Lock className="text-rose-400" size={26} />
          )}
        </div>
        <div className="space-y-2">
          <h3 className="text-lg font-black text-white uppercase tracking-wider">
            {isCheckingAuth
              ? 'Verifying Firebase Super Admin Session...'
              : 'Firebase Super Admin Verification Required'}
          </h3>
          <p className="text-xs text-gray-300 max-w-lg mx-auto leading-relaxed">
            {authSession.serverAdmin.reason ||
              'The VPS & Docker Management Module requires a live Firebase Authentication ID token verified server-side against the SUPER_ADMIN_UIDS allowlist. Client-side localStorage sessions cannot unlock VPS controls.'}
          </p>
          {authSession.uid && (
            <p className="text-[11px] font-mono text-gray-400">
              Signed-in Firebase UID: <span className="text-primary">{authSession.uid}</span>
              {authSession.uid === 'FaEfALYpbKc8pjzBv1hdhiixHb22' && (
                <span className="ml-2 text-emerald-400">(Matches Super Admin Allowlist UID)</span>
              )}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
          <button
            type="button"
            onClick={() => verifyServerSuperAdminSession(true)}
            disabled={isCheckingAuth || !authSession.user}
            className="px-4 py-2 rounded-xl bg-primary/15 hover:bg-primary/25 border border-primary/30 text-primary text-xs font-black uppercase tracking-wider transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-1.5"
          >
            <RefreshCw size={13} className={isCheckingAuth ? 'animate-spin' : ''} />
            Re-Verify Super Admin Token
          </button>
        </div>

        <div className="max-w-xl mx-auto rounded-xl bg-black/40 border border-white/10 p-4 text-left text-[11px] text-gray-400 space-y-1">
          <p className="font-black text-white uppercase tracking-wider text-[10px]">
            Server Security Gate Active · Fail-Closed Protection
          </p>
          <p>Both server-side Firebase Admin SDK verification (<span className="font-mono text-gray-300">FIREBASE_SERVICE_ACCOUNT_JSON</span>) and VPS Agent configuration (<span className="font-mono text-gray-300">VPS_AGENT_URL</span> / <span className="font-mono text-gray-300">VPS_AGENT_SECRET</span>) must be confirmed before <span className="font-mono text-gray-300">/api/vps/*</span> controls become active.</p>
        </div>
      </div>
    );
  }

  const cpuPercent = metrics?.cpu?.usagePercent;
  const memPercent = metrics?.memory?.usagePercent;
  const hasHostDisk = Boolean(
    metrics?.disk &&
      metrics.disk.hostDiskAvailable !== false &&
      metrics.disk.usagePercent !== null &&
      metrics.disk.usagePercent !== undefined
  );
  const diskPercent = hasHostDisk ? metrics?.disk?.usagePercent ?? undefined : undefined;
  const overlayDisk = metrics?.disk?.overlay;

  return (
    <div className="space-y-6 animate-fadeIn text-gray-200">
      {/* Feedback Banner */}
      {feedback && (
        <div
          className={cn(
            'p-4 rounded-2xl border flex items-center justify-between gap-3 text-xs font-bold backdrop-blur-md',
            feedback.type === 'success' &&
              'bg-emerald-500/10 border-emerald-500/25 text-emerald-300',
            feedback.type === 'error' && 'bg-rose-500/10 border-rose-500/25 text-rose-300',
            feedback.type === 'info' && 'bg-[#00e5ff]/10 border-[#00e5ff]/25 text-cyan-200'
          )}
        >
          <div className="flex items-center gap-2.5">
            {feedback.type === 'success' && <CheckCircle2 size={16} />}
            {feedback.type === 'error' && <XCircle size={16} />}
            {feedback.type === 'info' && <Info size={16} />}
            <span>{feedback.text}</span>
          </div>
          <button
            onClick={() => setFeedback(null)}
            className="p-1 rounded-lg hover:bg-white/10 transition-colors"
            aria-label="Dismiss notification"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {/* Header & Deployment Safety Status Banner */}
      <div className="bg-[#0a0d14]/50 border border-[#00e5ff]/15 rounded-2xl p-5 md:p-6 backdrop-blur-md space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="w-10 h-10 rounded-xl bg-primary/15 border border-primary/30 flex items-center justify-center">
                <Server className="text-primary" size={20} />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-lg md:text-xl font-black text-white uppercase tracking-wider">
                    VPS & Docker Manager
                  </h2>
                  <span
                    className={cn(
                      'px-2.5 py-0.5 rounded-lg border text-[10px] font-black uppercase tracking-wider flex items-center gap-1.5',
                      isBackendConnected
                        ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                        : connectionState === 'offline'
                        ? 'bg-amber-500/15 border-amber-500/30 text-amber-300'
                        : 'bg-white/5 border-white/15 text-gray-300'
                    )}
                  >
                    <span
                      className={cn(
                        'w-1.5 h-1.5 rounded-full',
                        isBackendConnected
                          ? 'bg-emerald-400 animate-pulse'
                          : connectionState === 'offline'
                          ? 'bg-amber-400'
                          : 'bg-gray-400'
                      )}
                    />
                    {isBackendConnected
                      ? isReadOnlyAgent
                        ? agentStatus?.temporaryTunnel
                          ? 'Read-Only · Temp Quick Tunnel'
                          : 'Agent Connected (Read-Only)'
                        : 'Agent Connected'
                      : connectionState === 'offline'
                      ? 'Agent Offline'
                      : connectionState === 'unauthorized'
                      ? 'Auth Rejected'
                      : 'Disabled · Backend Not Configured'}
                  </span>
                </div>
                <p className="text-xs text-gray-400 mt-0.5">
                  {isBackendConnected && isReadOnlyAgent
                    ? `Read-only telemetry console for Super Admin (${authContext?.email})${
                        agentStatus?.temporaryTunnel
                          ? ' · Temporary Cloudflare Quick Tunnel (non-production)'
                          : ''
                      }`
                    : `Zero-secret infrastructure console for Super Admin (${authContext?.email})`}
                </p>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              onClick={() => setShowIntegrationGuide((v) => !v)}
              className="px-3.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] font-black uppercase tracking-wider text-gray-200 transition-colors cursor-pointer flex items-center gap-1.5"
            >
              <FileText size={14} className="text-primary" />
              {showIntegrationGuide ? 'Hide Backend Spec' : 'Backend Requirements'}
            </button>

            <button
              onClick={() => isBackendConnected && setAutoRefresh((v) => !v)}
              disabled={!isBackendConnected}
              className={cn(
                'px-3.5 py-2 rounded-xl border text-[11px] font-black uppercase tracking-wider transition-colors flex items-center gap-1.5',
                !isBackendConnected
                  ? 'bg-white/5 border-white/5 text-gray-600 cursor-not-allowed'
                  : autoRefresh
                  ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300 cursor-pointer'
                  : 'bg-white/5 border-white/10 text-gray-300 hover:bg-white/10 cursor-pointer'
              )}
            >
              <Activity size={14} />
              Auto-Poll: {autoRefresh && isBackendConnected ? 'ON (15s)' : 'OFF'}
            </button>

            <button
              onClick={() => loadAllVpsData(true)}
              disabled={refreshing}
              className="px-4 py-2 rounded-xl bg-primary/15 hover:bg-primary/25 border border-primary/30 text-primary text-[11px] font-black uppercase tracking-wider transition-colors cursor-pointer flex items-center gap-1.5 disabled:opacity-60"
            >
              <RefreshCw size={14} className={refreshing ? 'animate-spin' : ''} />
              {refreshing ? 'Checking...' : 'Check Agent'}
            </button>
          </div>
        </div>

        {/* Honest Disabled / Disconnected Notice */}
        {!isBackendConnected && (
          <div className="rounded-xl border border-amber-500/20 bg-amber-500/5 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <WifiOff className="text-amber-400 shrink-0 mt-0.5" size={18} />
              <div className="space-y-1">
                <p className="text-xs font-black uppercase tracking-wider text-amber-300">
                  Module Safely Disabled Until Secure VPS Backend Is Connected
                </p>
                <p className="text-xs text-gray-300 leading-relaxed">
                  {statusError ||
                    'No simulated or fake server metrics are shown. All Start, Stop, and Restart actions remain locked until the authenticated VPS backend agent is installed and reachable.'}
                </p>
              </div>
            </div>
            <span className="px-3 py-1.5 rounded-lg bg-black/40 border border-white/10 text-[10px] font-bold text-gray-400 whitespace-nowrap self-start sm:self-center">
              Safe Read-Only Standby
            </span>
          </div>
        )}

        {/* Expandable Backend Integration Requirements Spec */}
        {showIntegrationGuide && (
          <div className="rounded-2xl border border-white/10 bg-black/40 p-4 md:p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-black uppercase tracking-wider text-primary flex items-center gap-2">
                <ShieldCheck size={15} />
                Required Backend Endpoints & Security Architecture
              </h3>
              <span className="text-[10px] text-gray-400 font-bold uppercase">
                Integration Ready Interface
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              <div className="p-3.5 rounded-xl bg-white/[0.03] border border-white/5 space-y-2">
                <p className="font-black text-white uppercase text-[11px] tracking-wider">
                  API Routes Needed on App Server (/api/vps/*)
                </p>
                <ul className="space-y-1 text-[11px] text-gray-300 font-mono">
                  <li>GET {VPS_BACKEND_ENDPOINTS.status}</li>
                  <li>GET {VPS_BACKEND_ENDPOINTS.metrics}</li>
                  <li>GET {VPS_BACKEND_ENDPOINTS.containers}</li>
                  <li>GET /api/vps/containers/:id</li>
                  <li>GET /api/vps/containers/:id/logs?tail=150</li>
                  <li>POST /api/vps/containers/:id/(start|stop|restart)</li>
                  <li>GET {VPS_BACKEND_ENDPOINTS.services}</li>
                  <li>POST /api/vps/services/:serviceKey/(start|stop|restart)</li>
                  <li>GET {VPS_BACKEND_ENDPOINTS.auditLogs}</li>
                </ul>
              </div>

              <div className="p-3.5 rounded-xl bg-white/[0.03] border border-white/5 space-y-2">
                <p className="font-black text-white uppercase text-[11px] tracking-wider">
                  VPS Agent & Security Requirements
                </p>
                <ul className="space-y-1.5 text-[11px] text-gray-300 leading-relaxed">
                  <li>• Run a private VPS agent bound to localhost/private VPN or mTLS tunnel (never expose `/var/run/docker.sock` to the public internet).</li>
                  <li>• Store `VPS_AGENT_URL` and `VPS_AGENT_SHARED_SECRET` only in server-side `process.env` (never `VITE_*`).</li>
                  <li>• Verify verified Super Admin session server-side on every `/api/vps/*` route before proxying to the VPS agent.</li>
                  <li>• Enforce strict allowlist (`anivault-api`, `anivexa-api`, `anivault-tunnel`, `anivexa-tunnel`) with zero shell interpolation.</li>
                  <li>• Persist every view/restart/start/stop attempt to an immutable server-side audit log.</li>
                </ul>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* 1. Live VPS Dashboard Metrics */}
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-black uppercase tracking-wider text-gray-400 flex items-center gap-2">
            <Activity size={14} className="text-primary" />
            Live VPS Telemetry
          </h3>
          <span className="text-[11px] text-gray-500 font-semibold">
            {metrics?.collectedAt ? `Updated ${formatTimestamp(metrics.collectedAt)}` : 'No live feed'}
          </span>
        </div>

        {loading && !refreshing ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {Array.from({ length: 6 }).map((_, idx) => (
              <div
                key={idx}
                className="h-32 rounded-2xl bg-[#0a0d14]/40 border border-white/5 animate-pulse p-5"
              />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {/* CPU Usage */}
            <div className="bg-[#0a0d14]/45 border border-white/5 rounded-2xl p-5 backdrop-blur-md space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-black uppercase tracking-wider text-gray-400">
                  CPU Usage
                </span>
                <Cpu size={16} className="text-primary" />
              </div>
              <div className="flex items-baseline justify-between">
                <span className="text-2xl font-black text-white">
                  {cpuPercent !== undefined ? `${cpuPercent.toFixed(1)}%` : '--'}
                </span>
                <span className="text-[11px] text-gray-400 font-semibold">
                  {metrics?.cpu?.cores ? `${metrics.cpu.cores} Cores` : 'Unavailable'}
                </span>
              </div>
              <div className="h-2 rounded-full bg-white/5 overflow-hidden">
                <div
                  className="h-full bg-primary transition-all duration-500"
                  style={{ width: `${Math.min(100, Math.max(0, cpuPercent || 0))}%` }}
                />
              </div>
              <p className="text-[11px] text-gray-500">
                Load Avg:{' '}
                {metrics?.cpu?.loadAverage
                  ? metrics.cpu.loadAverage.map((n) => n.toFixed(2)).join(' / ')
                  : '-- / -- / --'}
              </p>
            </div>

            {/* RAM Usage */}
            <div className="bg-[#0a0d14]/45 border border-white/5 rounded-2xl p-5 backdrop-blur-md space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-black uppercase tracking-wider text-gray-400">
                  RAM Usage
                </span>
                <MemoryStick size={16} className="text-cyan-400" />
              </div>
              <div className="flex items-baseline justify-between">
                <span className="text-2xl font-black text-white">
                  {memPercent !== undefined ? `${memPercent.toFixed(1)}%` : '--'}
                </span>
                <span className="text-[11px] text-gray-400 font-semibold">
                  {metrics?.memory
                    ? `${formatBytes(metrics.memory.usedBytes)} / ${formatBytes(
                        metrics.memory.totalBytes
                      )}`
                    : '-- / --'}
                </span>
              </div>
              <div className="h-2 rounded-full bg-white/5 overflow-hidden">
                <div
                  className="h-full bg-cyan-400 transition-all duration-500"
                  style={{ width: `${Math.min(100, Math.max(0, memPercent || 0))}%` }}
                />
              </div>
              <p className="text-[11px] text-gray-500">Physical system memory allocation</p>
            </div>

            {/* Disk Usage */}
            <div className="bg-[#0a0d14]/45 border border-white/5 rounded-2xl p-5 backdrop-blur-md space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-black uppercase tracking-wider text-gray-400">
                  {hasHostDisk ? 'Disk Usage' : 'VPS Disk & Container Overlay'}
                </span>
                <HardDrive size={16} className="text-indigo-400" />
              </div>

              {hasHostDisk ? (
                <>
                  <div className="flex items-baseline justify-between">
                    <span className="text-2xl font-black text-white">
                      {diskPercent !== undefined ? `${diskPercent.toFixed(1)}%` : '--'}
                    </span>
                    <span className="text-[11px] text-gray-400 font-semibold">
                      {metrics?.disk
                        ? `${formatBytes(metrics.disk.usedBytes)} / ${formatBytes(
                            metrics.disk.totalBytes
                          )}`
                        : '-- / --'}
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-white/5 overflow-hidden">
                    <div
                      className={cn(
                        'h-full transition-all duration-500',
                        (diskPercent || 0) > 85 ? 'bg-rose-400' : 'bg-indigo-400'
                      )}
                      style={{ width: `${Math.min(100, Math.max(0, diskPercent || 0))}%` }}
                    />
                  </div>
                  <p className="text-[11px] text-gray-500">
                    Mount: {metrics?.disk?.mountPoint || '--'}
                  </p>
                </>
              ) : (
                <>
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-sm font-black text-amber-300">
                      {metrics?.disk?.hostCapacityLabel || 'Host disk capacity: Unavailable'}
                    </span>
                    <span className="text-[11px] text-gray-500 font-semibold shrink-0">
                      -- / --
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-white/5 overflow-hidden" />
                  {overlayDisk ? (
                    <div className="space-y-0.5 text-[11px] text-gray-400">
                      <p className="font-semibold text-gray-300">
                        Container-only overlay FS: {formatBytes(overlayDisk.usedBytes)} /{' '}
                        {formatBytes(overlayDisk.totalBytes)} ({overlayDisk.usagePercent.toFixed(1)}
                        %)
                      </p>
                      <p className="text-[10px] text-gray-500">
                        Container overlay telemetry only — not dedicated VPS disk size or available
                        storage.
                      </p>
                    </div>
                  ) : (
                    <p className="text-[11px] text-gray-500">
                      Dedicated VPS disk allocation not detected.
                    </p>
                  )}
                </>
              )}
            </div>

            {/* Server Uptime */}
            <div className="bg-[#0a0d14]/45 border border-white/5 rounded-2xl p-5 backdrop-blur-md space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-black uppercase tracking-wider text-gray-400">
                  Server Uptime
                </span>
                <Clock size={16} className="text-emerald-400" />
              </div>
              <p className="text-2xl font-black text-white">
                {formatUptime(metrics?.uptimeSeconds)}
              </p>
              <div className="text-[11px] text-gray-400 space-y-0.5">
                <p>Host: {agentStatus?.hostname || '--'}</p>
                <p>OS: {agentStatus?.os || '--'}</p>
              </div>
            </div>

            {/* Docker Status & Containers */}
            <div className="bg-[#0a0d14]/45 border border-white/5 rounded-2xl p-5 backdrop-blur-md space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-black uppercase tracking-wider text-gray-400">
                  Docker Engine & Containers
                </span>
                <Container size={16} className="text-sky-400" />
              </div>
              <div className="flex items-center gap-2">
                <span
                  className={cn(
                    'px-2 py-0.5 rounded-md text-[10px] font-black uppercase border',
                    metrics?.docker?.status === 'running'
                      ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                      : metrics?.docker?.status === 'stopped'
                      ? 'bg-rose-500/15 border-rose-500/30 text-rose-300'
                      : 'bg-white/5 border-white/10 text-gray-400'
                  )}
                >
                  {metrics?.docker?.status ? metrics.docker.status : 'Unavailable'}
                </span>
                <span className="text-[11px] text-gray-400">
                  {metrics?.docker?.engineVersion
                    ? /^\d/.test(metrics.docker.engineVersion)
                      ? `v${metrics.docker.engineVersion}`
                      : metrics.docker.engineVersion
                    : agentStatus?.dockerVersion
                    ? `v${agentStatus.dockerVersion}`
                    : ''}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2 pt-1">
                <div className="rounded-xl bg-black/30 border border-white/5 px-3 py-2">
                  <span className="text-[10px] text-gray-500 uppercase font-bold block">
                    Running
                  </span>
                  <span className="text-base font-black text-emerald-300">
                    {metrics?.docker?.runningContainers !== null &&
                    metrics?.docker?.runningContainers !== undefined
                      ? metrics.docker.runningContainers
                      : '--'}
                  </span>
                </div>
                <div className="rounded-xl bg-black/30 border border-white/5 px-3 py-2">
                  <span className="text-[10px] text-gray-500 uppercase font-bold block">
                    Stopped
                  </span>
                  <span className="text-base font-black text-gray-300">
                    {metrics?.docker?.stoppedContainers !== null &&
                    metrics?.docker?.stoppedContainers !== undefined
                      ? metrics.docker.stoppedContainers
                      : '--'}
                  </span>
                </div>
              </div>
            </div>

            {/* Network Traffic */}
            <div className="bg-[#0a0d14]/45 border border-white/5 rounded-2xl p-5 backdrop-blur-md space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-black uppercase tracking-wider text-gray-400">
                  Network Traffic
                </span>
                <Network size={16} className="text-amber-400" />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="rounded-xl bg-black/30 border border-white/5 px-3 py-2">
                  <span className="text-[10px] text-gray-500 uppercase font-bold block">
                    Inbound (RX)
                  </span>
                  <span className="text-sm font-black text-white">
                    {formatRate(metrics?.network?.rxBytesPerSec)}
                  </span>
                  <span className="text-[10px] text-gray-500 block">
                    Total: {formatBytes(metrics?.network?.rxBytesTotal)}
                  </span>
                </div>
                <div className="rounded-xl bg-black/30 border border-white/5 px-3 py-2">
                  <span className="text-[10px] text-gray-500 uppercase font-bold block">
                    Outbound (TX)
                  </span>
                  <span className="text-sm font-black text-white">
                    {formatRate(metrics?.network?.txBytesPerSec)}
                  </span>
                  <span className="text-[10px] text-gray-500 block">
                    Total: {formatBytes(metrics?.network?.txBytesTotal)}
                  </span>
                </div>
              </div>
              <p className="text-[11px] text-gray-500">
                Interface: {metrics?.network?.interfaceName || '--'}
              </p>
            </div>
          </div>
        )}

        {/* Telemetry Charts (Rendered strictly from backend history samples) */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="bg-[#0a0d14]/40 border border-white/5 rounded-2xl p-4 space-y-2">
            <div className="flex items-center justify-between text-[11px] font-black uppercase tracking-wider">
              <span className="text-gray-400">CPU Trend</span>
              <span className="text-primary">
                {cpuPercent !== undefined ? `${cpuPercent.toFixed(1)}%` : '--'}
              </span>
            </div>
            <ResourceSparkline
              samples={metrics?.history || []}
              accessor={(s) => s.cpuPercent}
              strokeColor="#00e5ff"
              fillColor="rgba(0, 229, 255, 0.12)"
            />
          </div>

          <div className="bg-[#0a0d14]/40 border border-white/5 rounded-2xl p-4 space-y-2">
            <div className="flex items-center justify-between text-[11px] font-black uppercase tracking-wider">
              <span className="text-gray-400">RAM Trend</span>
              <span className="text-cyan-300">
                {memPercent !== undefined ? `${memPercent.toFixed(1)}%` : '--'}
              </span>
            </div>
            <ResourceSparkline
              samples={metrics?.history || []}
              accessor={(s) => s.memoryPercent}
              strokeColor="#38bdf8"
              fillColor="rgba(56, 189, 248, 0.12)"
            />
          </div>
        </div>
      </div>

      {/* 2. Existing Core Services (Allowlisted) */}
      <div className="bg-[#0a0d14]/45 border border-white/5 rounded-2xl p-5 md:p-6 backdrop-blur-md space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h3 className="text-sm md:text-base font-black text-white uppercase tracking-wider flex items-center gap-2">
              <Globe size={17} className="text-primary" />
              Existing Services & Tunnels
            </h3>
            <p className="text-xs text-gray-400 mt-0.5">
              Allowlisted core APIs and Cloudflare Tunnels. Existing ports and tunnel configs are
              preserved untouched.
            </p>
          </div>
          <span className="text-[10px] font-black uppercase tracking-wider px-2.5 py-1 rounded-lg bg-white/5 border border-white/10 text-gray-400 self-start sm:self-center">
            Allowlist Protected
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {mergedServices.map((svc) => {
            const isActive = svc.status === 'active';
            const isUnknown = svc.status === 'unknown';
            return (
              <div
                key={svc.key}
                className="rounded-2xl border border-white/5 bg-black/35 p-4 flex flex-col justify-between gap-3.5"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-black text-white">{svc.label}</span>
                      <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-md bg-white/5 border border-white/10 text-gray-400">
                        {svc.category}
                      </span>
                    </div>
                    <p className="text-[11px] text-gray-400 leading-relaxed">{svc.description}</p>
                  </div>

                  <span
                    className={cn(
                      'px-2.5 py-1 rounded-lg border text-[10px] font-black uppercase tracking-wider shrink-0',
                      isActive && 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300',
                      svc.status === 'inactive' &&
                        'bg-rose-500/15 border-rose-500/30 text-rose-300',
                      (svc.status === 'restarting' || svc.status === 'degraded') &&
                        'bg-amber-500/15 border-amber-500/30 text-amber-300',
                      isUnknown && 'bg-white/5 border-white/10 text-gray-400'
                    )}
                  >
                    {isBackendConnected ? svc.status : 'Awaiting Backend'}
                  </span>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/5">
                  <div className="text-[11px] text-gray-500 flex items-center gap-3">
                    <span>Uptime: {formatUptime(svc.uptimeSeconds)}</span>
                    <span>RAM: {formatBytes(svc.memoryBytes)}</span>
                  </div>

                  <div className="flex items-center gap-1.5">
                    {(['start', 'stop', 'restart'] as AllowlistedLifecycleAction[]).map((action) => {
                      const supported = !isReadOnlyAgent && svc.supportedActions.includes(action);
                      const busy = busyActionKey === `service:${svc.key}:${action}`;
                      const disabled =
                        !isBackendConnected ||
                        isReadOnlyAgent ||
                        !supported ||
                        busyActionKey !== null ||
                        (action === 'start' && isActive) ||
                        (action === 'stop' && svc.status === 'inactive');

                      return (
                        <button
                          key={action}
                          onClick={() => requestAction('service', svc.key, svc.label, action)}
                          disabled={disabled}
                          title={
                            isReadOnlyAgent
                              ? 'Disabled in read-only monitoring mode'
                              : !isBackendConnected
                              ? 'Disabled until VPS backend is connected'
                              : `${action} ${svc.label}`
                          }
                          className={cn(
                            'px-2.5 py-1.5 rounded-lg border text-[10px] font-black uppercase tracking-wider transition-colors flex items-center gap-1',
                            disabled
                              ? 'bg-white/5 border-white/5 text-gray-600 cursor-not-allowed'
                              : action === 'stop'
                              ? 'bg-rose-500/10 hover:bg-rose-500/20 border-rose-500/25 text-rose-300 cursor-pointer'
                              : action === 'restart'
                              ? 'bg-amber-500/10 hover:bg-amber-500/20 border-amber-500/25 text-amber-300 cursor-pointer'
                              : 'bg-emerald-500/10 hover:bg-emerald-500/20 border-emerald-500/25 text-emerald-300 cursor-pointer'
                          )}
                        >
                          {action === 'start' && <Play size={11} />}
                          {action === 'stop' && <Square size={11} />}
                          {action === 'restart' && (
                            <RotateCw size={11} className={busy ? 'animate-spin' : ''} />
                          )}
                          {action}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* 3. Docker Container Management */}
      <div className="bg-[#0a0d14]/45 border border-white/5 rounded-2xl p-5 md:p-6 backdrop-blur-md space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <h3 className="text-sm md:text-base font-black text-white uppercase tracking-wider flex items-center gap-2">
              <Container size={17} className="text-primary" />
              Docker Container Management
            </h3>
            <p className="text-xs text-gray-400 mt-0.5">
              Inspect containers, view read-only logs, and perform guarded lifecycle actions.
            </p>
          </div>

          <div className="flex flex-col sm:flex-row gap-2.5">
            <div className="relative">
              <Search
                size={14}
                className="text-gray-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              />
              <input
                type="text"
                value={containerSearch}
                onChange={(e) => setContainerSearch(e.target.value)}
                placeholder="Search name, ID, image..."
                className="w-full sm:w-56 pl-9 pr-3 py-2 rounded-xl bg-black/40 border border-white/10 text-xs text-white placeholder-gray-500 focus:outline-none focus:border-primary/50"
              />
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto">
              {(['all', 'running', 'stopped', 'issues'] as const).map((tab) => (
                <button
                  key={tab}
                  onClick={() => setContainerFilter(tab)}
                  className={cn(
                    'px-3 py-2 rounded-xl border text-[10px] font-black uppercase tracking-wider transition-colors cursor-pointer whitespace-nowrap',
                    containerFilter === tab
                      ? 'bg-primary/15 border-primary/40 text-primary'
                      : 'bg-white/5 border-white/10 text-gray-400 hover:text-white'
                  )}
                >
                  {tab}
                </button>
              ))}
            </div>
          </div>
        </div>

        {!isBackendConnected || isReadOnlyAgent ? (
          <div className="rounded-2xl border border-dashed border-white/10 bg-black/25 p-8 text-center space-y-2">
            <Container className="mx-auto text-gray-600" size={28} />
            <p className="text-xs font-black uppercase tracking-wider text-gray-300">
              {isReadOnlyAgent
                ? 'Docker Controls Disabled (Read-Only Monitoring Mode)'
                : 'Container Inventory Unavailable'}
            </p>
            <p className="text-xs text-gray-500 max-w-md mx-auto">
              {isReadOnlyAgent
                ? 'Connected to the read-only VPS monitoring agent (/health & /metrics). Docker socket inspection, logs, and Start / Stop / Restart / Delete controls remain disabled.'
                : 'Connect the secure VPS backend agent to list Docker containers, inspect resource metrics, stream logs, and execute Start / Stop / Restart commands.'}
            </p>
          </div>
        ) : filteredContainers.length === 0 ? (
          <div className="rounded-2xl border border-white/5 bg-black/25 p-8 text-center text-xs text-gray-400">
            No Docker containers match the current filter.
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden lg:block overflow-x-auto rounded-xl border border-white/5">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-black/40 border-b border-white/5 text-[10px] font-black uppercase tracking-wider text-gray-400">
                    <th className="py-3 px-4">Container</th>
                    <th className="py-3 px-4">Image</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4">CPU / RAM</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5 text-xs">
                  {filteredContainers.map((c) => {
                    const isRunning = c.state?.toLowerCase() === 'running';
                    return (
                      <tr key={c.id} className="hover:bg-white/[0.02] transition-colors">
                        <td className="py-3.5 px-4">
                          <div className="font-bold text-white">{c.name}</div>
                          <div className="text-[10px] font-mono text-gray-500">{c.shortId}</div>
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="text-gray-300 font-mono text-[11px] max-w-[220px] truncate">
                            {c.image}
                          </div>
                          {c.ports && c.ports.length > 0 && (
                            <div className="text-[10px] text-gray-500 truncate max-w-[220px]">
                              {c.ports.join(', ')}
                            </div>
                          )}
                        </td>
                        <td className="py-3.5 px-4">
                          <span
                            className={cn(
                              'px-2 py-0.5 rounded-md border text-[10px] font-black uppercase inline-block',
                              isRunning
                                ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                                : 'bg-white/5 border-white/10 text-gray-400'
                            )}
                          >
                            {c.state}
                          </span>
                          <div className="text-[10px] text-gray-500 mt-1">{c.statusText}</div>
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="text-gray-200 font-semibold">
                            CPU: {c.cpuPercent !== undefined ? `${c.cpuPercent.toFixed(1)}%` : '--'}
                          </div>
                          <div className="text-[10px] text-gray-400">
                            RAM: {formatBytes(c.memoryUsedBytes)}
                          </div>
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              onClick={() => requestAction('container', c.id, c.name, 'start')}
                              disabled={isRunning || busyActionKey !== null}
                              className="px-2.5 py-1.5 rounded-lg border border-emerald-500/25 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20 text-[10px] font-black uppercase disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer flex items-center gap-1"
                            >
                              <Play size={11} />
                              Start
                            </button>
                            <button
                              onClick={() => requestAction('container', c.id, c.name, 'stop')}
                              disabled={!isRunning || busyActionKey !== null}
                              className="px-2.5 py-1.5 rounded-lg border border-rose-500/25 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20 text-[10px] font-black uppercase disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer flex items-center gap-1"
                            >
                              <Square size={11} />
                              Stop
                            </button>
                            <button
                              onClick={() => requestAction('container', c.id, c.name, 'restart')}
                              disabled={busyActionKey !== null}
                              className="px-2.5 py-1.5 rounded-lg border border-amber-500/25 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20 text-[10px] font-black uppercase disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer flex items-center gap-1"
                            >
                              <RotateCw size={11} />
                              Restart
                            </button>
                            <button
                              onClick={() => openDetailsModal(c)}
                              className="px-2.5 py-1.5 rounded-lg border border-white/10 bg-white/5 text-gray-200 hover:bg-white/10 text-[10px] font-black uppercase cursor-pointer flex items-center gap-1"
                            >
                              <Eye size={11} />
                              Details
                            </button>
                            <button
                              onClick={() => openLogsModal(c)}
                              className="px-2.5 py-1.5 rounded-lg border border-primary/25 bg-primary/10 text-primary hover:bg-primary/20 text-[10px] font-black uppercase cursor-pointer flex items-center gap-1"
                            >
                              <Terminal size={11} />
                              Logs
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Cards */}
            <div className="lg:hidden space-y-3">
              {filteredContainers.map((c) => {
                const isRunning = c.state?.toLowerCase() === 'running';
                return (
                  <div
                    key={c.id}
                    className="rounded-2xl border border-white/5 bg-black/35 p-4 space-y-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-sm font-black text-white">{c.name}</p>
                        <p className="text-[10px] font-mono text-gray-500">{c.shortId}</p>
                      </div>
                      <span
                        className={cn(
                          'px-2 py-0.5 rounded-md border text-[10px] font-black uppercase',
                          isRunning
                            ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                            : 'bg-white/5 border-white/10 text-gray-400'
                        )}
                      >
                        {c.state}
                      </span>
                    </div>

                    <div className="text-[11px] text-gray-400 space-y-1">
                      <p className="font-mono truncate">{c.image}</p>
                      <p>{c.statusText}</p>
                      <p>
                        CPU: {c.cpuPercent !== undefined ? `${c.cpuPercent.toFixed(1)}%` : '--'} •
                        RAM: {formatBytes(c.memoryUsedBytes)}
                      </p>
                    </div>

                    <div className="flex flex-wrap gap-1.5 pt-2 border-t border-white/5">
                      <button
                        onClick={() => requestAction('container', c.id, c.name, 'start')}
                        disabled={isRunning || busyActionKey !== null}
                        className="px-2.5 py-1.5 rounded-lg border border-emerald-500/25 bg-emerald-500/10 text-emerald-300 text-[10px] font-black uppercase disabled:opacity-35"
                      >
                        Start
                      </button>
                      <button
                        onClick={() => requestAction('container', c.id, c.name, 'stop')}
                        disabled={!isRunning || busyActionKey !== null}
                        className="px-2.5 py-1.5 rounded-lg border border-rose-500/25 bg-rose-500/10 text-rose-300 text-[10px] font-black uppercase disabled:opacity-35"
                      >
                        Stop
                      </button>
                      <button
                        onClick={() => requestAction('container', c.id, c.name, 'restart')}
                        disabled={busyActionKey !== null}
                        className="px-2.5 py-1.5 rounded-lg border border-amber-500/25 bg-amber-500/10 text-amber-300 text-[10px] font-black uppercase disabled:opacity-35"
                      >
                        Restart
                      </button>
                      <button
                        onClick={() => openDetailsModal(c)}
                        className="px-2.5 py-1.5 rounded-lg border border-white/10 bg-white/5 text-gray-200 text-[10px] font-black uppercase"
                      >
                        Details
                      </button>
                      <button
                        onClick={() => openLogsModal(c)}
                        className="px-2.5 py-1.5 rounded-lg border border-primary/25 bg-primary/10 text-primary text-[10px] font-black uppercase"
                      >
                        Logs
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>

      {/* 4. Security Safeguards & Admin Audit Log */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        <div className="bg-[#0a0d14]/45 border border-white/5 rounded-2xl p-5 backdrop-blur-md space-y-3">
          <h3 className="text-xs font-black uppercase tracking-wider text-white flex items-center gap-2">
            <ShieldCheck size={16} className="text-emerald-400" />
            Security Guardrails
          </h3>
          <ul className="space-y-2 text-[11px] text-gray-300">
            <li className="flex items-start gap-2">
              <CheckCircle2 size={14} className="text-emerald-400 shrink-0 mt-0.5" />
              <span>Super Admin role enforced on UI and backend proxy</span>
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle2 size={14} className="text-emerald-400 shrink-0 mt-0.5" />
              <span>Docker socket never exposed to public internet</span>
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle2 size={14} className="text-emerald-400 shrink-0 mt-0.5" />
              <span>Zero SSH keys, bot tokens, or secrets stored in client</span>
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle2 size={14} className="text-emerald-400 shrink-0 mt-0.5" />
              <span>No arbitrary shell execution; allowlisted lifecycle routes only</span>
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle2 size={14} className="text-emerald-400 shrink-0 mt-0.5" />
              <span>Confirmation dialog required before Stop / Restart</span>
            </li>
          </ul>
        </div>

        <div className="xl:col-span-2 bg-[#0a0d14]/45 border border-white/5 rounded-2xl p-5 backdrop-blur-md space-y-3.5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <h3 className="text-xs font-black uppercase tracking-wider text-white flex items-center gap-2">
              <Database size={15} className="text-primary" />
              Admin Action Audit Log
            </h3>
            <div className="relative">
              <Search
                size={13}
                className="text-gray-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
              />
              <input
                type="text"
                value={auditSearch}
                onChange={(e) => setAuditSearch(e.target.value)}
                placeholder="Filter audit trail..."
                className="w-full sm:w-52 pl-8 pr-3 py-1.5 rounded-xl bg-black/40 border border-white/10 text-[11px] text-white placeholder-gray-500 focus:outline-none focus:border-primary/50"
              />
            </div>
          </div>

          {!isBackendConnected ? (
            <div className="rounded-xl border border-dashed border-white/10 bg-black/25 p-6 text-center text-xs text-gray-500">
              Audit log entries will stream from the secure VPS backend once connected.
            </div>
          ) : filteredAuditLogs.length === 0 ? (
            <div className="rounded-xl border border-white/5 bg-black/25 p-6 text-center text-xs text-gray-500">
              No VPS management audit entries recorded yet.
            </div>
          ) : (
            <div className="max-h-64 overflow-y-auto space-y-2 pr-1">
              {filteredAuditLogs.map((entry) => (
                <div
                  key={entry.id}
                  className="rounded-xl border border-white/5 bg-black/30 px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[11px]"
                >
                  <div className="space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-black uppercase text-white">{entry.action}</span>
                      <span className="text-primary font-bold">{entry.targetName}</span>
                      <span
                        className={cn(
                          'px-1.5 py-0.5 rounded text-[9px] font-black uppercase',
                          entry.status === 'success' && 'bg-emerald-500/15 text-emerald-300',
                          entry.status === 'denied' && 'bg-amber-500/15 text-amber-300',
                          entry.status === 'failed' && 'bg-rose-500/15 text-rose-300'
                        )}
                      >
                        {entry.status}
                      </span>
                    </div>
                    <p className="text-gray-400">
                      Actor: {entry.actorEmail} {entry.message ? `• ${entry.message}` : ''}
                    </p>
                  </div>
                  <span className="text-[10px] text-gray-500 font-mono whitespace-nowrap">
                    {formatTimestamp(entry.timestamp)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Confirmation Modal for Stop / Restart */}
      {pendingConfirm && (
        <div className="fixed inset-0 z-[120] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-[#0d111a] border border-amber-500/30 p-6 space-y-4 shadow-2xl">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center shrink-0">
                <AlertTriangle className="text-amber-400" size={20} />
              </div>
              <div>
                <h4 className="text-sm font-black uppercase tracking-wider text-white">
                  Confirm {pendingConfirm.action} Action
                </h4>
                <p className="text-xs text-gray-400 mt-1 leading-relaxed">
                  {pendingConfirm.description}
                </p>
              </div>
            </div>

            <div className="rounded-xl bg-black/40 border border-white/5 p-3 text-xs space-y-1">
              <p className="text-gray-400">
                Target:{' '}
                <span className="text-white font-bold">{pendingConfirm.targetName}</span>
              </p>
              <p className="text-gray-400">
                Action:{' '}
                <span className="text-amber-300 font-black uppercase">{pendingConfirm.action}</span>
              </p>
              <p className="text-gray-400">
                Authorized By:{' '}
                <span className="text-primary font-semibold">{authContext?.email}</span>
              </p>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-1">
              <button
                onClick={() => setPendingConfirm(null)}
                disabled={busyActionKey !== null}
                className="px-4 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-black uppercase text-gray-300 cursor-pointer"
              >
                Cancel
              </button>
              <button
                onClick={() =>
                  runConfirmedOrDirectAction(
                    pendingConfirm.kind,
                    pendingConfirm.targetId,
                    pendingConfirm.targetName,
                    pendingConfirm.action
                  )
                }
                disabled={busyActionKey !== null}
                className={cn(
                  'px-4 py-2 rounded-xl text-xs font-black uppercase text-white cursor-pointer flex items-center gap-1.5',
                  pendingConfirm.action === 'stop'
                    ? 'bg-rose-600 hover:bg-rose-500'
                    : 'bg-amber-600 hover:bg-amber-500'
                )}
              >
                <Power size={13} />
                {busyActionKey ? 'Executing...' : `Confirm ${pendingConfirm.action}`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Container Logs Modal */}
      {logsModal && (
        <div className="fixed inset-0 z-[120] bg-black/85 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-4xl max-h-[85vh] rounded-2xl bg-[#0b0f17] border border-white/10 flex flex-col overflow-hidden shadow-2xl">
            <div className="p-4 border-b border-white/10 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h4 className="text-sm font-black uppercase tracking-wider text-white flex items-center gap-2">
                  <Terminal size={16} className="text-primary" />
                  Container Logs · {logsModal.container.name}
                </h4>
                <p className="text-[11px] text-gray-500 font-mono">{logsModal.container.shortId}</p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={logsModal.tail}
                  onChange={(e) => openLogsModal(logsModal.container, Number(e.target.value))}
                  className="px-2.5 py-1.5 rounded-lg bg-black/60 border border-white/10 text-xs text-white"
                >
                  <option value={50}>Last 50 lines</option>
                  <option value={150}>Last 150 lines</option>
                  <option value={300}>Last 300 lines</option>
                  <option value={500}>Last 500 lines</option>
                </select>

                <button
                  onClick={() => openLogsModal(logsModal.container, logsModal.tail)}
                  className="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-bold text-gray-200 cursor-pointer flex items-center gap-1"
                >
                  <RefreshCw size={12} className={logsModal.loading ? 'animate-spin' : ''} />
                  Refresh
                </button>

                <button
                  onClick={() => {
                    navigator.clipboard?.writeText(logsModal.lines.join('\n')).catch(() => {});
                    showNotice('info', 'Copied container log lines to clipboard.');
                  }}
                  disabled={logsModal.lines.length === 0}
                  className="px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-bold text-gray-200 cursor-pointer flex items-center gap-1 disabled:opacity-40"
                >
                  <Copy size={12} />
                  Copy
                </button>

                <button
                  onClick={() => setLogsModal(null)}
                  className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-gray-400 hover:text-white cursor-pointer"
                >
                  <X size={16} />
                </button>
              </div>
            </div>

            <div className="px-4 py-2.5 border-b border-white/5 bg-black/30">
              <input
                type="text"
                value={logsModal.search}
                onChange={(e) =>
                  setLogsModal((prev) => (prev ? { ...prev, search: e.target.value } : prev))
                }
                placeholder="Filter log lines..."
                className="w-full px-3 py-1.5 rounded-lg bg-black/60 border border-white/10 text-xs text-white placeholder-gray-500 focus:outline-none focus:border-primary/40"
              />
            </div>

            <div className="flex-1 overflow-auto p-4 bg-[#05070c] font-mono text-[11px] leading-relaxed text-gray-300">
              {logsModal.loading ? (
                <div className="text-gray-400 py-8 text-center">Loading container logs...</div>
              ) : logsModal.error ? (
                <div className="text-rose-400 py-8 text-center">{logsModal.error}</div>
              ) : (
                <pre className="whitespace-pre-wrap break-words">
                  {logsModal.lines
                    .filter((line) =>
                      logsModal.search
                        ? line.toLowerCase().includes(logsModal.search.toLowerCase())
                        : true
                    )
                    .join('\n') || 'No matching log lines.'}
                </pre>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Container Details Modal */}
      {detailsModal && (
        <div className="fixed inset-0 z-[120] bg-black/85 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-2xl max-h-[85vh] rounded-2xl bg-[#0b0f17] border border-white/10 flex flex-col overflow-hidden shadow-2xl">
            <div className="p-4 border-b border-white/10 flex items-center justify-between">
              <div>
                <h4 className="text-sm font-black uppercase tracking-wider text-white flex items-center gap-2">
                  <ShieldAlert size={16} className="text-primary" />
                  Container Details · {detailsModal.container.name}
                </h4>
                <p className="text-[11px] text-gray-500 font-mono">
                  {detailsModal.container.id}
                </p>
              </div>
              <button
                onClick={() => setDetailsModal(null)}
                className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-gray-400 hover:text-white cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 text-xs">
              {detailsModal.loading ? (
                <div className="text-gray-400 py-8 text-center">Inspecting container...</div>
              ) : detailsModal.error ? (
                <div className="text-rose-400 py-6 text-center">{detailsModal.error}</div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="rounded-xl bg-black/40 border border-white/5 p-3">
                    <span className="text-[10px] uppercase text-gray-500 font-bold block">
                      Image
                    </span>
                    <span className="text-white font-mono break-all">
                      {detailsModal.details?.image || detailsModal.container.image}
                    </span>
                  </div>
                  <div className="rounded-xl bg-black/40 border border-white/5 p-3">
                    <span className="text-[10px] uppercase text-gray-500 font-bold block">
                      State / Health
                    </span>
                    <span className="text-white font-bold uppercase">
                      {detailsModal.details?.state || detailsModal.container.state}{' '}
                      {detailsModal.details?.health ? `(${detailsModal.details.health})` : ''}
                    </span>
                  </div>
                  <div className="rounded-xl bg-black/40 border border-white/5 p-3">
                    <span className="text-[10px] uppercase text-gray-500 font-bold block">
                      Restart Count / Policy
                    </span>
                    <span className="text-white font-bold">
                      {detailsModal.details?.restartCount ??
                        detailsModal.container.restartCount ??
                        0}{' '}
                      · {detailsModal.details?.restartPolicy || '--'}
                    </span>
                  </div>
                  <div className="rounded-xl bg-black/40 border border-white/5 p-3">
                    <span className="text-[10px] uppercase text-gray-500 font-bold block">
                      Networks
                    </span>
                    <span className="text-white font-mono">
                      {detailsModal.details?.networks?.join(', ') || '--'}
                    </span>
                  </div>
                  <div className="rounded-xl bg-black/40 border border-white/5 p-3 sm:col-span-2">
                    <span className="text-[10px] uppercase text-gray-500 font-bold block mb-1">
                      Mounted Paths (Read-Only Summary)
                    </span>
                    {detailsModal.details?.mounts && detailsModal.details.mounts.length > 0 ? (
                      <ul className="space-y-1 font-mono text-[11px] text-gray-300">
                        {detailsModal.details.mounts.map((m, i) => (
                          <li key={i}>
                            {m.destination} ({m.type}, {m.rw ? 'rw' : 'ro'})
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <span className="text-gray-500">No mount info reported.</span>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
