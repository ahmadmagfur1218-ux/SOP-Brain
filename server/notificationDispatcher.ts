import nodemailer from 'nodemailer';

export type EmailProviderType = 'smtp' | 'resend' | 'none';
export type WhatsappProviderType = 'fonnte' | 'meta' | 'none';

export interface CalendarEventInput {
  title: string;
  startIso: string;
  endIso?: string;
  location?: string;
  description?: string;
  organizerName?: string;
}

export interface NotificationGatewayStatus {
  emailConfigured: boolean;
  emailProvider: EmailProviderType;
  emailFromPreview: string;
  smtpHostPreview?: string;
  smtpPort?: number;
  whatsappConfigured: boolean;
  whatsappProvider: WhatsappProviderType;
  whatsappDelayMs?: number;
  schedulerActive?: boolean;
  pendingSchedulesCount?: number;
  envChecklist?: {
    smtpHost: boolean;
    smtpUser: boolean;
    smtpPass: boolean;
    resendApiKey: boolean;
    fonnteToken: boolean;
    metaToken: boolean;
    metaPhoneId: boolean;
  };
}

export interface DispatchRecipientInput {
  uid?: string;
  name: string;
  email?: string;
  phone?: string;
  erpCode?: string;
}

export interface DispatchNotificationRequest {
  category: 'maintenance' | 'meeting' | 'sop_review' | 'general';
  priority?: 'normal' | 'warning' | 'urgent';
  subject: string;
  message: string;
  channels: {
    email: boolean;
    whatsapp: boolean;
  };
  recipients: DispatchRecipientInput[];
  senderName: string;
  calendarEvent?: CalendarEventInput;
}

export type ChannelDeliveryResultStatus =
  | 'not_requested'
  | 'sent'
  | 'failed'
  | 'manual_fallback'
  | 'missing_contact';

export interface RecipientDispatchResult {
  uid: string;
  name: string;
  erpCode: string;
  email: string;
  phoneNormalized: string;
  emailStatus: ChannelDeliveryResultStatus;
  emailDetail: string;
  whatsappStatus: ChannelDeliveryResultStatus;
  whatsappDetail: string;
  mailtoLink: string;
  whatsappWebLink: string;
}

