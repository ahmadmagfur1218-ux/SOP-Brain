import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {
  dispatchMultiChannelNotification,
  isValidEmailAddress,
  normalizePhoneToWhatsApp,
  sanitizeHeaderValue,
  type CalendarEventInput,
  type DispatchNotificationResponse,
  type DispatchRecipientInput,
  type RecipientDispatchResult,
} from './notificationDispatcher.ts';

export type ScheduledReminderSourceType = 'MEETING' | 'ASSET_MAINTENANCE' | 'SOP' | 'MANUAL';
export type ScheduledReminderCategory = 'maintenance' | 'meeting' | 'sop_review' | 'general';
export type ScheduledReminderPriority = 'normal' | 'warning' | 'urgent';
export type ScheduledReminderStatus =
  | 'pending'
  | 'processing'
  | 'sent'
  | 'partial'
  | 'manual_fallback'
  | 'failed'
  | 'cancelled';

export interface ScheduledReminderJob {
  id: string;
  sourceType: ScheduledReminderSourceType;
  sourceId: string;
  sourceLabel: string;
  category: ScheduledReminderCategory;
  priority: ScheduledReminderPriority;
  subject: string;
  message: string;
  scheduledAtIso: string;
  scheduledAtMs: number;
  leadLabel: string;
  channels: {
    email: boolean;
    whatsapp: boolean;
  };
  recipients: DispatchRecipientInput[];
  calendarEvent?: CalendarEventInput;
  createdByUid: string;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
  status: ScheduledReminderStatus;
  lastRunAt?: string;
  lastSummary?: DispatchNotificationResponse['summary'];
  lastResults?: RecipientDispatchResult[];
  icsAttached?: boolean;
  errorDetail?: string;
}

export interface CreateScheduledReminderInput {
  sourceType?: ScheduledReminderSourceType;
  sourceId?: string;
  sourceLabel?: string;
  category?: ScheduledReminderCategory;
  priority?: ScheduledReminderPriority;
  subject: string;
  message: string;
  scheduledAtIso: string;
  leadLabel?: string;
  channels: {
    email: boolean;
    whatsapp: boolean;
  };
  recipients: DispatchRecipientInput[];
  calendarEvent?: CalendarEventInput;
  createdByUid: string;
  createdByName: string;
  replaceExistingForSource?: boolean;
}

interface SchedulerStoreFile {
  version: number;
  updatedAt: string;
  jobs: ScheduledReminderJob[];
}

const MAX_STORED_JOBS = 500;
const TICK_INTERVAL_MS = 60_000;

let schedulerTimer: NodeJS.Timeout | null = null;
let initialBootTimer: NodeJS.Timeout | null = null;
let isTickRunning = false;
let lastTickAt: string | null = null;

function resolveDataDir(): string {
  const configured = (process.env.DATA_DIR || '').trim();
  const baseDir = configured ? path.resolve(configured) : path.resolve(process.cwd(), 'data');
  if (!fs.existsSync(baseDir)) {
    fs.mkdirSync(baseDir, { recursive: true });
  }
  return baseDir;
}

function getStoreFilePath(): string {
  const dataDir = resolveDataDir();
  const target = path.resolve(dataDir, 'scheduled-reminders.json');
  if (!target.startsWith(`${dataDir}${path.sep}`) && target !== path.join(dataDir, 'scheduled-reminders.json')) {
    throw new Error('Invalid scheduler store path.');
  }
  return target;
}

