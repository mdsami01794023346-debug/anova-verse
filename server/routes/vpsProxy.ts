import { Router, type Response } from 'express';
import type { SuperAdminRequest } from '../middleware/requireSuperAdmin.ts';

const ALLOWLISTED_SERVICES = new Set([
  'anivault-api',
  'anivexa-api',
  'anivault-tunnel',
  'anivexa-tunnel',
]);

const ALLOWLISTED_ACTIONS = new Set(['start', 'stop', 'restart']);
const SAFE_CONTAINER_ID_REGEX = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/;

interface VpsAuditEntry {
  id: string;
  timestamp: string;
  actorUid: string;
  actorEmail: string;
  actorRole: string;
  targetType: 'container' | 'service' | 'agent';
  targetId: string;
  targetName: string;
  action: string;
  status: 'success' | 'denied' | 'failed';
  message: string;
}

interface MetricHistorySample {
  timestamp: string;
  cpuPercent: number;
  memoryPercent: number;
}

interface RawAgentHealth {
  ok?: boolean;
  service?: string;
  [key: string]: unknown;
}

interface RawAgentPm2Item {
  id?: number;
  name?: string;
  status?: string;
}

interface RawAgentMetrics {
  timestamp?: string;
  cpu?: {
    percent?: number;
    limitCores?: number;
    usagePercent?: number;
    cores?: number;
  };
  memory?: {
    usedBytes?: number;
    limitBytes?: number;
    totalBytes?: number;
    percent?: number;
    usagePercent?: number;
  };
  disk?: {
    totalBytes?: number;
    usedBytes?: number;
    availableBytes?: number;
    percent?: number;
    usagePercent?: number;
  };
  uptimeSeconds?: number;
  nodeVersion?: string;
  pm2?: RawAgentPm2Item[];
}

const serverAuditBuffer: VpsAuditEntry[] = [];
const metricHistoryBuffer: MetricHistorySample[] = [];