export interface DispatchNotificationResponse {
  gatewayStatus: NotificationGatewayStatus;
  results: RecipientDispatchResult[];
  icsAttached: boolean;
  summary: {
    totalRecipients: number;
    emailSent: number;
    emailFallback: number;
    emailFailed: number;
    whatsappSent: number;
    whatsappFallback: number;
    whatsappFailed: number;
  };
  dispatchedAt: string;
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function sanitizeHeaderValue(raw: string, maxLen = 200): string {
  return String(raw || '')
    .replace(/[\r\n\u0000-\u001F\u007F]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

export function isValidEmailAddress(raw: string): boolean {
  const trimmed = String(raw || '').trim();
  if (!trimmed || trimmed.length > 254 || /[\r\n]/.test(trimmed)) return false;
  return EMAIL_REGEX.test(trimmed);
}

/**
 * Normalizes Indonesian / international phone numbers to digits-only international format
 * suitable for WhatsApp APIs & wa.me links (e.g., "0812-3456-7890" -> "6281234567890").
 */
export function normalizePhoneToWhatsApp(raw: string): string {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return '';
  let normalized = digits;
  if (normalized.startsWith('00')) {
    normalized = normalized.slice(2);
  }
  if (normalized.startsWith('0')) {
    normalized = `62${normalized.slice(1)}`;
  } else if (normalized.startsWith('8') && normalized.length >= 9 && normalized.length <= 13) {
    normalized = `62${normalized}`;
  }
  if (normalized.length < 9 || normalized.length > 15) {
    return '';
  }
  return normalized;
}

function getWhatsAppDelayMs(): number {
  const raw = Number(process.env.WHATSAPP_SEND_DELAY_MS);
  if (!Number.isFinite(raw)) return 1200;
  return Math.max(0, Math.min(10_000, Math.round(raw)));
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function buildMailtoLink(email: string, subject: string, message: string): string {
  if (!isValidEmailAddress(email)) return '';
  const safeSubj = encodeURIComponent(subject.slice(0, 180));
  const safeBody = encodeURIComponent(message.slice(0, 1800));
  return `mailto:${encodeURIComponent(email)}?subject=${safeSubj}&body=${safeBody}`;
}

function buildWhatsAppWebLink(phoneNormalized: string, message: string): string {
  if (!phoneNormalized) return '';
  const safeText = encodeURIComponent(message.slice(0, 1800));
  return `https://wa.me/${phoneNormalized}?text=${safeText}`;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeIcsText(raw: string): string {
  return String(raw || '')
    .replace(/\\/g, '\\\\')
    .replace(/\r\n|\r|\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .trim();
}

function formatIcsUtcDate(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}` +
    `T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`
  );
}

/**
 * Generates an RFC-5545 compliant .ics calendar invitation attachment for Meeting emails.
 * Returns null if startIso is missing or invalid.
 */
export function buildIcsAttachment(event?: CalendarEventInput): string | null {
  if (!event || !event.startIso) return null;
  const start = new Date(event.startIso);
  if (Number.isNaN(start.getTime())) return null;

  let end = event.endIso ? new Date(event.endIso) : new Date(start.getTime() + 60 * 60_000);
  if (Number.isNaN(end.getTime()) || end.getTime() <= start.getTime()) {
    end = new Date(start.getTime() + 60 * 60_000);
  }

  const uid = `nara-meeting-${start.getTime()}-${Math.random().toString(36).slice(2, 8)}@nara-ai.local`;
  const summary = escapeIcsText(sanitizeHeaderValue(event.title || 'Undangan Rapat', 200));
  const location = escapeIcsText(sanitizeHeaderValue(event.location || '', 240));
  const description = escapeIcsText(String(event.description || '').slice(0, 1500));
  const organizerCn = escapeIcsText(sanitizeHeaderValue(event.organizerName || 'NARA AI', 120));

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//NARA AI//Meeting Scheduler//ID',
    'CALSCALE:GREGORIAN',
    'METHOD:REQUEST',
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `DTSTAMP:${formatIcsUtcDate(new Date())}`,
    `DTSTART:${formatIcsUtcDate(start)}`,
    `DTEND:${formatIcsUtcDate(end)}`,
    `SUMMARY:${summary}`,
    ...(location ? [`LOCATION:${location}`] : []),
    ...(description ? [`DESCRIPTION:${description}`] : []),
    `ORGANIZER;CN=${organizerCn}:mailto:no-reply@nara-ai.local`,
    'STATUS:CONFIRMED',
    'BEGIN:VALARM',
    'TRIGGER:-PT15M',
    'ACTION:DISPLAY',
    `DESCRIPTION:Pengingat: ${summary}`,
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ];

  return `${lines.join('\r\n')}\r\n`;
}

function getSmtpConfig() {
  const host = (process.env.SMTP_HOST || '').trim();
  const port = Number(process.env.SMTP_PORT) || 587;
  const secure =
    (process.env.SMTP_SECURE || '').trim().toLowerCase() === 'true' || port === 465;
  const user = (process.env.SMTP_USER || '').trim();
  const pass = process.env.SMTP_PASS || '';
  const from = sanitizeHeaderValue(
    process.env.SMTP_FROM || user || 'NARA AI Notification <no-reply@company.local>',
    200
  );
  return {
    configured: Boolean(host && user && pass),
    host,
    port,
    secure,
    user,
    pass,
    from,
  };
}

function getResendConfig() {
  const apiKey = (process.env.RESEND_API_KEY || '').trim();
  const from = sanitizeHeaderValue(
    process.env.SMTP_FROM || 'NARA AI Notification <onboarding@resend.dev>',
    200
  );
  return {
    configured: Boolean(apiKey),
    apiKey,
    from,
  };
}

function getWhatsAppConfig() {
  const providerRaw = (process.env.WHATSAPP_PROVIDER || '').trim().toLowerCase();
  const fonnteToken = (process.env.FONNTE_TOKEN || '').trim();
  const metaToken = (process.env.WHATSAPP_META_TOKEN || '').trim();
  const metaPhoneId = (process.env.WHATSAPP_META_PHONE_NUMBER_ID || '').trim();
  const validMetaPhoneId = /^[0-9]{5,30}$/.test(metaPhoneId) ? metaPhoneId : '';

  if (providerRaw === 'meta' && metaToken && validMetaPhoneId) {
    return {
      configured: true,
      provider: 'meta' as WhatsappProviderType,
      fonnteToken: '',
      metaToken,
      metaPhoneId: validMetaPhoneId,
    };
  }
  if (providerRaw === 'fonnte' && fonnteToken) {
    return {
      configured: true,
      provider: 'fonnte' as WhatsappProviderType,
      fonnteToken,
      metaToken: '',
      metaPhoneId: '',
    };
  }
  // Auto-detect if WHATSAPP_PROVIDER was left blank but token is set
  if (!providerRaw && fonnteToken) {
    return {
      configured: true,
      provider: 'fonnte' as WhatsappProviderType,
      fonnteToken,
      metaToken: '',
      metaPhoneId: '',
    };
  }
  if (!providerRaw && metaToken && validMetaPhoneId) {
    return {
      configured: true,
      provider: 'meta' as WhatsappProviderType,
      fonnteToken: '',
      metaToken,
      metaPhoneId: validMetaPhoneId,
    };
  }

  return {
    configured: false,
    provider: 'none' as WhatsappProviderType,
    fonnteToken: '',
    metaToken: '',
    metaPhoneId: '',
  };
}

export function getNotificationGatewayStatus(extra?: {
  schedulerActive?: boolean;
  pendingSchedulesCount?: number;
}): NotificationGatewayStatus {
  const smtp = getSmtpConfig();
  const resend = getResendConfig();
  const wa = getWhatsAppConfig();

  let emailProvider: EmailProviderType = 'none';
  let emailFromPreview = '';
  if (smtp.configured) {
    emailProvider = 'smtp';
    emailFromPreview = smtp.from;
  } else if (resend.configured) {
    emailProvider = 'resend';
    emailFromPreview = resend.from;
  }

  return {
    emailConfigured: emailProvider !== 'none',
    emailProvider,
    emailFromPreview,
    smtpHostPreview: smtp.host || '',
    smtpPort: smtp.port,
    whatsappConfigured: wa.configured,
    whatsappProvider: wa.provider,
    whatsappDelayMs: getWhatsAppDelayMs(),
    schedulerActive: extra?.schedulerActive,
    pendingSchedulesCount: extra?.pendingSchedulesCount,
    envChecklist: {
      smtpHost: Boolean(smtp.host),
      smtpUser: Boolean(smtp.user),
      smtpPass: Boolean(smtp.pass),
      resendApiKey: Boolean(resend.apiKey),
      fonnteToken: Boolean((process.env.FONNTE_TOKEN || '').trim()),
      metaToken: Boolean((process.env.WHATSAPP_META_TOKEN || '').trim()),
      metaPhoneId: /^[0-9]{5,30}$/.test((process.env.WHATSAPP_META_PHONE_NUMBER_ID || '').trim()),
    },
  };
}

function buildEmailHtml(params: {
  subject: string;
  message: string;
  recipientName: string;
  senderName: string;
  category: string;
  priority: string;
  hasIcs?: boolean;
}): string {
  const badgeColor =
    params.priority === 'urgent'
      ? '#EF4444'
      : params.priority === 'warning'
        ? '#F59E0B'
        : '#FFC81F';
  const badgeText =
    params.category === 'maintenance'
      ? 'PENGINGAT ASET & MAINTENANCE'
      : params.category === 'meeting'
        ? 'UNDANGAN & PENGINGAT MEETING'
        : params.category === 'sop_review'
          ? 'PENGINGAT REVIEW SOP'
          : 'NOTIFIKASI SISTEM';

  const messageHtml = escapeHtml(params.message).replace(/\n/g, '<br />');
  const icsNote = params.hasIcs
    ? '<p style="margin:0 0 12px;font-size:12px;color:#0F766E;background:#F0FDFA;border:1px solid #99F6E4;border-radius:6px;padding:8px 12px;">Lampiran kalender <strong>invite.ics</strong> tersedia pada email ini agar jadwal rapat dapat langsung ditambahkan ke Google Calendar / Outlook.</p>'
    : '';

  return [
    '<div style="font-family:Arial,Helvetica,sans-serif;background:#F5F6F8;padding:24px;color:#18181B;">',
    '  <div style="max-width:600px;margin:0 auto;background:#FFFFFF;border:1px solid #E1E4EA;border-radius:12px;overflow:hidden;">',
    '    <div style="background:#131316;padding:20px 24px;border-bottom:3px solid ' + badgeColor + ';">',
    '      <div style="font-size:11px;font-weight:700;letter-spacing:1px;color:' + badgeColor + ';text-transform:uppercase;">' + badgeText + '</div>',
    '      <h2 style="margin:6px 0 0;font-size:18px;color:#F4F4F5;line-height:1.35;">' + escapeHtml(params.subject) + '</h2>',
    '    </div>',
    '    <div style="padding:24px;font-size:14px;line-height:1.65;color:#18181B;">',
    '      <p style="margin:0 0 14px;">Yth. <strong>' + escapeHtml(params.recipientName || 'Bapak/Ibu') + '</strong>,</p>',
    '      <div style="background:#F8F9FB;border:1px solid #E1E4EA;border-radius:8px;padding:16px;margin:0 0 16px;">' + messageHtml + '</div>',
    icsNote,
    '      <p style="margin:0;font-size:12px;color:#6B7280;">Dikirim melalui NARA AI oleh ' + escapeHtml(params.senderName || 'Administrator') + '.</p>',
    '    </div>',
    '  </div>',
    '</div>',
  ].join('\n');
}

async function sendSingleEmail(params: {
  to: string;
  recipientName: string;
  subject: string;
  message: string;
  senderName: string;
  category: string;
  priority: string;
  icsContent?: string | null;
}): Promise<{ status: ChannelDeliveryResultStatus; detail: string }> {
  const smtp = getSmtpConfig();
  const resend = getResendConfig();

  const html = buildEmailHtml({
    subject: params.subject,
    message: params.message,
    recipientName: params.recipientName,
    senderName: params.senderName,
    category: params.category,
    priority: params.priority,
    hasIcs: Boolean(params.icsContent),
  });

  if (smtp.configured) {
    try {
      const transporter = nodemailer.createTransport({
        host: smtp.host,
        port: smtp.port,
        secure: smtp.secure,
        auth: {
          user: smtp.user,
          pass: smtp.pass,
        },
        connectionTimeout: 10000,
        greetingTimeout: 10000,
        socketTimeout: 15000,
      });

      const attachments = params.icsContent
        ? [
            {
              filename: 'invite.ics',
              content: params.icsContent,
              contentType: 'text/calendar; charset=utf-8; method=REQUEST',
            },
          ]
        : undefined;

      await transporter.sendMail({
        from: smtp.from,
        to: params.to,
        subject: params.subject,
        text: `Yth. ${params.recipientName || 'Bapak/Ibu'},\n\n${params.message}\n\nDikirim oleh ${params.senderName} via NARA AI.`,
        html,
        attachments,
      });

      return {
        status: 'sent',
        detail: params.icsContent
          ? 'Terkirim via SMTP server (beserta undangan kalender .ics).'
          : 'Terkirim via SMTP server.',
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal mengirim via SMTP.';
      return { status: 'failed', detail: `SMTP gagal: ${msg.slice(0, 180)}` };
    }
  }

  if (resend.configured) {
    try {
      const resendBody: Record<string, unknown> = {
        from: resend.from,
        to: [params.to],
        subject: params.subject,
        html,
        text: `Yth. ${params.recipientName || 'Bapak/Ibu'},\n\n${params.message}`,
      };
      if (params.icsContent) {
        resendBody.attachments = [
          {
            filename: 'invite.ics',
            content: Buffer.from(params.icsContent, 'utf-8').toString('base64'),
          },
        ];
      }

      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resend.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(resendBody),
        signal: AbortSignal.timeout(12000),
      });

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        return {
          status: 'failed',
          detail: `Resend HTTP ${res.status}: ${errText.slice(0, 160)}`,
        };
      }
      return {
        status: 'sent',
        detail: params.icsContent
          ? 'Terkirim via Resend Email API (beserta undangan kalender .ics).'
          : 'Terkirim via Resend Email API.',
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal menghubungi Resend API.';
      return { status: 'failed', detail: `Resend gagal: ${msg.slice(0, 180)}` };
    }
  }

  return {
    status: 'manual_fallback',
    detail: 'Gateway Email (SMTP / Resend) belum diisi di .env server. Gunakan tombol Buka Email.',
  };
}

async function sendSingleWhatsApp(params: {
  phoneNormalized: string;
  recipientName: string;
  subject: string;
  message: string;
}): Promise<{ status: ChannelDeliveryResultStatus; detail: string }> {
  const wa = getWhatsAppConfig();
  const formattedText = `*${params.subject}*\n\nYth. ${params.recipientName || 'Bapak/Ibu'},\n${params.message}\n\n_Pengingat otomatis dari NARA AI_`;

  if (wa.provider === 'fonnte' && wa.fonnteToken) {
    try {
      const formBody = new URLSearchParams();
      formBody.set('target', params.phoneNormalized);
      formBody.set('message', formattedText);
      formBody.set('countryCode', '62');

      const res = await fetch('https://api.fonnte.com/send', {
        method: 'POST',
        headers: {
          Authorization: wa.fonnteToken,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: formBody.toString(),
        signal: AbortSignal.timeout(12000),
      });

      const body = (await res.json().catch(() => ({}))) as { status?: boolean; reason?: string };
      if (!res.ok || body.status === false) {
        return {
          status: 'failed',
          detail: `Fonnte gagal: ${String(body.reason || `HTTP ${res.status}`).slice(0, 160)}`,
        };
      }
      return { status: 'sent', detail: 'Terkirim via WhatsApp Gateway (Fonnte).' };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal menghubungi Fonnte API.';
      return { status: 'failed', detail: `Fonnte gagal: ${msg.slice(0, 180)}` };
    }
  }

  if (wa.provider === 'meta' && wa.metaToken && wa.metaPhoneId) {
    try {
      const endpoint = `https://graph.facebook.com/v20.0/${wa.metaPhoneId}/messages`;
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${wa.metaToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: params.phoneNormalized,
          type: 'text',
          text: {
            preview_url: false,
            body: formattedText.slice(0, 4000),
          },
        }),
        signal: AbortSignal.timeout(12000),
      });

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        return {
          status: 'failed',
          detail: `WhatsApp Cloud API HTTP ${res.status}: ${errText.slice(0, 160)}`,
        };
      }
      return { status: 'sent', detail: 'Terkirim via WhatsApp Cloud API (Meta).' };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal menghubungi Meta Graph API.';
      return { status: 'failed', detail: `WhatsApp Cloud gagal: ${msg.slice(0, 180)}` };
    }
  }

  return {
    status: 'manual_fallback',
    detail: 'Gateway WhatsApp belum diisi di .env server. Gunakan tombol Buka WhatsApp.',
  };
}