function loadStore(): SchedulerStoreFile {
  const filePath = getStoreFilePath();
  if (!fs.existsSync(filePath)) {
    return { version: 1, updatedAt: new Date().toISOString(), jobs: [] };
  }
  try {
    const raw = fs.readFileSync(filePath, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<SchedulerStoreFile>;
    const jobs = Array.isArray(parsed.jobs) ? parsed.jobs : [];
    return {
      version: 1,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
      jobs,
    };
  } catch {
    return { version: 1, updatedAt: new Date().toISOString(), jobs: [] };
  }
}

function saveStore(store: SchedulerStoreFile): void {
  const filePath = getStoreFilePath();
  const trimmedJobs = store.jobs
    .slice()
    .sort((a, b) => b.scheduledAtMs - a.scheduledAtMs)
    .slice(0, MAX_STORED_JOBS);

  const payload: SchedulerStoreFile = {
    version: 1,
    updatedAt: new Date().toISOString(),
    jobs: trimmedJobs,
  };

  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), 'utf-8');
  fs.renameSync(tmpPath, filePath);
}

function normalizeCalendarEvent(raw?: CalendarEventInput): CalendarEventInput | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const start = new Date(String(raw.startIso || ''));
  if (Number.isNaN(start.getTime())) return undefined;
  const end = raw.endIso ? new Date(String(raw.endIso)) : null;
  return {
    title: sanitizeHeaderValue(raw.title || 'Undangan Rapat', 200),
    startIso: start.toISOString(),
    endIso: end && !Number.isNaN(end.getTime()) ? end.toISOString() : undefined,
    location: sanitizeHeaderValue(raw.location || '', 240),
    description: String(raw.description || '').trim().slice(0, 1500),
    organizerName: sanitizeHeaderValue(raw.organizerName || '', 120),
  };
}

export function listScheduledReminders(opts?: {
  status?: ScheduledReminderStatus | 'all';
}): ScheduledReminderJob[] {
  const store = loadStore();
  const statusFilter = opts?.status || 'all';
  return store.jobs
    .filter((j) => (statusFilter === 'all' ? true : j.status === statusFilter))
    .sort((a, b) => {
      // Pending jobs sorted soonest first; historical jobs sorted newest first
      if (a.status === 'pending' && b.status !== 'pending') return -1;
      if (b.status === 'pending' && a.status !== 'pending') return 1;
      if (a.status === 'pending' && b.status === 'pending') {
        return a.scheduledAtMs - b.scheduledAtMs;
      }
      return b.scheduledAtMs - a.scheduledAtMs;
    });
}

export function getScheduledReminderById(id: string): ScheduledReminderJob | null {
  const cleanId = String(id || '').trim();
  if (!cleanId) return null;
  const store = loadStore();
  return store.jobs.find((j) => j.id === cleanId) || null;
}