function recordAudit(
  req: SuperAdminRequest,
  entry: Omit<VpsAuditEntry, 'id' | 'timestamp' | 'actorUid' | 'actorEmail' | 'actorRole'>
) {
  serverAuditBuffer.unshift({
    id: `vps-audit-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    timestamp: new Date().toISOString(),
    actorUid: req.superAdmin?.uid || 'unknown',
    actorEmail: req.superAdmin?.email || 'verified-super-admin',
    actorRole: 'super_admin',
    ...entry,
  });
  if (serverAuditBuffer.length > 200) {
    serverAuditBuffer.length = 200;
  }
}

function recordMetricSample(raw: RawAgentMetrics) {
  const ts = typeof raw.timestamp === 'string' && raw.timestamp ? raw.timestamp : new Date().toISOString();
  const cpuPercent = Number(raw.cpu?.percent ?? raw.cpu?.usagePercent ?? 0);
  const memoryPercent = Number(raw.memory?.percent ?? raw.memory?.usagePercent ?? 0);
  if (Number.isNaN(cpuPercent) || Number.isNaN(memoryPercent)) return;

  const last = metricHistoryBuffer[metricHistoryBuffer.length - 1];
  if (last && last.timestamp === ts) return;

  metricHistoryBuffer.push({ timestamp: ts, cpuPercent, memoryPercent });
  if (metricHistoryBuffer.length > 24) {
    metricHistoryBuffer.splice(0, metricHistoryBuffer.length - 24);
  }
}

function getVpsAgentConfig() {
  const url = (process.env.VPS_AGENT_URL || '').trim().replace(/\/+$/, '');
  const secret = (process.env.VPS_AGENT_SECRET || '').trim();
  const isHttpsOrLocal =
    url.startsWith('https://') ||
    url.startsWith('http://127.0.0.1') ||
    url.startsWith('http://localhost');

  return {
    configured: Boolean(url && secret && isHttpsOrLocal),
    url,
    secret,
    isTemporaryQuickTunnel: url.includes('.trycloudflare.com'),
  };
}

export interface VpsAgentProbeResult {
  configured: boolean;
  healthOk: boolean;
  healthStatus: number | null;
  metricsOk: boolean;
  metricsStatus: number | null;
  isTemporaryQuickTunnel: boolean;
  readOnly: true;
  checkedAt: string;
  error: string | null;
}

let cachedProbe: { value: VpsAgentProbeResult; expiresAt: number } | null = null;

async function fetchAgentJson<T>(
  cfg: ReturnType<typeof getVpsAgentConfig>,
  agentPath: string
): Promise<{ ok: boolean; status: number | null; data: T | null; error?: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(`${cfg.url}${agentPath}`, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${cfg.secret}`,
      },
    });
    const text = await res.text();
    let parsed: T | null = null;
    try {
      parsed = text ? (JSON.parse(text) as T) : null;
    } catch {
      parsed = null;
    }
    if (!res.ok || parsed === null) {
      return {
        ok: false,
        status: res.status,
        data: null,
        error: (parsed as any)?.error || `VPS agent returned HTTP ${res.status} on ${agentPath}.`,
      };
    }
    return { ok: true, status: res.status, data: parsed };
  } catch (err: any) {
    return {
      ok: false,
      status: null,
      data: null,
      error: err?.name === 'AbortError' ? `VPS agent timeout on ${agentPath}.` : 'Unable to reach VPS monitoring agent.',
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function probeVpsAgentReadOnly(force = false): Promise<VpsAgentProbeResult> {
  const cfg = getVpsAgentConfig();
  const nowIso = new Date().toISOString();

  if (!cfg.configured) {
    return {
      configured: false,
      healthOk: false,
      healthStatus: null,
      metricsOk: false,
      metricsStatus: null,
      isTemporaryQuickTunnel: false,
      readOnly: true,
      checkedAt: nowIso,
      error: 'VPS_AGENT_URL or VPS_AGENT_SECRET is not configured.',
    };
  }

  if (!force && cachedProbe && Date.now() < cachedProbe.expiresAt) {
    return cachedProbe.value;
  }

  const [healthRes, metricsRes] = await Promise.all([
    fetchAgentJson<RawAgentHealth>(cfg, '/health'),
    fetchAgentJson<RawAgentMetrics>(cfg, '/metrics'),
  ]);

  const healthValid = Boolean(healthRes.ok && healthRes.data?.ok !== false);
  const metricsValid = Boolean(metricsRes.ok && metricsRes.data);
  if (metricsValid && metricsRes.data) {
    recordMetricSample(metricsRes.data);
  }

  const result: VpsAgentProbeResult = {
    configured: true,
    healthOk: healthValid,
    healthStatus: healthRes.status,
    metricsOk: metricsValid,
    metricsStatus: metricsRes.status,
    isTemporaryQuickTunnel: cfg.isTemporaryQuickTunnel,
    readOnly: true,
    checkedAt: nowIso,
    error:
      healthValid && metricsValid
        ? null
        : healthRes.error ||
          metricsRes.error ||
          `Agent check failed (health=${healthRes.status ?? 'err'}, metrics=${metricsRes.status ?? 'err'})`,
  };

  cachedProbe = {
    value: result,
    expiresAt: Date.now() + (result.healthOk && result.metricsOk ? 30 * 1000 : 5 * 1000),
  };

  return result;
}

function respondAgentNotConfigured(
  req: SuperAdminRequest,
  res: Response,
  targetType: 'container' | 'service' | 'agent',
  targetId: string,
  action: string
) {
  recordAudit(req, {
    targetType,
    targetId,
    targetName: targetId,
    action,
    status: 'denied',
    message: 'VPS agent is not configured yet (VPS_AGENT_URL / VPS_AGENT_SECRET unset).',
  });

  return res.status(503).json({
    success: false,
    configured: false,
    connected: false,
    error: 'VPS backend agent is safely disabled until VPS_AGENT_URL and VPS_AGENT_SECRET are configured.',
  });
}

function respondReadOnlyBlocked(
  req: SuperAdminRequest,
  res: Response,
  targetType: 'container' | 'service' | 'agent',
  targetId: string,
  action: string
) {
  const message =
    'Read-only monitoring mode active: start, stop, restart, delete, and Docker control actions are disabled.';
  recordAudit(req, {
    targetType,
    targetId,
    targetName: targetId,
    action,
    status: 'denied',
    message,
  });

  return res.status(403).json({
    success: false,
    readOnly: true,
    error: message,
  });
}

function adaptMetricsPayload(raw: RawAgentMetrics) {
  recordMetricSample(raw);

  const cpuPercent = Number(raw.cpu?.percent ?? raw.cpu?.usagePercent ?? 0);
  const cpuCores = Number(raw.cpu?.limitCores ?? raw.cpu?.cores ?? 0);
  const memUsed = Number(raw.memory?.usedBytes ?? 0);
  const memTotal = Number(raw.memory?.limitBytes ?? raw.memory?.totalBytes ?? 0);
  const memPercent = Number(raw.memory?.percent ?? raw.memory?.usagePercent ?? 0);
  const diskUsed = Number(raw.disk?.usedBytes ?? 0);
  const diskTotal = Number(raw.disk?.totalBytes ?? 0);
  const diskAvailable = Number(raw.disk?.availableBytes ?? 0);
  const diskPercent = Number(raw.disk?.percent ?? raw.disk?.usagePercent ?? 0);

  return {
    cpu: {
      usagePercent: Number.isFinite(cpuPercent) ? cpuPercent : 0,
      cores: Number.isFinite(cpuCores) ? cpuCores : 0,
      loadAverage: null,
    },
    memory: {
      usedBytes: Number.isFinite(memUsed) ? memUsed : 0,
      totalBytes: Number.isFinite(memTotal) ? memTotal : 0,
      usagePercent: Number.isFinite(memPercent) ? memPercent : 0,
    },
    disk: {
      hostDiskAvailable: false,
      hostCapacityLabel: 'Host disk capacity: Unavailable',
      usedBytes: null,
      totalBytes: null,
      availableBytes: null,
      usagePercent: null,
      mountPoint: 'Container overlay filesystem',
      isContainerOverlay: true,
      filesystemLabel: 'Container-only overlay filesystem (not dedicated VPS disk capacity)',
      overlay: {
        usedBytes: Number.isFinite(diskUsed) ? diskUsed : 0,
        totalBytes: Number.isFinite(diskTotal) ? diskTotal : 0,
        availableBytes: Number.isFinite(diskAvailable) ? diskAvailable : 0,
        usagePercent: Number.isFinite(diskPercent) ? diskPercent : 0,
      },
    },
    uptimeSeconds: Number.isFinite(Number(raw.uptimeSeconds)) ? Number(raw.uptimeSeconds) : 0,
    docker: {
      status: 'unavailable' as const,
      engineVersion: raw.nodeVersion ? `Read-Only (${raw.nodeVersion})` : 'Read-Only Agent',
      runningContainers: null,
      stoppedContainers: null,
      totalContainers: null,
    },
    network: {
      rxBytesTotal: null,
      txBytesTotal: null,
      rxBytesPerSec: null,
      txBytesPerSec: null,
      interfaceName: 'Not reported by read-only agent',
    },
    history: [...metricHistoryBuffer],
    collectedAt: raw.timestamp || new Date().toISOString(),
    readOnly: true,
  };
}

function mapPm2StatusToServiceState(
  pm2Status?: string
): 'active' | 'inactive' | 'restarting' | 'degraded' | 'unknown' {
  const s = (pm2Status || '').trim().toLowerCase();
  if (s === 'online') return 'active';
  if (s === 'stopped') return 'inactive';
  if (s === 'launching') return 'restarting';
  if (s === 'errored') return 'degraded';
  return 'unknown';
}

function matchAllowlistedServiceKey(name: string):
  | 'anivault-api'
  | 'anivexa-api'
  | 'anivault-tunnel'
  | 'anivexa-tunnel'
  | null {
  const n = name.trim().toLowerCase();
  const isTunnel = n.includes('tunnel') || n.includes('cloudflared');
  if (n.includes('anivault')) return isTunnel ? 'anivault-tunnel' : 'anivault-api';
  if (n.includes('anivexa')) return isTunnel ? 'anivexa-tunnel' : 'anivexa-api';
  return null;
}

function adaptPm2Services(raw: RawAgentMetrics) {
  const pm2List = Array.isArray(raw.pm2) ? raw.pm2 : [];
  const serviceMeta: Array<{
    key: 'anivault-api' | 'anivexa-api' | 'anivault-tunnel' | 'anivexa-tunnel';
    label: string;
    category: 'API Service' | 'Cloudflare Tunnel';
  }> = [
    { key: 'anivault-api', label: 'Anivault API', category: 'API Service' },
    { key: 'anivexa-api', label: 'Anivexa API', category: 'API Service' },
    { key: 'anivault-tunnel', label: 'Anivault Cloudflare Tunnel', category: 'Cloudflare Tunnel' },
    { key: 'anivexa-tunnel', label: 'Anivexa Cloudflare Tunnel', category: 'Cloudflare Tunnel' },
  ];

  const matched = new Map<string, RawAgentPm2Item>();
  for (const proc of pm2List) {
    if (!proc?.name) continue;
    const key = matchAllowlistedServiceKey(proc.name);
    if (key && !matched.has(key)) {
      matched.set(key, proc);
    }
  }

  return serviceMeta.map((meta) => {
    const hit = matched.get(meta.key);
    return {
      key: meta.key,
      label: meta.label,
      category: meta.category,
      status: hit ? mapPm2StatusToServiceState(hit.status) : ('unknown' as const),
      supportedActions: [] as Array<'start' | 'stop' | 'restart'>,
      lastCheckedAt: raw.timestamp || new Date().toISOString(),
    };
  });
}

/**
 * Protected VPS & Docker Manager proxy router.
 * All routes here MUST run behind `requireSuperAdmin`.
 */
export const vpsProxyRouter = Router();

vpsProxyRouter.get('/status', async (req: SuperAdminRequest, res: Response) => {
  const cfg = getVpsAgentConfig();
  if (!cfg.configured) {
    return respondAgentNotConfigured(req, res, 'agent', 'status', 'GET');
  }

  const [healthRes, metricsRes] = await Promise.all([
    fetchAgentJson<RawAgentHealth>(cfg, '/health'),
    fetchAgentJson<RawAgentMetrics>(cfg, '/metrics'),
  ]);

  const healthOk = Boolean(healthRes.ok && healthRes.data?.ok !== false);
  const metricsOk = Boolean(metricsRes.ok && metricsRes.data);

  if (!healthOk || !metricsOk) {
    return res.status(502).json({
      success: false,
      configured: true,
      connected: false,
      readOnly: true,
      temporaryTunnel: cfg.isTemporaryQuickTunnel,
      error: healthRes.error || metricsRes.error || 'VPS monitoring agent verification failed.',
    });
  }

  if (metricsRes.data) {
    recordMetricSample(metricsRes.data);
  }

  return res.json({
    success: true,
    data: {
      configured: true,
      connected: true,
      readOnly: true,
      temporaryTunnel: cfg.isTemporaryQuickTunnel,
      agentVersion: metricsRes.data?.nodeVersion
        ? `Read-Only (${metricsRes.data.nodeVersion})`
        : 'Read-Only',
      hostname: healthRes.data?.service || 'anova-monitor-agent',
      os: 'Container Runtime (Read-Only Telemetry)',
      dockerAvailable: false,
      lastHeartbeatAt: metricsRes.data?.timestamp || new Date().toISOString(),
      message: cfg.isTemporaryQuickTunnel
        ? 'Connected in read-only mode via temporary Cloudflare Quick Tunnel (non-production URL).'
        : 'Connected in read-only monitoring mode.',
    },
  });
});

vpsProxyRouter.get('/agent/check', async (req: SuperAdminRequest, res: Response) => {
  const cfg = getVpsAgentConfig();
  if (!cfg.configured) {
    return respondAgentNotConfigured(req, res, 'agent', 'agent/check', 'GET');
  }

  const probe = await probeVpsAgentReadOnly(true);
  if (!probe.healthOk || !probe.metricsOk) {
    return res.status(502).json({
      success: false,
      configured: true,
      connected: false,
      readOnly: true,
      error: probe.error || 'VPS monitoring agent unreachable.',
    });
  }

  return res.json({
    success: true,
    data: {
      configured: true,
      connected: true,
      readOnly: true,
      temporaryTunnel: probe.isTemporaryQuickTunnel,
      lastHeartbeatAt: probe.checkedAt,
    },
  });
});

vpsProxyRouter.get('/metrics', async (req: SuperAdminRequest, res: Response) => {
  const cfg = getVpsAgentConfig();
  if (!cfg.configured) {
    return respondAgentNotConfigured(req, res, 'agent', 'metrics', 'GET');
  }

  const metricsRes = await fetchAgentJson<RawAgentMetrics>(cfg, '/metrics');
  if (!metricsRes.ok || !metricsRes.data) {
    return res.status(502).json({
      success: false,
      configured: true,
      connected: false,
      error: metricsRes.error || 'Unable to fetch /metrics from VPS monitoring agent.',
    });
  }

  return res.json({
    success: true,
    readOnly: true,
    data: adaptMetricsPayload(metricsRes.data),
  });
});

vpsProxyRouter.get('/services', async (req: SuperAdminRequest, res: Response) => {
  const cfg = getVpsAgentConfig();
  if (!cfg.configured) {
    return respondAgentNotConfigured(req, res, 'service', 'services', 'GET');
  }

  const metricsRes = await fetchAgentJson<RawAgentMetrics>(cfg, '/metrics');
  if (!metricsRes.ok || !metricsRes.data) {
    return res.status(502).json({
      success: false,
      configured: true,
      connected: false,
      error: metricsRes.error || 'Unable to fetch service telemetry from VPS monitoring agent.',
    });
  }

  return res.json({
    success: true,
    readOnly: true,
    data: adaptPm2Services(metricsRes.data),
  });
});

vpsProxyRouter.post('/services/:action(start|stop|restart)', (req: SuperAdminRequest, res: Response) => {
  const action = (req.params.action || '').trim().toLowerCase();
  const serviceKey = String(req.body?.serviceKey || req.body?.service || '').trim();

  if (!ALLOWLISTED_ACTIONS.has(action) || !ALLOWLISTED_SERVICES.has(serviceKey)) {
    return res.status(400).json({
      success: false,
      error: 'Service key or lifecycle action is not allowlisted.',
    });
  }

  return respondReadOnlyBlocked(req, res, 'service', serviceKey, action);
});

vpsProxyRouter.post('/services/:serviceKey/:action', (req: SuperAdminRequest, res: Response) => {
  const serviceKey = (req.params.serviceKey || '').trim();
  const action = (req.params.action || '').trim().toLowerCase();

  if (!ALLOWLISTED_SERVICES.has(serviceKey) || !ALLOWLISTED_ACTIONS.has(action)) {
    return res.status(400).json({
      success: false,
      error: 'Service key or lifecycle action is not allowlisted.',
    });
  }

  return respondReadOnlyBlocked(req, res, 'service', serviceKey, action);
});

vpsProxyRouter.get('/containers', (req: SuperAdminRequest, res: Response) => {
  const cfg = getVpsAgentConfig();
  if (!cfg.configured) {
    return respondAgentNotConfigured(req, res, 'container', 'containers', 'GET');
  }

  return res.json({
    success: true,
    readOnly: true,
    data: [],
  });
});

vpsProxyRouter.get('/containers/:id', (req: SuperAdminRequest, res: Response) => {
  const id = (req.params.id || '').trim();
  if (!SAFE_CONTAINER_ID_REGEX.test(id)) {
    return res.status(400).json({ success: false, error: 'Invalid container ID.' });
  }
  return respondReadOnlyBlocked(req, res, 'container', id, 'inspect');
});

vpsProxyRouter.get('/containers/:id/logs', (req: SuperAdminRequest, res: Response) => {
  const id = (req.params.id || '').trim();
  if (!SAFE_CONTAINER_ID_REGEX.test(id)) {
    return res.status(400).json({ success: false, error: 'Invalid container ID.' });
  }
  return respondReadOnlyBlocked(req, res, 'container', id, 'view_logs');
});

vpsProxyRouter.post('/containers/:id/:action', (req: SuperAdminRequest, res: Response) => {
  const id = (req.params.id || '').trim();
  const action = (req.params.action || '').trim().toLowerCase();
  if (!SAFE_CONTAINER_ID_REGEX.test(id) || !ALLOWLISTED_ACTIONS.has(action)) {
    return res.status(400).json({ success: false, error: 'Invalid container ID or action.' });
  }
  return respondReadOnlyBlocked(req, res, 'container', id, action);
});

vpsProxyRouter.all('/docker/*', (req: SuperAdminRequest, res: Response) => {
  return respondReadOnlyBlocked(req, res, 'container', req.path, req.method);
});

vpsProxyRouter.get('/audit-logs', (req: SuperAdminRequest, res: Response) => {
  const cfg = getVpsAgentConfig();
  if (!cfg.configured) {
    return res.status(503).json({
      success: false,
      configured: false,
      connected: false,
      data: serverAuditBuffer,
      error: 'VPS backend agent is not configured yet.',
    });
  }
  return res.json({
    success: true,
    readOnly: true,
    data: serverAuditBuffer,
  });
});

vpsProxyRouter.use((_req: SuperAdminRequest, res: Response) => {
  return res.status(404).json({
    success: false,
    error: 'Unknown VPS management endpoint.',
  });
});