export async function dispatchMultiChannelNotification(
  input: DispatchNotificationRequest
): Promise<DispatchNotificationResponse> {
  const gatewayStatus = getNotificationGatewayStatus();
  const safeSubject = sanitizeHeaderValue(input.subject || '', 200);
  const safeMessage = String(input.message || '').trim().slice(0, 4000);
  const safePriority = input.priority || 'normal';
  const safeCategory = input.category || 'general';
  const safeSender = sanitizeHeaderValue(input.senderName || 'Administrator', 120);

  if (!safeSubject || !safeMessage) {
    throw new Error('Judul dan isi pesan notifikasi wajib diisi.');
  }

  const recipients = Array.isArray(input.recipients) ? input.recipients.slice(0, 50) : [];
  if (recipients.length === 0) {
    throw new Error('Minimal satu penerima notifikasi harus dipilih.');
  }

  const icsContent =
    input.channels.email && input.calendarEvent ? buildIcsAttachment(input.calendarEvent) : null;
  const waDelayMs = getWhatsAppDelayMs();
  let waApiCallsSent = 0;

  const results: RecipientDispatchResult[] = [];
  const summary = {
    totalRecipients: recipients.length,
    emailSent: 0,
    emailFallback: 0,
    emailFailed: 0,
    whatsappSent: 0,
    whatsappFallback: 0,
    whatsappFailed: 0,
  };

  for (const rec of recipients) {
    const cleanName = sanitizeHeaderValue(rec.name || 'Karyawan', 120) || 'Karyawan';
    const cleanEmail = String(rec.email || '').trim().slice(0, 254);
    const phoneNormalized = normalizePhoneToWhatsApp(rec.phone || '');
    const waText = `*${safeSubject}*\n\nYth. ${cleanName},\n${safeMessage}`;

    let emailStatus: ChannelDeliveryResultStatus = 'not_requested';
    let emailDetail = '';
    if (input.channels.email) {
      if (!isValidEmailAddress(cleanEmail)) {
        emailStatus = 'missing_contact';
        emailDetail = 'Alamat email penerima belum diisi atau tidak valid.';
      } else {
        const resEmail = await sendSingleEmail({
          to: cleanEmail,
          recipientName: cleanName,
          subject: safeSubject,
          message: safeMessage,
          senderName: safeSender,
          category: safeCategory,
          priority: safePriority,
          icsContent,
        });
        emailStatus = resEmail.status;
        emailDetail = resEmail.detail;
        if (emailStatus === 'sent') summary.emailSent += 1;
        else if (emailStatus === 'manual_fallback') summary.emailFallback += 1;
        else if (emailStatus === 'failed') summary.emailFailed += 1;
      }
    }

    let whatsappStatus: ChannelDeliveryResultStatus = 'not_requested';
    let whatsappDetail = '';
    if (input.channels.whatsapp) {
      if (!phoneNormalized) {
        whatsappStatus = 'missing_contact';
        whatsappDetail = 'Nomor HP/WhatsApp penerima belum diisi atau format tidak valid.';
      } else {
        // Gentle anti-spam pacing when firing multiple live WhatsApp gateway messages
        if (gatewayStatus.whatsappConfigured && waApiCallsSent > 0 && waDelayMs > 0) {
          await sleep(waDelayMs);
        }
        const resWa = await sendSingleWhatsApp({
          phoneNormalized,
          recipientName: cleanName,
          subject: safeSubject,
          message: safeMessage,
        });
        if (gatewayStatus.whatsappConfigured) {
          waApiCallsSent += 1;
        }
        whatsappStatus = resWa.status;
        whatsappDetail = resWa.detail;
        if (whatsappStatus === 'sent') summary.whatsappSent += 1;
        else if (whatsappStatus === 'manual_fallback') summary.whatsappFallback += 1;
        else if (whatsappStatus === 'failed') summary.whatsappFailed += 1;
      }
    }

    results.push({
      uid: String(rec.uid || '').trim().slice(0, 128),
      name: cleanName,
      erpCode: sanitizeHeaderValue(rec.erpCode || '', 60),
      email: isValidEmailAddress(cleanEmail) ? cleanEmail : '',
      phoneNormalized,
      emailStatus,
      emailDetail,
      whatsappStatus,
      whatsappDetail,
      mailtoLink: buildMailtoLink(cleanEmail, safeSubject, `Yth. ${cleanName},\n\n${safeMessage}`),
      whatsappWebLink: buildWhatsAppWebLink(phoneNormalized, waText),
    });
  }

  return {
    gatewayStatus,
    results,
    icsAttached: Boolean(icsContent),
    summary,
    dispatchedAt: new Date().toISOString(),
  };
}