export function createScheduledReminder(input: CreateScheduledReminderInput): ScheduledReminderJob {
  const allowedSources = new Set<ScheduledReminderSourceType>([
    'MEETING',
    'ASSET_MAINTENANCE',
    'SOP',
    'MANUAL',
  ]);
  const allowedCategories = new Set<ScheduledReminderCategory>([
    'maintenance',
    'meeting',
    'sop_review',
    'general',
  ]);
  const allowedPriorities = new Set<ScheduledReminderPriority>(['normal', 'warning', 'urgent']);

  const subject = sanitizeHeaderValue(input.subject || '', 200);
  const message = String(input.message || '').trim().slice(0, 4000);
  if (!subject || !message) {
    throw new Error('Judul dan pesan pengingat terjadwal wajib diisi.');
  }

  const scheduledDate = new Date(String(input.scheduledAtIso || ''));
  if (Number.isNaN(scheduledDate.getTime())) {
    throw new Error('Waktu jadwal pengiriman tidak valid.');
  }

  const emailEnabled = Boolean(input.channels?.email);
  const whatsappEnabled = Boolean(input.channels?.whatsapp);
  if (!emailEnabled && !whatsappEnabled) {
    throw new Error('Aktifkan minimal satu kanal pengiriman otomatis (Email atau WhatsApp).');
  }

  const rawRecipients = Array.isArray(input.recipients) ? input.recipients.slice(0, 50) : [];
  const cleanedRecipients: DispatchRecipientInput[] = rawRecipients
    .map((r) => ({
      uid: String(r?.uid || '').trim().slice(0, 128),
      name: sanitizeHeaderValue(r?.name || 'Penerima', 120) || 'Penerima',
      email: isValidEmailAddress(r?.email || '') ? String(r.email).trim().slice(0, 254) : '',
      phone: normalizePhoneToWhatsApp(r?.phone || '') || String(r?.phone || '').trim().slice(0, 40),
      erpCode: sanitizeHeaderValue(r?.erpCode || '', 60),
    }))
    .filter((r) => Boolean(r.email || normalizePhoneToWhatsApp(r.phone || '') || r.name));

  if (cleanedRecipients.length === 0) {
    throw new Error('Minimal satu penerima valid wajib diisi untuk jadwal otomatis.');
  }

  const sourceType: ScheduledReminderSourceType =
    input.sourceType && allowedSources.has(input.sourceType) ? input.sourceType : 'MANUAL';
  const category: ScheduledReminderCategory =
    input.category && allowedCategories.has(input.category) ? input.category : 'general';
  const priority: ScheduledReminderPriority =
    input.priority && allowedPriorities.has(input.priority) ? input.priority : 'normal';
  const sourceId = sanitizeHeaderValue(input.sourceId || '', 128);
  const sourceLabel = sanitizeHeaderValue(input.sourceLabel || '', 200);
  const leadLabel = sanitizeHeaderValue(input.leadLabel || 'Jadwal Otomatis', 80);

  const nowIso = new Date().toISOString();
  const job: ScheduledReminderJob = {
    id: `sch_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
    sourceType,
    sourceId,
    sourceLabel,
    category,
    priority,
    subject,
    message,
    scheduledAtIso: scheduledDate.toISOString(),
    scheduledAtMs: scheduledDate.getTime(),
    leadLabel,
    channels: {
      email: emailEnabled,
      whatsapp: whatsappEnabled,
    },
    recipients: cleanedRecipients,
    calendarEvent: normalizeCalendarEvent(input.calendarEvent),
    createdByUid: sanitizeHeaderValue(input.createdByUid || '', 128),
    createdByName: sanitizeHeaderValue(input.createdByName || 'Administrator', 120),
    createdAt: nowIso,
    updatedAt: nowIso,
    status: 'pending',
  };

  const store = loadStore();

  // Deduplicate: when rescheduling an edited Meeting/Maintenance reminder with same source+leadLabel
  if (input.replaceExistingForSource && sourceId) {
    store.jobs = store.jobs.filter(
      (existing) =>
        !(
          existing.status === 'pending' &&
          existing.sourceType === sourceType &&
          existing.sourceId === sourceId &&
          existing.leadLabel === leadLabel
        )
    );
  }

  store.jobs.unshift(job);
  saveStore(store);
  return job;
}

export function cancelScheduledReminder(id: string): ScheduledReminderJob | null {
  const cleanId = String(id || '').trim();
  if (!cleanId) return null;
  const store = loadStore();
  const target = store.jobs.find((j) => j.id === cleanId);
  if (!target) return null;
  target.status = 'cancelled';
  target.updatedAt = new Date().toISOString();
  saveStore(store);
  return target;
}

export function deleteScheduledReminder(id: string): boolean {
  const cleanId = String(id || '').trim();
  if (!cleanId) return false;
  const store = loadStore();
  const before = store.jobs.length;
  store.jobs = store.jobs.filter((j) => j.id !== cleanId);
  if (store.jobs.length === before) return false;
  saveStore(store);
  return true;
}

function classifyOutcome(res: DispatchNotificationResponse): ScheduledReminderStatus {
  const totalSent = res.summary.emailSent + res.summary.whatsappSent;
  const totalFailed = res.summary.emailFailed + res.summary.whatsappFailed;
  const totalFallback = res.summary.emailFallback + res.summary.whatsappFallback;

  if (totalSent > 0 && totalFailed === 0 && totalFallback === 0) return 'sent';
  if (totalSent > 0) return 'partial';
  if (totalFallback > 0 && totalFailed === 0) return 'manual_fallback';
  return 'failed';
}

async function executeJobInternal(jobId: string): Promise<ScheduledReminderJob | null> {
  const storeBefore = loadStore();
  const job = storeBefore.jobs.find((j) => j.id === jobId);
  if (!job) return null;
  if (job.status === 'processing' || job.status === 'cancelled') {
    return job;
  }

  // Mark processing & flush atomically BEFORE calling external gateways (anti-duplicate guard)
  job.status = 'processing';
  job.updatedAt = new Date().toISOString();
  saveStore(storeBefore);

  try {
    const dispatchRes = await dispatchMultiChannelNotification({
      category: job.category,
      priority: job.priority,
      subject: job.subject,
      message: job.message,
      channels: job.channels,
      recipients: job.recipients,
      senderName: job.createdByName || 'NARA AI Scheduler',
      calendarEvent: job.calendarEvent,
    });

    const storeAfter = loadStore();
    const updated = storeAfter.jobs.find((j) => j.id === jobId);
    if (!updated) return null;
    updated.status = classifyOutcome(dispatchRes);
    updated.lastRunAt = dispatchRes.dispatchedAt;
    updated.lastSummary = dispatchRes.summary;
    updated.lastResults = dispatchRes.results;
    updated.icsAttached = dispatchRes.icsAttached;
    updated.errorDetail = undefined;
    updated.updatedAt = new Date().toISOString();
    saveStore(storeAfter);
    return updated;
  } catch (err) {
    const storeErr = loadStore();
    const failed = storeErr.jobs.find((j) => j.id === jobId);
    if (!failed) return null;
    failed.status = 'failed';
    failed.lastRunAt = new Date().toISOString();
    failed.errorDetail =
      err instanceof Error ? err.message.slice(0, 300) : 'Gagal mengeksekusi jadwal notifikasi.';
    failed.updatedAt = new Date().toISOString();
    saveStore(storeErr);
    return failed;
  }
}

export async function runScheduledReminderNow(jobId: string): Promise<ScheduledReminderJob | null> {
  const existing = getScheduledReminderById(jobId);
  if (!existing) return null;
  return executeJobInternal(existing.id);
}

export async function processDueScheduledReminders(): Promise<{
  checked: number;
  executed: number;
}> {
  if (isTickRunning) return { checked: 0, executed: 0 };
  isTickRunning = true;
  lastTickAt = new Date().toISOString();
  let executed = 0;

  try {
    const store = loadStore();
    const nowMs = Date.now();
    const dueIds = store.jobs
      .filter((j) => j.status === 'pending' && j.scheduledAtMs <= nowMs)
      .sort((a, b) => a.scheduledAtMs - b.scheduledAtMs)
      .slice(0, 10)
      .map((j) => j.id);

    for (const id of dueIds) {
      await executeJobInternal(id);
      executed += 1;
    }

    return { checked: store.jobs.length, executed };
  } catch (err) {
    console.error('[NotificationScheduler] Tick failed:', err);
    return { checked: 0, executed };
  } finally {
    isTickRunning = false;
  }
}

export function getSchedulerStats(): {
  active: boolean;
  pendingCount: number;
  totalCount: number;
  lastTickAt: string | null;
} {
  const store = loadStore();
  const pendingCount = store.jobs.filter((j) => j.status === 'pending').length;
  return {
    active: Boolean(schedulerTimer),
    pendingCount,
    totalCount: store.jobs.length,
    lastTickAt,
  };
}

export function startNotificationScheduler(): void {
  if (schedulerTimer) return;
  // Run first check 5 seconds after boot so startup stays instant
  initialBootTimer = setTimeout(() => {
    void processDueScheduledReminders();
  }, 5_000);
  if (initialBootTimer.unref) initialBootTimer.unref();

  schedulerTimer = setInterval(() => {
    void processDueScheduledReminders();
  }, TICK_INTERVAL_MS);
  if (schedulerTimer.unref) schedulerTimer.unref();
}
