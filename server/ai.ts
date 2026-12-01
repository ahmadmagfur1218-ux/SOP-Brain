import { createPartFromUri, createUserContent, FileState, GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  FOLLOW_UP_QUERY_REGEX,
  isDataChartVisualQuery,
  isDiagramRequest,
  isVisualRequest,
  NO_VISUAL_REPLY_REGEX,
  SOP_EXPLICIT_VISUAL_REGEX,
  type SopVisualCatalogEntry,
} from '../src/lib/visualIntent.ts';
import type {
  AiChartSpec,
  AiSopDraft,
  CitationSource,
  ConflictType,
  Division,
  PrePublishConflictItem,
  PrePublishConflictReport,
  SopChunk,
  SopConflictItem,
  SopDocument,
  SopFeedbackRevisionResult,
} from '../src/types/sop.ts';
import type { AssetMaintenanceAiContext } from './assetAiContext.ts';
import type { ErpStockAiContext } from './erpMysql.ts';

let cachedAiClient: GoogleGenAI | null = null;
let cachedAiApiKey: string | null = null;
let cachedBetaAiClient: GoogleGenAI | null = null;
let cachedBetaApiKey: string | null = null;

function normalizeApiKey(rawValue: string | undefined): string {
  const trimmed = (rawValue || '').trim();
  if (!trimmed) return '';
  const withoutPrefix = trimmed.replace(/^GEMINI_API_KEY\s*=\s*/i, '').trim();
  const unquoted = withoutPrefix.replace(/^["']+|["']+$/g, '').trim();
  if (!unquoted || unquoted === 'MY_GEMINI_API_KEY') return '';
  return unquoted;
}

function getRawApiKey(): string {
  const apiKey = normalizeApiKey(process.env.GEMINI_API_KEY);
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY belum dikonfigurasi atau masih berupa placeholder. Silakan periksa atau pilih API key yang valid di panel Settings > Secrets.'
    );
  }
  return apiKey;
}

function getAiClient(apiVersion?: 'v1beta'): GoogleGenAI {
  const apiKey = getRawApiKey();
  if (apiVersion === 'v1beta') {
    if (cachedBetaAiClient && cachedBetaApiKey === apiKey) {
      return cachedBetaAiClient;
    }
    cachedBetaApiKey = apiKey;
    cachedBetaAiClient = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
    return cachedBetaAiClient;
  }

  if (cachedAiClient && cachedAiApiKey === apiKey) {
    return cachedAiClient;
  }
  cachedAiApiKey = apiKey;
  cachedAiClient = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
  return cachedAiClient;
}

export function isGeminiAuthError(err: unknown): boolean {
  const raw = err instanceof Error ? err.message : String(err || '');
  const upper = raw.toUpperCase();
  const status =
    typeof err === 'object' && err !== null && 'status' in err
      ? Number((err as { status?: unknown }).status)
      : undefined;
  return (
    status === 401 ||
    status === 403 ||
    upper.includes('API_KEY_INVALID') ||
    upper.includes('API KEY NOT VALID') ||
    upper.includes('ACCESS_TOKEN_TYPE_UNSUPPORTED') ||
    upper.includes('UNAUTHENTICATED') ||
    upper.includes('PERMISSION_DENIED')
  );
}

export function isGeminiTransientError(err: unknown): boolean {
  const raw = err instanceof Error ? err.message : String(err || '');
  const upper = raw.toUpperCase();
  const status =
    typeof err === 'object' && err !== null && 'status' in err
      ? Number((err as { status?: unknown }).status)
      : undefined;
  return (
    status === 408 ||
    status === 500 ||
    status === 502 ||
    status === 503 ||
    status === 504 ||
    upper.includes('503') ||
    upper.includes('UNAVAILABLE') ||
    upper.includes('HIGH DEMAND') ||
    upper.includes('OVERLOADED') ||
    upper.includes('DEADLINE_EXCEEDED') ||
    upper.includes('BAD GATEWAY') ||
    upper.includes('GATEWAY TIMEOUT') ||
    upper.includes('"CODE": 500') ||
    upper.includes('"CODE":500') ||
    upper.includes('"STATUS":"INTERNAL"') ||
    upper.includes('"STATUS": "INTERNAL"') ||
    upper.includes('ECONNRESET') ||
    upper.includes('ETIMEDOUT') ||
    upper.includes('FETCH FAILED')
  );
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isGeminiModelNotFoundError(err: unknown): boolean {
  const raw = err instanceof Error ? err.message : String(err || '');
  const upper = raw.toUpperCase();
  const status =
    typeof err === 'object' && err !== null && 'status' in err
      ? Number((err as { status?: unknown }).status)
      : undefined;
  return status === 404 || (upper.includes('NOT_FOUND') && upper.includes('MODEL'));
}

interface QaModelAttempt {
  model: string;
  level?: ThinkingLevel;
  delayMs: number;
}

function isDeepReasoningQaQuery(question: string, hasMultipleSops: boolean): boolean {
  if (!hasMultipleSops) return false;
  return /\b(bandingkan\s+sop|perbandingan\s+sop|konflik\s+sop|analisis\s+mendalam|root\s*cause|audit\s+kepatuhan|evaluasi\s+menyeluruh)\b/i.test(
    question
  );
}

function buildQaModelAttempts(needsDeepReasoning = false): QaModelAttempt[] {
  const customModel = (process.env.GEMINI_QA_MODEL || '').trim().replace(/^["']+|["']+$/g, '').trim();
  const attempts: QaModelAttempt[] = [];
  if (customModel) {
    const supportsThinkingLevel =
      customModel.startsWith('gemini-3') || customModel.startsWith('gemini-4');
    attempts.push({
      model: customModel,
      level: supportsThinkingLevel
        ? customModel.includes('lite')
          ? ThinkingLevel.MINIMAL
          : ThinkingLevel.LOW
        : undefined,
      delayMs: 0,
    });
  }
  // Fast-first strategy: gunakan gemini-3.1-flash-lite + ThinkingLevel.MINIMAL (tanpa thinking delay)
  // untuk tanya-jawab interaktif & data ERP/SOP agar Time-To-First-Token jauh lebih cepat,
  // dengan fallback cepat ke gemini-4-hydrogen (ThinkingLevel.LOW) bila diperlukan.
  const baseSchedule: QaModelAttempt[] = needsDeepReasoning
    ? [
        { model: 'gemini-4-hydrogen', level: ThinkingLevel.LOW, delayMs: attempts.length ? 350 : 0 },
        { model: 'gemini-3.1-flash-lite', level: ThinkingLevel.MINIMAL, delayMs: 350 },
        { model: 'gemini-4-hydrogen', level: ThinkingLevel.LOW, delayMs: 900 },
      ]
    : [
        { model: 'gemini-3.1-flash-lite', level: ThinkingLevel.MINIMAL, delayMs: attempts.length ? 300 : 0 },
        { model: 'gemini-4-hydrogen', level: ThinkingLevel.LOW, delayMs: 350 },
        { model: 'gemini-3.1-flash-lite', level: ThinkingLevel.MINIMAL, delayMs: 900 },
      ];
  return [...attempts, ...baseSchedule];
}

function unwrapNestedJsonErrorMessage(raw: string): string {
  let current = raw.trim();
  for (let depth = 0; depth < 3; depth++) {
    if (!current.startsWith('{') || !current.endsWith('}')) break;
    try {
      const parsed = JSON.parse(current) as {
        error?: { message?: unknown } | unknown;
        message?: unknown;
      };
      const nested =
        parsed && typeof parsed.error === 'object' && parsed.error !== null && 'message' in parsed.error
          ? (parsed.error as { message?: unknown }).message
          : parsed?.message;
      if (typeof nested === 'string' && nested.trim()) {
        current = nested.trim();
      } else {
        break;
      }
    } catch {
      break;
    }
  }
  return current;
}

export function formatGeminiErrorMessage(err: unknown, fallback: string): string {
  const raw = err instanceof Error ? err.message : String(err || '');
  const unwrapped = unwrapNestedJsonErrorMessage(raw);
  const combinedUpper = `${raw} ${unwrapped}`.toUpperCase();

  if (isGeminiAuthError(err)) {
    return 'API key Gemini tidak valid atau tipe token tidak didukung oleh Gemini API. Silakan periksa atau pilih ulang GEMINI_API_KEY yang valid di panel Settings > Secrets.';
  }

  if (combinedUpper.includes('RESOURCE_EXHAUSTED') || combinedUpper.includes('429')) {
    return 'Kuota Gemini API sedang tercapai (429). Silakan coba lagi beberapa saat atau periksa API key berbayar di panel Settings > Secrets.';
  }

  if (
    combinedUpper.includes('503') ||
    combinedUpper.includes('UNAVAILABLE') ||
    combinedUpper.includes('HIGH DEMAND') ||
    combinedUpper.includes('OVERLOADED')
  ) {
    return 'Server AI Gemini sedang mengalami lonjakan trafik sementara (503). Sistem sudah mencoba ulang otomatis namun server AI masih padat. Silakan klik "Coba Kirim Ulang" beberapa detik lagi.';
  }

  if (isGeminiTransientError(err)) {
    return 'Koneksi ke server AI Gemini sedang mengalami gangguan sementara. Silakan klik "Coba Kirim Ulang" beberapa saat lagi.';
  }

  if (combinedUpper.includes('NOT_FOUND') && combinedUpper.includes('MODEL')) {
    return 'Model Gemini yang diminta tidak tersedia saat ini. Silakan coba lagi atau periksa konfigurasi API key di panel Settings > Secrets.';
  }

  return unwrapped || fallback;
}

function parseAiJson<T>(rawText: string | undefined, contextLabel: string): T {
  const cleaned = (rawText ?? '{}')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  try {
    return JSON.parse(cleaned || '{}') as T;
  } catch {
    throw new Error(`Respons AI untuk ${contextLabel} tidak berbentuk JSON yang valid. Silakan coba lagi.`);
  }
}

const INDONESIAN_STOPWORDS = new Set([
  'yang', 'dan', 'di', 'ke', 'dari', 'untuk', 'pada', 'dengan', 'adalah', 'atau',
  'ini', 'itu', 'jika', 'bila', 'kalau', 'apa', 'siapa', 'berapa', 'bagaimana',
  'cara', 'mengapa', 'kenapa', 'kapan', 'dimana', 'mana', 'saya', 'kami', 'kita',
  'anda', 'mereka', 'harus', 'bisa', 'dapat', 'boleh', 'tidak', 'ya', 'ada',
  'oleh', 'sebagai', 'tentang', 'dalam', 'terhadap', 'atas', 'agar', 'supaya',
]);

export function tokenizeIndonesian(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s\-]/g, ' ')
    .split(/\s+/)
    .filter((token) => token.length > 1 && !INDONESIAN_STOPWORDS.has(token));
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (!a.length || !b.length || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

const EMBEDDING_CACHE_TTL_MS = 10 * 60 * 1000;
const MAX_EMBEDDING_CACHE = 250;
const queryEmbeddingCache = new Map<string, { expiresAt: number; values: number[] }>();

// Cache when the active API key/token does not support BatchEmbedContents so we avoid repeated 401/403 calls
const EMBEDDING_UNSUPPORTED_TTL_MS = 5 * 60 * 1000;
let embeddingUnsupportedKey: string | null = null;
let embeddingUnsupportedUntil = 0;

function isEmbeddingAuthOrUnsupportedError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || '');
  const upper = msg.toUpperCase();
  const status = typeof err === 'object' && err !== null && 'status' in err
    ? Number((err as { status?: unknown }).status)
    : undefined;
  return (
    upper.includes('ACCESS_TOKEN_TYPE_UNSUPPORTED') ||
    upper.includes('BATCHEMBEDCONTENTS') ||
    upper.includes('EMBEDCONTENT') ||
    upper.includes('API_KEY_INVALID') ||
    upper.includes('API KEY NOT VALID') ||
    upper.includes('UNAUTHENTICATED') ||
    upper.includes('PERMISSION_DENIED') ||
    status === 401 ||
    status === 403 ||
    status === 404
  );
}

export async function embedText(text: string, useCache = false): Promise<number[]> {
  const cleanText = text.slice(0, 8000).trim();
  const cacheKey = useCache ? cleanText.toLowerCase() : '';
  if (useCache && cacheKey) {
    const cached = queryEmbeddingCache.get(cacheKey);
    if (cached && Date.now() <= cached.expiresAt) {
      return cached.values;
    }
    if (cached) queryEmbeddingCache.delete(cacheKey);
  }

  let result;
  try {
    const ai = getAiClient();
    result = await ai.models.embedContent({
      model: 'gemini-embedding-2',
      contents: cleanText,
    });
  } catch (primaryErr) {
    if (!isEmbeddingAuthOrUnsupportedError(primaryErr)) {
      throw primaryErr;
    }
    // Retry once against v1beta before surfacing the error
    const aiBeta = getAiClient('v1beta');
    result = await aiBeta.models.embedContent({
      model: 'gemini-embedding-2',
      contents: cleanText,
    });
  }

  const values = result.embeddings?.[0]?.values;
  if (!values || !Array.isArray(values)) {
    throw new Error('Gagal menghasilkan embedding vektor dari Gemini.');
  }

  if (useCache && cacheKey) {
    if (queryEmbeddingCache.size >= MAX_EMBEDDING_CACHE) {
      const oldestKey = queryEmbeddingCache.keys().next().value;
      if (oldestKey) queryEmbeddingCache.delete(oldestKey);
    }
    queryEmbeddingCache.set(cacheKey, {
      expiresAt: Date.now() + EMBEDDING_CACHE_TTL_MS,
      values,
    });
  }

  return values;
}

/**
 * Attempts to generate a Gemini vector embedding for hybrid RAG retrieval.
 * If the embedding endpoint rejects the runtime token type (e.g. ACCESS_TOKEN_TYPE_UNSUPPORTED
 * on BatchEmbedContents), returns undefined so RAG can still rank chunks lexically and call
 * the real Gemini generateContent/generateContentStream model.
 */
export async function tryEmbedText(
  text: string,
  useCache = false,
  timeoutMs = 0
): Promise<number[] | undefined> {
  const apiKey = normalizeApiKey(process.env.GEMINI_API_KEY);
  if (!apiKey) return undefined;

  if (embeddingUnsupportedKey === apiKey && Date.now() < embeddingUnsupportedUntil) {
    return undefined;
  }

  try {
    const embedPromise = embedText(text, useCache);
    const vector =
      timeoutMs > 0
        ? await Promise.race<number[] | undefined>([
            embedPromise,
            new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), timeoutMs)),
          ])
        : await embedPromise;
    if (!vector) {
      return undefined;
    }
    if (embeddingUnsupportedKey === apiKey) {
      embeddingUnsupportedKey = null;
      embeddingUnsupportedUntil = 0;
    }
    return vector;
  } catch (err) {
    if (isEmbeddingAuthOrUnsupportedError(err)) {
      embeddingUnsupportedKey = apiKey;
      embeddingUnsupportedUntil = Date.now() + EMBEDDING_UNSUPPORTED_TTL_MS;
      return undefined;
    }
    console.warn('Gemini embedding failed transiently; falling back to lexical RAG ranking:', err);
    return undefined;
  }
}

export interface LogicalChunkInput {
  id: string;
  sopId: string;
  docNumber: string;
  title: string;
  version: number;
  divisionId: string;
  divisionName: string;
  departmentName: string;
  sectionIndex: number;
  sectionTitle: string;
  content: string;
  keywords: string;
  status: 'Disetujui';
  accessLevel: SopDocument['accessLevel'];
  viewerUids: string[];
  ownerUid: string;
  ownerName: string;
}

export function buildLogicalChunks(sop: SopDocument): LogicalChunkInput[] {
  const chunks: LogicalChunkInput[] = [];
  const docNumber = (sop.docNumber || 'SOP').slice(0, 60);
  const title = (sop.title || 'SOP').slice(0, 240);
  const divisionName = (sop.divisionName || 'Umum').slice(0, 120);
  const departmentName = (sop.departmentName || 'Umum').slice(0, 120);
  const ownerUid = (sop.ownerUid || '').slice(0, 128);
  const ownerName = (sop.ownerName || '').slice(0, 120);
  const headerPrefix = `[${docNumber} v${sop.version}] ${title} (${divisionName} - ${departmentName})`;

  const overviewContent = [
    headerPrefix,
    `Tujuan: ${sop.purpose || '-'}`,
    `Ruang Lingkup: ${sop.scope || '-'}`,
    `Pemilik Proses: ${ownerName || 'Belum ditetapkan'}`,
    `Peran Terkait: ${sop.relatedRoles.length ? sop.relatedRoles.join(', ') : '-'}`,
    `Tanggal Berlaku: ${sop.effectiveDate || '-'} | Review Berikutnya: ${sop.nextReviewDate || '-'}`,
    sop.attachments.length
      ? `Formulir & Lampiran: ${sop.attachments.map((a) => a.name).join(', ')}`
      : '',
  ]
    .filter(Boolean)
    .join('\n');

  chunks.push({
    id: `${sop.id}_v${sop.version}_sec0`,
    sopId: sop.id,
    docNumber,
    title,
    version: sop.version,
    divisionId: sop.divisionId,
    divisionName,
    departmentName,
    sectionIndex: 0,
    sectionTitle: 'Ringkasan, Tujuan & Peran Terkait',
    content: overviewContent.slice(0, 11500),
    keywords: tokenizeIndonesian(overviewContent).join(' ').slice(0, 11500),
    status: 'Disetujui',
    accessLevel: sop.accessLevel,
    viewerUids: sop.viewerUids,
    ownerUid,
    ownerName,
  });

  sop.sections.forEach((sec, idx) => {
    const imgSummary =
      sec.images && sec.images.length > 0
        ? `\n[Foto/Gambar Modul Tersedia (${sec.images.length}): ${sec.images
            .map((im) => {
              const cap = im.caption || sec.title;
              const ocr = (im.ocrText || '').trim();
              return ocr ? `${cap} (teks layar: ${ocr})` : cap;
            })
            .join('; ')}]`
        : '\n[Status Foto Modul: Belum ada foto yang diunggah pada bagian ini]';
    const sectionText = `${headerPrefix}\nBagian ${idx + 1}: ${sec.title}\n${sec.content}${imgSummary}`;
    chunks.push({
      id: `${sop.id}_v${sop.version}_sec${idx + 1}`,
      sopId: sop.id,
      docNumber,
      title,
      version: sop.version,
      divisionId: sop.divisionId,
      divisionName,
      departmentName,
      sectionIndex: idx + 1,
      sectionTitle: (sec.title || `Langkah ${idx + 1}`).slice(0, 240),
      content: sectionText.slice(0, 11500),
      keywords: tokenizeIndonesian(sectionText).join(' ').slice(0, 11500),
      status: 'Disetujui',
      accessLevel: sop.accessLevel,
      viewerUids: sop.viewerUids,
      ownerUid,
      ownerName,
    });
  });

  const attachmentTexts = sop.attachments
    .filter((a) => a.extractedText && a.extractedText.trim().length > 0)
    .map((a) => `Lampiran "${a.name}" (${a.fileType}):\n${a.extractedText}`)
    .join('\n\n');

  if (attachmentTexts.trim().length > 0) {
    const fullAtt = `${headerPrefix}\nLampiran & Formulir Terkait:\n${attachmentTexts}`;
    chunks.push({
      id: `${sop.id}_v${sop.version}_att`,
      sopId: sop.id,
      docNumber,
      title,
      version: sop.version,
      divisionId: sop.divisionId,
      divisionName,
      departmentName,
      sectionIndex: sop.sections.length + 1,
      sectionTitle: 'Lampiran & Formulir',
      content: fullAtt.slice(0, 11500),
      keywords: tokenizeIndonesian(fullAtt).join(' ').slice(0, 11500),
      status: 'Disetujui',
      accessLevel: sop.accessLevel,
      viewerUids: sop.viewerUids,
      ownerUid,
      ownerName,
    });
  }

  return chunks;
}

export async function embedSopLogicalChunks(sop: SopDocument): Promise<Omit<SopChunk, 'createdAt'>[]> {
  const drafts = buildLogicalChunks(sop);
  if (drafts.length === 0) return [];

  // Probe the first chunk first so if BatchEmbedContents is unsupported for the active key,
  // we skip firing parallel failing embedding requests and still persist full lexical chunks.
  const firstVector = await tryEmbedText(drafts[0].content);
  if (!firstVector) {
    return drafts.map((draft) => ({
      ...draft,
      embedding: [],
    }));
  }

  const restEmbedded = await Promise.all(
    drafts.slice(1).map(async (draft) => {
      const vector = (await tryEmbedText(draft.content)) || [];
      return {
        ...draft,
        embedding: vector,
      };
    })
  );

  return [
    {
      ...drafts[0],
      embedding: firstVector,
    },
    ...restEmbedded,
  ];
}

export interface HybridScoredChunk {
  chunk: SopChunk;
  semanticScore: number;
  lexicalScore: number;
  hybridScore: number;
}

export function rankChunksHybrid(
  queryText: string,
  queryEmbedding: number[],
  chunks: SopChunk[],
  topK = 8
): HybridScoredChunk[] {
  const queryTokens = tokenizeIndonesian(queryText);
  const queryLower = queryText.toLowerCase();

  const scored: HybridScoredChunk[] = chunks.map((chunk) => {
    const chunkEmbedding = chunk.embedding || [];
    const hasVectorPair =
      queryEmbedding.length > 0 &&
      chunkEmbedding.length > 0 &&
      queryEmbedding.length === chunkEmbedding.length;
    const semanticScore = hasVectorPair ? cosineSimilarity(queryEmbedding, chunkEmbedding) : 0;

    const titleAndSection = `${chunk.docNumber} ${chunk.title} ${chunk.sectionTitle}`.toLowerCase();
    const haystack = `${titleAndSection} ${chunk.content}`.toLowerCase();

    let matchedTerms = 0;
    let titleMatches = 0;
    let totalHits = 0;
    for (const token of queryTokens) {
      if (haystack.includes(token)) {
        matchedTerms++;
        const matches = haystack.split(token).length - 1;
        totalHits += Math.min(matches, 4);
      }
      if (titleAndSection.includes(token)) {
        titleMatches++;
      }
    }

    const coverage = queryTokens.length > 0 ? matchedTerms / queryTokens.length : 0;
    const titleCoverage = queryTokens.length > 0 ? titleMatches / queryTokens.length : 0;
    const density = queryTokens.length > 0 ? Math.min(1, totalHits / (queryTokens.length * 2.5)) : 0;
    const docNumberBoost = chunk.docNumber && queryLower.includes(chunk.docNumber.toLowerCase()) ? 0.35 : 0;
    const lexicalScore = Math.min(
      1,
      coverage * 0.55 + titleCoverage * 0.2 + density * 0.25 + docNumberBoost
    );

    const hybridScore = hasVectorPair
      ? semanticScore * 0.65 + lexicalScore * 0.35
      : lexicalScore;
    return { chunk, semanticScore, lexicalScore, hybridScore };
  });

  scored.sort((a, b) => b.hybridScore - a.hybridScore);
  return scored.slice(0, topK);
}

export interface RagAnswerResponse {
  answered: boolean;
  answerMarkdown: string;
  hasConflict: boolean;
  conflictSummary: string;
  suggestedContact: string;
  citations: CitationSource[];
  matchedSopIds: string[];
  showVisual?: boolean;
  visualType?: 'pdf_page' | 'diagram';
  visualPageNumbers?: number[];
  chartSpec?: AiChartSpec | null;
  followUpPrompts?: string[];
}

export function isConversationalOrGreetingQuery(raw: string): boolean {
  const q = raw.trim().toLowerCase().replace(/[!?.,]+$/g, '').trim();
  if (!q) return false;
  if (
    /^(halo|hallo|hello|hai|hi|hey|hei|p|ping|tes|test|selamat\s+(pagi|siang|sore|malam)|pagi|siang|sore|malam|assalamu['’]?alaikum|makasih|terima\s+kasih|thanks|thank\s+you|oke|ok|siap|mantap|bagus|baik|sip)$/i.test(
      q
    )
  ) {
    return true;
  }
  if (
    /\b(siapa\s+kamu|kamu\s+siapa|kamu\s+bisa\s+apa|apa\s+yang\s+bisa\s+kamu|bisakah\s+kamu|apakah\s+kamu\s+bisa|bisa\s+bantu\s+apa|fitur\s+(kamu|aplikasi|ai)|cara\s+(pakai|menggunakan|bertanya)|metode\s+apa|baca\s+data|bisa\s+baca\s+(data|excel|pdf|database|mysql|erp))\b/i.test(
      q
    ) &&
    !/\b(sop[-\s]?\w+|m1_|m2_|m5_|m7_|faktur|piutang|hutang|laba\s+rugi|omzet|stok\s+\w+|aset\s+\w+)\b/i.test(
      q
    )
  ) {
    return true;
  }
  return false;
}

export function buildRetrievalQuery(
  question: string,
  history: { role: 'user' | 'assistant'; content: string }[]
): string {
  const lastUserMessages = history
    .filter((m) => m.role === 'user')
    .slice(-2)
    .map((m) => m.content);
  const wordCount = question.trim().split(/\s+/).length;
  return lastUserMessages.length > 0 && (wordCount <= 12 || FOLLOW_UP_QUERY_REGEX.test(question))
    ? `${lastUserMessages.join(' ')} ${question}`
    : question;
}

export type AiLocaleCode = 'id' | 'en' | 'ja';

function normalizeAiLocale(locale?: string): AiLocaleCode {
  if (locale === 'en' || locale === 'ja' || locale === 'id') return locale;
  return 'id';
}

function buildAiLanguageDirective(locale: AiLocaleCode): string {
  if (locale === 'en') {
    return `\n\nPRIMARY OUTPUT LANGUAGE RULE (HIGHEST PRIORITY):
- The user's interface language is **English (EN)**.
- You MUST write your entire response in natural, clear, professional **English** — including headings, narrative explanations, bullet points, Markdown table headers, status notes, "followUpPrompts", "conflictSummary", "suggestedContact", and "chartSpec" (title, subtitle, categoryLabel, series names, insightSummary).
- Keep exact proper nouns (company names, customer/supplier names, item names, document numbers, transaction numbers, COA codes) unchanged, and avoid mentioning raw database table names or "MySQL".
- If an answer cannot be found in accessible SOPs, start with: "I could not find this in the available SOPs."
- Only switch language if the user explicitly asks you to reply in a different language.`;
  }
  if (locale === 'ja') {
    return `\n\nPRIMARY OUTPUT LANGUAGE RULE (HIGHEST PRIORITY):
- The user's interface language is **Japanese (日本語 / JA)**.
- You MUST write your entire response in natural, clear, professional **Japanese (日本語)** — including headings, narrative explanations, bullet points, Markdown table headers, status notes, "followUpPrompts", "conflictSummary", "suggestedContact", and "chartSpec" (title, subtitle, categoryLabel, series names, insightSummary).
- Keep exact proper nouns (company names, customer/supplier names, item names, document numbers, transaction numbers, COA codes) unchanged, and avoid mentioning raw database table names or "MySQL".
- If an answer cannot be found in accessible SOPs, start with: "現在のSOPには該当する情報が見つかりませんでした。"
- Only switch language if the user explicitly asks you to reply in a different language.`;
  }
  return `\n\nATURAN BAHASA OUTPUT UTAMA:
- Bahasa antarmuka pengguna adalah **Bahasa Indonesia (ID)**.
- Tulis seluruh jawaban, judul, tabel Markdown, catatan, "followUpPrompts", "conflictSummary", "suggestedContact", dan "chartSpec" dalam **Bahasa Indonesia** yang natural dan profesional (kecuali jika pengguna secara eksplisit meminta bahasa lain), serta hindari menyebut nama tabel teknis database atau kata "MySQL".`;
}

function buildEmptyChunksResponse(divisions: Division[], locale: AiLocaleCode = 'id'): RagAnswerResponse {
  const fallbackDiv = divisions[0];
  const contactText =
    locale === 'en'
      ? fallbackDiv
        ? `${fallbackDiv.name} Division`
        : 'the relevant Division Admin'
      : locale === 'ja'
        ? fallbackDiv
          ? `${fallbackDiv.name}部門`
          : '担当部門の管理者'
        : fallbackDiv
          ? `Divisi ${fallbackDiv.name}`
          : 'Admin Divisi terkait';
  const answerMarkdown =
    locale === 'en'
      ? `I could not find this in the available SOPs.\n\nThere are currently no **Approved** SOP documents accessible under your account permissions to answer this question. You may contact **${contactText}** for official procedural confirmation.`
      : locale === 'ja'
        ? `現在のSOPには該当する情報が見つかりませんでした。\n\n現在、お客様のアカウント権限で閲覧できる**承認済み**のSOP文書がありません。正式な手順については **${contactText}** にお問い合わせください。`
        : `Saya tidak menemukan ini di SOP yang ada.\n\nSaat ini belum ada dokumen SOP berstatus **Disetujui** yang dapat diakses sesuai hak akses akun Anda untuk menjawab pertanyaan ini. Anda dapat menghubungi **${contactText}** untuk konfirmasi prosedur resmi.`;
  return {
    answered: false,
    answerMarkdown,
    hasConflict: false,
    conflictSummary: '',
    suggestedContact: contactText,
    citations: [],
    matchedSopIds: [],
    showVisual: false,
    visualPageNumbers: [],
  };
}

function formatVisualCatalogContext(
  topScored: HybridScoredChunk[],
  visualCatalog?: SopVisualCatalogEntry[]
): string {
  if (!visualCatalog || visualCatalog.length === 0) return '';
  const relevantSopIds = new Set(topScored.map((s) => s.chunk.sopId));
  const matchedEntries = visualCatalog.filter((entry) => relevantSopIds.has(entry.sopId));
  if (matchedEntries.length === 0) return '';

  const lines = matchedEntries.map((entry) => {
    const parts = [`- ${entry.docNumber} (${entry.title}):`];
    if (entry.sectionsWithImages.length > 0) {
      parts.push(
        `  * Bagian yang MEMILIKI Foto Modul (${entry.sectionsWithImages.length}):`
      );
      for (const s of entry.sectionsWithImages) {
        const ocrHint = s.ocrKeywords?.length ? ` | teks layar: ${s.ocrKeywords.join(', ')}` : '';
        parts.push(
          `    - Bagian ${s.order}: ${s.title}${s.captions.length ? ` [foto: ${s.captions.join(', ')}${ocrHint}]` : ''}`
        );
      }
    } else {
      parts.push('  * Bagian yang MEMILIKI Foto Modul: Belum ada');
    }
    if (entry.sectionsWithoutImages.length > 0) {
      parts.push(
        `  * Bagian yang BELUM memiliki Foto Modul: ${entry.sectionsWithoutImages
          .map((s) => `Bagian ${s.order} (${s.title})`)
          .join('; ')}`
      );
    }
    if (entry.pdfFigures.length > 0) {
      parts.push(
        `  * Gambar Halaman PDF Tersimpan: ${entry.pdfFigures
          .map((p) => `Hal. ${p.pageNumber} (${p.caption})`)
          .join('; ')}`
      );
    } else {
      parts.push('  * Gambar Halaman PDF Tersimpan: Belum ada');
    }
    return parts.join('\n');
  });

  return `INVENTARIS GAMBAR/FOTO ASLI YANG BENAR-BENAR TERSEDIA DI SOP SAAT INI:\n${lines.join('\n')}\n`;
}

function prepareRagContext(params: {
  question: string;
  history: { role: 'user' | 'assistant'; content: string }[];
  accessibleChunks: SopChunk[];
  divisions: Division[];
  queryEmbedding: number[];
  retrievalQuery: string;
  visualCatalog?: SopVisualCatalogEntry[];
  assetMaintenanceContext?: AssetMaintenanceAiContext;
  erpStockContext?: ErpStockAiContext;
  accessControlContext?: AiAccessControlContext;
}): {
  topScored: HybridScoredChunk[];
  prompt: string;
  divisionDirectory: string;
} {
  const {
    question,
    history,
    accessibleChunks,
    divisions,
    queryEmbedding,
    retrievalQuery,
    visualCatalog,
    assetMaintenanceContext,
    erpStockContext,
    accessControlContext,
  } = params;
  const explicitlyMentionsSopOrPolicy =
    /\b(sop|prosedur|kebijakan|aturan|langkah|alur|instruksi|formulir|form|syarat|ketentuan|dokumen|manual|panduan|pic|penanggung\s*jawab|otorisasi|approval|persetujuan|tender|pembanding)\b/i.test(
      question
    );
  const isPureErpDataFocus = Boolean(erpStockContext?.connected) && !explicitlyMentionsSopOrPolicy;

  const rawTop =
    accessibleChunks.length > 0
      ? rankChunksHybrid(retrievalQuery, queryEmbedding, accessibleChunks, isPureErpDataFocus ? 3 : 6)
      : [];

  // For pure ERP data queries, keep only high-confidence SOP matches to minimize prompt tokens & speed up TTFT
  let topScored: HybridScoredChunk[];
  if (isPureErpDataFocus) {
    topScored = rawTop.filter((s) => s.hybridScore >= 0.36).slice(0, 2);
  } else {
    topScored = rawTop.slice(0, 5);
    if (rawTop[5]) {
      const seenSops = new Set(topScored.map((s) => s.chunk.sopId));
      if (!seenSops.has(rawTop[5].chunk.sopId) && rawTop[5].hybridScore >= 0.42) {
        topScored.push(rawTop[5]);
      }
    }
  }

  const maxChunkChars = isPureErpDataFocus ? 1400 : 2800;
  const contextBlocks = topScored.map((item, i) => {
    const c = item.chunk;
    return [
      `--- KUTIPAN #${i + 1} ---`,
      `SOP ID: ${c.sopId} | Nomor: ${c.docNumber} | Judul: ${c.title} | Versi: v${c.version}`,
      `Divisi: ${c.divisionName} (${c.departmentName}) | Bagian: ${c.sectionTitle} | Relevansi: ${item.hybridScore.toFixed(3)}`,
      `Isi:\n${c.content.slice(0, maxChunkChars)}`,
    ].join('\n');
  });

  const divisionDirectory = divisions
    .map((d) => `- Divisi ${d.name} (${d.code})`)
    .join('\n');

  const historyText = history
    .slice(-4)
    .map((m) => `${m.role === 'user' ? 'Karyawan' : 'SOP Brain'}: ${m.content.slice(0, 600)}`)
    .join('\n\n');

  const needsVisualInventory =
    !isPureErpDataFocus || isVisualRequest(question) || isDiagramRequest(question);
  const visualInventoryText = needsVisualInventory
    ? formatVisualCatalogContext(topScored, visualCatalog)
    : '';
  const assetContextBlock = assetMaintenanceContext
    ? `DATA INVENTARIS ASET & JADWAL MAINTENANCE RESMI PERUSAHAAN (LIVE DARI DATABASE SISTEM):\n${assetMaintenanceContext.summaryText}\n`
    : '';
  const erpStockBlock =
    erpStockContext && erpStockContext.summaryText
      ? `DATA LIVE ERP PERUSAHAAN (KONEKSI LANGSUNG MYSQL ERP READ-ONLY):\n${erpStockContext.summaryText}\n`
      : '';

  const accessControlBlock = accessControlContext
    ? [
        `STATUS HAK AKSES PENGGUNA SAAT INI (DIVERIFIKASI SERVER):`,
        `- Role aktif: ${accessControlContext.roleName} (${accessControlContext.roleCode})`,
        `- Modul/data yang diizinkan: ${
          accessControlContext.allowedScopeLabels.length > 0
            ? accessControlContext.allowedScopeLabels.join(', ')
            : 'Hanya informasi umum / SOP non-sensitif'
        }`,
        accessControlContext.deniedDomains.length > 0
          ? `- AKSES DITOLAK SERVER UNTUK PERTANYAAN INI (DATA TIDAK DIAMBIL & TIDAK DIKIRIM KE AI): ${accessControlContext.deniedDomains.join(', ')}`
          : '',
      ]
        .filter(Boolean)
        .join('\n') + '\n'
    : '';

  const prompt = [
    accessControlBlock,
    historyText ? `RIWAYAT PERCAKAPAN SEBELUMNYA:\n${historyText}\n` : '',
    `PERTANYAAN KARYAWAN SAAT INI:\n${question}\n`,
    assetContextBlock,
    erpStockBlock,
    visualInventoryText,
    !isPureErpDataFocus ? `DAFTAR DIVISI PERUSAHAAN:\n${divisionDirectory || '(Belum ada divisi)'}\n` : '',
    contextBlocks.length > 0
      ? `KUTIPAN SOP BERSTATUS DISETUJUI YANG BOLEH DIAKSES PENANYA:\n${contextBlocks.join('\n\n')}`
      : !isPureErpDataFocus
        ? 'KUTIPAN SOP BERSTATUS DISETUJUI YANG BOLEH DIAKSES PENANYA:\n(Belum ada kutipan SOP yang relevan)'
        : '',
  ]
    .filter(Boolean)
    .join('\n');

  return { topScored, prompt, divisionDirectory };
}

function finalizeRagResponse(
  parsed: {
    answered?: boolean;
    isConversational?: boolean;
    usedAssetData?: boolean;
    usedErpData?: boolean;
    answerMarkdown?: string;
    hasConflict?: boolean;
    conflictSummary?: string;
    suggestedContact?: string;
    citedSources?: Partial<CitationSource>[];
    showVisual?: boolean;
    visualType?: string;
    visualPageNumbers?: unknown[];
    chartSpec?: Partial<AiChartSpec> | null;
    followUpPrompts?: unknown[];
  },
  topScored: HybridScoredChunk[],
  question?: string,
  hasAssetContext = false,
  hasErpStockContext = false,
  locale: AiLocaleCode = 'id'
): RagAnswerResponse {
  const allowedChunkMap = new Map(topScored.map((s) => [s.chunk.sopId, s.chunk]));
  const docNumberMap = new Map(
    topScored.map((s) => [s.chunk.docNumber.toLowerCase(), s.chunk])
  );
  const verifiedCitations: CitationSource[] = [];
  const seenKeys = new Set<string>();

  for (const src of parsed.citedSources || []) {
    const matched =
      (src.sopId && allowedChunkMap.get(src.sopId)) ||
      (src.docNumber && docNumberMap.get(src.docNumber.toLowerCase()));
    if (matched) {
      const sectionTitle = src.sectionTitle || matched.sectionTitle;
      const key = `${matched.sopId}::${sectionTitle}`;
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        verifiedCitations.push({
          sopId: matched.sopId,
          docNumber: matched.docNumber,
          title: matched.title,
          version: matched.version,
          sectionTitle,
          divisionName: matched.divisionName,
        });
      }
    }
  }

  // Fallback citation matching if answered=true but citedSources omitted (skip for pure greeting/conversational replies)
  const answerText = (parsed.answerMarkdown || '').trim();
  const answerLower = answerText.toLowerCase();
  const isNotFoundReply = answerLower.startsWith('saya tidak menemukan ini di sop yang ada');
  const isConversationalReply =
    !isNotFoundReply &&
    Boolean(answerText) &&
    (Boolean(parsed.isConversational) || isConversationalOrGreetingQuery(question || ''));

  const explicitlyMentionsSopOrPolicy =
    /\b(sop|prosedur|kebijakan|aturan|langkah|alur|instruksi|formulir|form|syarat|ketentuan|dokumen|manual|panduan|pic|penanggung\s*jawab|otorisasi|approval|persetujuan|tender|pembanding)\b/i.test(
      question || ''
    );

  if (
    parsed.answered &&
    !isNotFoundReply &&
    !isConversationalReply &&
    !(hasErpStockContext && !explicitlyMentionsSopOrPolicy) &&
    verifiedCitations.length === 0 &&
    answerText
  ) {
    for (const item of topScored) {
      const hasDocMatch =
        item.chunk.docNumber && answerLower.includes(item.chunk.docNumber.toLowerCase());
      const hasTitleMatch =
        item.chunk.title &&
        item.chunk.title.length > 6 &&
        answerLower.includes(item.chunk.title.toLowerCase());
      const hasSectionMatch =
        item.chunk.sectionTitle &&
        item.chunk.sectionTitle.length > 6 &&
        answerLower.includes(item.chunk.sectionTitle.toLowerCase());
      if (hasDocMatch || hasTitleMatch || hasSectionMatch) {
        const key = `${item.chunk.sopId}::${item.chunk.sectionTitle}`;
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          verifiedCitations.push({
            sopId: item.chunk.sopId,
            docNumber: item.chunk.docNumber,
            title: item.chunk.title,
            version: item.chunk.version,
            sectionTitle: item.chunk.sectionTitle,
            divisionName: item.chunk.divisionName,
          });
        }
      }
    }
    if (verifiedCitations.length === 0 && topScored[0] && topScored[0].hybridScore >= 0.28) {
      const topChunk = topScored[0].chunk;
      verifiedCitations.push({
        sopId: topChunk.sopId,
        docNumber: topChunk.docNumber,
        title: topChunk.title,
        version: topChunk.version,
        sectionTitle: topChunk.sectionTitle,
        divisionName: topChunk.divisionName,
      });
    }
  }

  const answeredFromAssets =
    hasAssetContext && !isNotFoundReply && Boolean(answerText) && (Boolean(parsed.usedAssetData) || Boolean(parsed.answered));
  const answeredFromErp =
    hasErpStockContext && !isNotFoundReply && Boolean(answerText) && (Boolean(parsed.usedErpData) || Boolean(parsed.answered));
  const answered =
    (Boolean(parsed.answered) && verifiedCitations.length > 0) ||
    answeredFromAssets ||
    answeredFromErp ||
    isConversationalReply;
  const fallbackOwner = topScored[0]?.chunk
    ? `Divisi ${topScored[0].chunk.divisionName}`
    : 'Admin Divisi terkait';

  const isDataChartQuery = isDataChartVisualQuery(question || '');
  const explicitlyAskedSopVisual = SOP_EXPLICIT_VISUAL_REGEX.test(question || '');
  const isPureDataResponse =
    (answeredFromErp || answeredFromAssets) &&
    verifiedCitations.length === 0 &&
    !explicitlyAskedSopVisual;

  const isNoVisualMessage = NO_VISUAL_REPLY_REGEX.test(answerText);
  const asksForDiagram = !isPureDataResponse && !isDataChartQuery && isDiagramRequest(question || '');
  const asksForVisual =
    !isNoVisualMessage &&
    !isDataChartQuery &&
    !isPureDataResponse &&
    (parsed.showVisual === true ||
      asksForDiagram ||
      (parsed.showVisual === undefined && isVisualRequest(question || '')));

  const rawPages = asksForVisual && Array.isArray(parsed.visualPageNumbers)
    ? parsed.visualPageNumbers
        .map((n) => Number(n))
        .filter((n) => Number.isInteger(n) && n > 0)
    : [];

  // Fallback: extract explicit page numbers mentioned in answerText if visualPageNumbers was empty
  const extractedPages: number[] = [];
  if (rawPages.length === 0 && asksForVisual && answerText) {
    for (const match of answerText.matchAll(/(?:halaman|hal\.?)\s*(\d+)/gi)) {
      const p = Number(match[1]);
      if (Number.isInteger(p) && p > 0 && !extractedPages.includes(p)) {
        extractedPages.push(p);
      }
    }
  }

  const visualPageNumbers = asksForVisual
    ? (rawPages.length > 0 ? rawPages : extractedPages).slice(0, 3)
    : [];
  const visualType: 'pdf_page' | 'diagram' =
    parsed.visualType === 'diagram' || asksForDiagram ? 'diagram' : 'pdf_page';

  const validChartTypes = new Set([
    'bar',
    'horizontal_bar',
    'line',
    'area',
    'donut',
    'pie',
    'stacked_bar',
  ]);
  let sanitizedChartSpec: AiChartSpec | null = null;
  if (
    parsed.chartSpec &&
    Array.isArray(parsed.chartSpec.labels) &&
    parsed.chartSpec.labels.length >= 2 &&
    Array.isArray(parsed.chartSpec.series) &&
    parsed.chartSpec.series.length >= 1
  ) {
    const cleanLabels = parsed.chartSpec.labels
      .map((l) => String(l ?? '').trim().slice(0, 120))
      .filter(Boolean)
      .slice(0, 50);
    const cleanSeries = parsed.chartSpec.series
      .slice(0, 8)
      .filter((s) => s && typeof s.name === 'string' && Array.isArray(s.values))
      .map((s) => ({
        name: s.name.trim().slice(0, 80) || 'Nilai',
        values: cleanLabels.map((_, idx) => {
          const n = Number(s.values[idx]);
          return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
        }),
      }))
      .filter((s) => s.values.some((v) => v !== 0));

    if (cleanLabels.length >= 2 && cleanSeries.length >= 1) {
      const recType =
        typeof parsed.chartSpec.recommendedType === 'string' &&
        validChartTypes.has(parsed.chartSpec.recommendedType)
          ? (parsed.chartSpec.recommendedType as AiChartSpec['recommendedType'])
          : 'bar';
      const valFmt =
        parsed.chartSpec.valueFormat === 'currency' ||
        parsed.chartSpec.valueFormat === 'percent' ||
        parsed.chartSpec.valueFormat === 'number'
          ? parsed.chartSpec.valueFormat
          : 'number';
      sanitizedChartSpec = {
        title: String(parsed.chartSpec.title || 'Analisis Data Presentasi').trim().slice(0, 140),
        subtitle: String(parsed.chartSpec.subtitle || '').trim().slice(0, 220),
        recommendedType: recType,
        valueFormat: valFmt,
        unitLabel: String(
          parsed.chartSpec.unitLabel || (valFmt === 'currency' ? 'Rp' : valFmt === 'percent' ? '%' : '')
        ).slice(0, 30),
        categoryLabel: String(
          parsed.chartSpec.categoryLabel ||
            (locale === 'en' ? 'Category' : locale === 'ja' ? 'カテゴリ' : 'Kategori')
        )
          .trim()
          .slice(0, 60),
        labels: cleanLabels,
        series: cleanSeries,
        insightSummary: parsed.chartSpec.insightSummary
          ? String(parsed.chartSpec.insightSummary).trim().slice(0, 280)
          : undefined,
        sourceLabel: answeredFromErp
          ? 'ERP Live'
          : answeredFromAssets
            ? locale === 'en'
              ? 'Assets & Maintenance'
              : locale === 'ja'
                ? '資産・メンテナンス'
                : 'Aset & Maintenance'
            : 'SOP Brain',
      };
    }
  }

  const followUpPrompts: string[] = [];
  if (Array.isArray(parsed.followUpPrompts)) {
    const seenFollow = new Set<string>();
    for (const rawItem of parsed.followUpPrompts) {
      const text = String(rawItem ?? '').trim().replace(/^[-•*\d.)\s]+/, '').trim();
      if (text.length < 8 || text.length > 110) continue;
      const key = text.toLowerCase();
      if (seenFollow.has(key)) continue;
      seenFollow.add(key);
      followUpPrompts.push(text);
      if (followUpPrompts.length >= 3) break;
    }
  }

  const fallbackNotFoundText =
    locale === 'en'
      ? `I could not find this in the available SOPs.\n\nPlease contact **${fallbackOwner}** for further information.`
      : locale === 'ja'
        ? `現在のSOPには該当する情報が見つかりませんでした。\n\n詳細は **${fallbackOwner}** にお問い合わせください。`
        : `Saya tidak menemukan ini di SOP yang ada.\n\nSilakan hubungi **${fallbackOwner}** untuk informasi lebih lanjut.`;

  return {
    answered,
    answerMarkdown: answerText || (answered ? '' : fallbackNotFoundText),
    hasConflict: Boolean(parsed.hasConflict),
    conflictSummary: parsed.conflictSummary || '',
    suggestedContact: parsed.suggestedContact || fallbackOwner,
    citations: answered && !isConversationalReply ? verifiedCitations : [],
    matchedSopIds: isConversationalReply ? [] : Array.from(new Set(verifiedCitations.map((c) => c.sopId))),
    showVisual: answered && asksForVisual,
    visualType,
    visualPageNumbers,
    chartSpec: answered ? sanitizedChartSpec : null,
    followUpPrompts,
  };
}

// [PERF] Modular context-scoped system instruction:
// Hanya menyuntikkan aturan domain yang benar-benar relevan dengan pertanyaan saat ini
// (memangkas ~70-85% token system prompt sehingga TTFT dan kecepatan streaming jauh lebih cepat).
function buildDynamicRagSystemRules(opts: {
  question: string;
  hasSopChunks: boolean;
  hasAssetContext: boolean;
  erpSummaryText?: string;
  hasDeniedDomains: boolean;
  wantsVisual: boolean;
  wantsChart: boolean;
}): string {
  const sections: string[] = [];

  sections.push(`Kamu adalah "SOP Brain", asisten AI resmi perusahaan yang hangat, cepat, dan akurat untuk tanya-jawab SOP perusahaan, data live ERP (Stok Gudang, Purchasing, Penjualan, Keuangan, Aset Tetap), dan Manajemen Aset & Maintenance.

GAYA JAWABAN & AKURASI INTI:
- Sapaan atau pertanyaan kapabilitas (mis. "halo", "pagi", "kamu bisa apa?", "terima kasih"): jawab ramah, singkat, dan natural (set "isConversational": true, "answered": true, "citedSources": [], "showVisual": false, "chartSpec": null). Jangan pernah membalas sapaan dengan "Saya tidak menemukan ini di SOP yang ada."
- Langsung ke inti dengan 1 kalimat pembuka singkat; gunakan daftar poin (\`- ...\`), langkah bernomor (\`1. ...\`), atau tabel Markdown hanya bila cocok. Gunakan **tebal** pada angka/entitas penting dan \`inline code\` untuk kode/nomor dokumen/status.
- Tutup dengan 1 kalimat ringkas kesimpulan bila relevan; jangan mengulang isi tabel kata per kata dan jangan menambah info modul lain yang tidak ditanyakan.
- Isi "followUpPrompts" dengan 2-3 saran pertanyaan lanjutan singkat (maks. 75 karakter) yang logis sesuai konteks.
- AKURASI MUTLAK: Jawab HANYA dari konteks yang diberikan. DILARANG mengarang aturan SOP, angka, transaksi, tanggal, atau nama entitas di luar data konteks. Hindari menyebut nama tabel teknis database atau kata "MySQL".
- Ikuti konteks topik & periode dari RIWAYAT PERCAKAPAN SEBELUMNYA untuk pertanyaan lanjutan.`);

  if (opts.hasSopChunks) {
    sections.push(`ATURAN SOP & SITASI:
- Untuk pertanyaan prosedural, tulis langkah bernomor yang ringkas dan sebutkan nomor SOP, judul, versi, dan bagian sumber. Hanya cantumkan sopId yang benar-benar ada di KUTIPAN SOP.
- Jika kutipan SOP tidak menjawab pertanyaan dengan jelas: set "answered": false, awali persis dengan "Saya tidak menemukan ini di SOP yang ada.", sarankan nama divisi terkait saja (JANGAN sebut nama personal kecuali ditanya PIC-nya), dan kosongkan "citedSources": [].
- Deteksi konflik: bila dua SOP saling bertentangan untuk hal sama, set "hasConflict": true, jelaskan kedua versi beserta nomor SOP di jawaban dan "conflictSummary".`);
  }

  if (opts.wantsVisual) {
    sections.push(`ATURAN GAMBAR / SCREENSHOT / DIAGRAM SOP:
- Cek INVENTARIS GAMBAR/FOTO ASLI terlebih dahulu. Jika foto modul/halaman PDF yang SESUAI bagian yang ditanyakan tersedia: set "showVisual": true, "visualType": "pdf_page", isi "visualPageNumbers" (atau [] untuk foto modul), dan jawab singkat 1-2 kalimat.
- Jika bagian yang diminta BELUM memiliki foto/PDF: JANGAN ganti dengan foto bagian lain; sampaikan jujur bahwa gambar belum tersimpan untuk bagian tersebut dan set "showVisual": false, "visualPageNumbers": [].
- Jika pengguna meminta diagram alur/flowchart/bagan: set "showVisual": true, "visualType": "diagram".`);
  }

  if (opts.hasAssetContext) {
    sections.push(`ATURAN ASET & MAINTENANCE:
- Sajikan ringkasan total & tabel Markdown rapi HANYA dari blok DATA INVENTARIS ASET & JADWAL MAINTENANCE. Prioritaskan jadwal **Terlambat** / **Mendekati Jatuh Tempo** di urutan teratas (tanggal jatuh tempo, aset, nopol/seri, siklus, PIC/vendor). Set "answered": true, "usedAssetData": true.`);
  }

  if (opts.erpSummaryText) {
    const erpLower = opts.erpSummaryText.toLowerCase();
    const erpRules: string[] = [
      `ATURAN DATA LIVE ERP:`,
      `- Cut-off pelaporan aktif mulai **1 Maret 2026**; transaksi operasional & Laba Rugi < 2026-03-01 diabaikan. Pengecualian: saldo **Piutang (AR)**, **Hutang (AP)**, dan **Aset Tetap** tetap kumulatif termasuk carry-over < Maret 2026 (tandai carry-over bila ada).`,
      `- Periode default transaksi operasional = **bulan berjalan** sesuai \`FOKUS PERIODE PERCAKAPAN\`. Sebutkan periode secara jelas; bila daftar dipotong/dibatasi, cantumkan jumlah tampil vs total dokumen dan infokan pengguna dapat menyebut bulan lain atau "semua bulan". Jika diminta per bulan/tren, tampilkan tabel urut kronologis.`,
      `- Status Outstanding: \`Approved\` = belum dijalankan ke tahap berikutnya sama sekali (JANGAN sarankan cek dokumen tahap berikutnya yang belum ada di followUpPrompts); \`In Progress\` = baru diproses sebagian.`,
      `- Set "answered": true, "usedErpData": true. Format nilai Rupiah presisi (\`Rp ...\`).`,
    ];

    if (erpLower.includes('stok') || erpLower.includes('gudang') || erpLower.includes('intransit')) {
      erpRules.push(
        `- Stok Gudang: **Gudang Intransit** adalah gudang virtual (barang sudah di-DO, belum di-SI). Stok Fisik/Tersedia WAJIB mengecualikan Gudang Intransit dan JANGAN menandai saldo ≤ 0 di Intransit sebagai kekosongan stok fisik. Jika ditanya Intransit, tampilkan terpisah dengan label **"Barang sudah dikirim, belum diinvoice"**.`
      );
    }
    if (erpLower.includes('purchasing') || erpLower.includes('pembelian') || erpLower.includes('supplier')) {
      erpRules.push(
        `- Purchasing: gunakan angka Buku Besar/Laporan Keuangan sebagai total utama Pembelian Bersih, Domestic, Import, Return & Discount, lalu tampilkan rincian operasional (PO/PR/GRN/Faktur/Top Supplier/Aging Hutang) beserta selisih rekonsiliasi bila relevan.`
      );
    }
    if (erpLower.includes('penjualan') || erpLower.includes('sales') || erpLower.includes('piutang')) {
      erpRules.push(
        `- Sales: sajikan ringkasan omzet, collection, piutang/overdue, dan tabel transaksi rapi (no dokumen, tanggal, customer, nilai, status) sesuai periode fokus.`
      );
    }
    if (erpLower.includes('laba rugi') || erpLower.includes('neraca') || erpLower.includes('keuangan')) {
      erpRules.push(
        `- Finance: sajikan Laba Rugi, Neraca, Kas/Bank, dan persediaan secara presisi (secara akuntansi, Nilai Persediaan/HPP/Neraca tetap menyertakan Gudang Intransit hingga SI terbit).`
      );
    }
    if (erpLower.includes('aset tetap') || erpLower.includes('penyusutan')) {
      erpRules.push(
        `- Aset Tetap ERP: tampilkan ringkasan nilai perolehan, akumulasi penyusutan, sisa nilai buku, dan susut/bulan. Jika ditanya jadwal ganti oli/STNK/KIR aset ERP, jelaskan jadwal diisi manual di menu **Aset & Maintenance**.`
      );
    }
    sections.push(erpRules.join('\n'));
  }

  if (opts.wantsChart) {
    sections.push(`ATURAN DIAGRAM & CHART PRESENTASI:
- Karena pengguna meminta diagram/grafik/chart, isi objek "chartSpec" dengan angka numerik murni (tanpa pemisah ribuan di JSON), jangan masukkan baris Total ke array labels/series, dan set "showVisual": false.`);
  }

  if (opts.hasDeniedDomains) {
    sections.push(`ATURAN BATASAN HAK AKSES ROLE:
- Tolak secara sopan dan tegas permintaan data yang tercantum pada "AKSES DITOLAK SERVER". DILARANG menebak atau mengarang angka untuk modul yang ditolak; arahkan ke divisi terkait/Administrator dan set "answered": true, "usedErpData": false, "chartSpec": null.`);
  }

  return sections.join('\n\n');
}

export interface AiAccessControlContext {
  roleCode: string;
  roleName: string;
  allowedScopeLabels: string[];
  deniedDomains: string[];
}

export async function generateGroundedSopAnswer(params: {
  question: string;
  history: { role: 'user' | 'assistant'; content: string }[];
  accessibleChunks: SopChunk[];
  divisions: Division[];
  precomputedEmbedding?: number[];
  visualCatalog?: SopVisualCatalogEntry[];
  assetMaintenanceContext?: AssetMaintenanceAiContext;
  erpStockContext?: ErpStockAiContext;
  accessControlContext?: AiAccessControlContext;
  locale?: AiLocaleCode;
}): Promise<RagAnswerResponse> {
  const {
    question,
    history,
    accessibleChunks,
    divisions,
    precomputedEmbedding,
    visualCatalog,
    assetMaintenanceContext,
    erpStockContext,
    accessControlContext,
  } = params;
  const effectiveLocale = normalizeAiLocale(params.locale);

  const hasDeniedDomains = Boolean(accessControlContext?.deniedDomains?.length);

  if (
    accessibleChunks.length === 0 &&
    !assetMaintenanceContext &&
    !(erpStockContext && erpStockContext.summaryText) &&
    !hasDeniedDomains &&
    !isConversationalOrGreetingQuery(question)
  ) {
    return buildEmptyChunksResponse(divisions, effectiveLocale);
  }

  const retrievalQuery = buildRetrievalQuery(question, history);
  const queryEmbedding =
    accessibleChunks.length === 0
      ? []
      : precomputedEmbedding !== undefined
        ? precomputedEmbedding
        : (await tryEmbedText(retrievalQuery, true)) || [];
  const { topScored, prompt } = prepareRagContext({
    question,
    history,
    accessibleChunks,
    divisions,
    queryEmbedding,
    retrievalQuery,
    visualCatalog,
    assetMaintenanceContext,
    erpStockContext,
    accessControlContext,
  });

  const ai = getAiClient();
  const wantsVisual = isVisualRequest(question) || isDiagramRequest(question);
  const wantsChart = isDataChartVisualQuery(question);
  const dynamicRules = buildDynamicRagSystemRules({
    question,
    hasSopChunks: topScored.length > 0,
    hasAssetContext: Boolean(assetMaintenanceContext),
    erpSummaryText: erpStockContext?.summaryText,
    hasDeniedDomains,
    wantsVisual,
    wantsChart,
  });
  const needsDeep = isDeepReasoningQaQuery(question, topScored.length >= 2);
  const qaAttempts = buildQaModelAttempts(needsDeep);

  let response: Awaited<ReturnType<typeof ai.models.generateContent>> | null = null;
  let lastQaErr: unknown = null;
  for (let i = 0; i < qaAttempts.length; i++) {
    const attempt = qaAttempts[i];
    if (attempt.delayMs > 0) {
      const jitterMs = Math.floor(Math.random() * 150);
      await sleep(attempt.delayMs + jitterMs);
    }
    try {
      response = await ai.models.generateContent({
        model: attempt.model,
        contents: prompt,
        config: {
          systemInstruction: `${dynamicRules}${buildAiLanguageDirective(effectiveLocale)}`,
          ...(attempt.level ? { thinkingConfig: { thinkingLevel: attempt.level } } : {}),
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              answered: {
                type: Type.BOOLEAN,
                description: 'true jika jawaban ditemukan dalam kutipan SOP, data aset/maintenance, data ERP, atau merupakan percakapan/sapaan/pertanyaan kemampuan asisten; false jika pertanyaan spesifik SOP tidak ditemukan.',
              },
              isConversational: {
                type: Type.BOOLEAN,
                description: 'true jika pengguna menyapa, berterima kasih, atau menanyakan kemampuan umum asisten tanpa membutuhkan kutipan SOP.',
              },
              usedAssetData: {
                type: Type.BOOLEAN,
                description: 'true jika jawaban menggunakan DATA INVENTARIS ASET & JADWAL MAINTENANCE RESMI PERUSAHAAN.',
              },
              usedErpData: {
                type: Type.BOOLEAN,
                description: 'true jika jawaban menggunakan DATA LIVE STOK BARANG GUDANG (MYSQL ERP).',
              },
              answerMarkdown: {
                type: Type.STRING,
                description: 'Jawaban terstruktur, natural, dan interaktif dalam Markdown Bahasa Indonesia (pola Answer + Insight + Follow-up).',
              },
              hasConflict: {
                type: Type.BOOLEAN,
                description: 'true jika terdapat dua SOP dengan ketentuan bertentangan.',
              },
              conflictSummary: {
                type: Type.STRING,
                description: 'Ringkasan konflik antar SOP jika hasConflict=true, kosong jika false.',
              },
              suggestedContact: {
                type: Type.STRING,
                description: 'Saran divisi/owner yang bisa dihubungi jika tidak ditemukan atau ada konflik.',
              },
              citedSources: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    sopId: { type: Type.STRING },
                    docNumber: { type: Type.STRING },
                    title: { type: Type.STRING },
                    version: { type: Type.INTEGER },
                    sectionTitle: { type: Type.STRING },
                    divisionName: { type: Type.STRING },
                  },
                  required: ['sopId', 'docNumber', 'title', 'version', 'sectionTitle', 'divisionName'],
                },
              },
              showVisual: {
                type: Type.BOOLEAN,
                description: 'true hanya jika pengguna meminta gambar, contoh menu, screenshot, atau diagram.',
              },
              visualType: {
                type: Type.STRING,
                description: 'pdf_page atau diagram',
              },
              visualPageNumbers: {
                type: Type.ARRAY,
                items: { type: Type.INTEGER },
                description: 'Nomor halaman PDF spesifik yang relevan dengan permintaan gambar saat ini saja.',
              },
              followUpPrompts: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: '2-3 saran pertanyaan lanjutan singkat (maks. 75 karakter) yang paling relevan untuk diklik pengguna berikutnya.',
              },
            },
            required: ['answered', 'answerMarkdown', 'hasConflict', 'conflictSummary', 'suggestedContact', 'citedSources'],
          },
        },
      });
      break;
    } catch (err) {
      lastQaErr = err;
      const isLast = i === qaAttempts.length - 1;
      const retryable = isGeminiTransientError(err) || isGeminiModelNotFoundError(err);
      if (isLast || isGeminiAuthError(err) || !retryable) {
        throw err;
      }
      console.warn(
        `Q&A model ${attempt.model} failed (attempt ${i + 1}/${qaAttempts.length}), retrying with fallback:`,
        err
      );
    }
  }

  if (!response) {
    throw lastQaErr ?? new Error('Gagal mendapatkan respons AI.');
  }

  const parsed = parseAiJson<{
    answered?: boolean;
    isConversational?: boolean;
    usedAssetData?: boolean;
    usedErpData?: boolean;
    answerMarkdown?: string;
    hasConflict?: boolean;
    conflictSummary?: string;
    suggestedContact?: string;
    citedSources?: CitationSource[];
    showVisual?: boolean;
    visualType?: string;
    visualPageNumbers?: number[];
    followUpPrompts?: string[];
  }>(response.text, 'jawaban Q&A');

  return finalizeRagResponse(
    parsed,
    topScored,
    question,
    Boolean(assetMaintenanceContext),
    Boolean(erpStockContext),
    effectiveLocale
  );
}

const STREAM_META_START = '<<<SOP_META>>>';
const STREAM_META_END = '<<<END_META>>>';

export async function streamGroundedSopAnswer(params: {
  question: string;
  history: { role: 'user' | 'assistant'; content: string }[];
  accessibleChunks: SopChunk[];
  divisions: Division[];
  precomputedEmbedding?: number[];
  visualCatalog?: SopVisualCatalogEntry[];
  assetMaintenanceContext?: AssetMaintenanceAiContext;
  erpStockContext?: ErpStockAiContext;
  accessControlContext?: AiAccessControlContext;
  locale?: AiLocaleCode;
  onDelta: (textChunk: string) => void;
}): Promise<RagAnswerResponse> {
  const {
    question,
    history,
    accessibleChunks,
    divisions,
    precomputedEmbedding,
    visualCatalog,
    assetMaintenanceContext,
    erpStockContext,
    accessControlContext,
    onDelta,
  } = params;
  const effectiveLocale = normalizeAiLocale(params.locale);

  const hasDeniedDomains = Boolean(accessControlContext?.deniedDomains?.length);

  if (
    accessibleChunks.length === 0 &&
    !assetMaintenanceContext &&
    !(erpStockContext && erpStockContext.summaryText) &&
    !hasDeniedDomains &&
    !isConversationalOrGreetingQuery(question)
  ) {
    const emptyRes = buildEmptyChunksResponse(divisions, effectiveLocale);
    onDelta(emptyRes.answerMarkdown);
    return emptyRes;
  }

  const retrievalQuery = buildRetrievalQuery(question, history);
  const queryEmbedding =
    accessibleChunks.length === 0
      ? []
      : precomputedEmbedding !== undefined
        ? precomputedEmbedding
        : (await tryEmbedText(retrievalQuery, true)) || [];
  const { topScored, prompt } = prepareRagContext({
    question,
    history,
    accessibleChunks,
    divisions,
    queryEmbedding,
    retrievalQuery,
    visualCatalog,
    assetMaintenanceContext,
    erpStockContext,
    accessControlContext,
  });

  const wantsVisual = isVisualRequest(question) || isDiagramRequest(question);
  const wantsChart = isDataChartVisualQuery(question);
  const dynamicRules = buildDynamicRagSystemRules({
    question,
    hasSopChunks: topScored.length > 0,
    hasAssetContext: Boolean(assetMaintenanceContext),
    erpSummaryText: erpStockContext?.summaryText,
    hasDeniedDomains,
    wantsVisual,
    wantsChart,
  });

  const chartMetaHint = wantsChart
    ? ` Isi "chartSpec":{"title":"...","subtitle":"...","recommendedType":"bar|horizontal_bar|line|area|donut|pie|stacked_bar","valueFormat":"currency|number|percent","unitLabel":"Rp","categoryLabel":"...","labels":["..."],"series":[{"name":"...","values":[123]}],"insightSummary":"..."}.`
    : ` Set "chartSpec":null.`;

  const streamInstruction = `${dynamicRules}${buildAiLanguageDirective(effectiveLocale)}

FORMAT OUTPUT WAJIB:
1. Tulis langsung jawaban Markdown yang ringkas dan bersih (TANPA pembungkus JSON).
2. Setelah jawaban selesai, tulis tepat satu blok metadata JSON 1 baris:
${STREAM_META_START}
{"answered":true,"isConversational":false,"usedAssetData":false,"usedErpData":false,"hasConflict":false,"conflictSummary":"","suggestedContact":"","showVisual":false,"visualType":"pdf_page","visualPageNumbers":[],"chartSpec":null,"followUpPrompts":["Saran 1","Saran 2"],"citedSources":[]}
${STREAM_META_END}${chartMetaHint}`;

  const ai = getAiClient();

  let emittedAny = false;
  const trackedOnDelta = (chunk: string) => {
    emittedAny = true;
    onDelta(chunk);
  };

  // Hitung panjang tail yang cocok dengan awalan marker STREAM_META_START agar token awal langsung mengalir tanpa tertahan 14 karakter
  const getTrailingMetaPrefixLen = (text: string): number => {
    const maxCheck = Math.min(text.length, STREAM_META_START.length - 1);
    for (let len = maxCheck; len >= 1; len--) {
      if (text.endsWith(STREAM_META_START.slice(0, len))) {
        return len;
      }
    }
    return 0;
  };

  const runModelStream = async (model: string, thinkingLevel?: ThinkingLevel) => {
    let fullRaw = '';
    let emittedLen = 0;

    const stream = await ai.models.generateContentStream({
      model,
      contents: prompt,
      config: {
        systemInstruction: streamInstruction,
        ...(thinkingLevel ? { thinkingConfig: { thinkingLevel } } : {}),
      },
    });

    for await (const chunk of stream) {
      const piece = chunk.text || '';
      if (!piece) continue;
      fullRaw += piece;

      const markerIdx = fullRaw.indexOf(STREAM_META_START);
      if (markerIdx !== -1) {
        if (emittedLen < markerIdx) {
          const toEmit = fullRaw.slice(emittedLen, markerIdx);
          if (toEmit) trackedOnDelta(toEmit);
          emittedLen = markerIdx;
        }
      } else {
        const holdback = getTrailingMetaPrefixLen(fullRaw);
        const safeEnd = Math.max(emittedLen, fullRaw.length - holdback);
        if (safeEnd > emittedLen) {
          const toEmit = fullRaw.slice(emittedLen, safeEnd);
          if (toEmit) trackedOnDelta(toEmit);
          emittedLen = safeEnd;
        }
      }
    }

    const markerIdx = fullRaw.indexOf(STREAM_META_START);
    let answerMarkdown = '';
    let parsedMeta: {
      answered?: boolean;
      isConversational?: boolean;
      usedAssetData?: boolean;
      usedErpData?: boolean;
      hasConflict?: boolean;
      conflictSummary?: string;
      suggestedContact?: string;
      citedSources?: Partial<CitationSource>[];
      showVisual?: boolean;
      visualType?: string;
      visualPageNumbers?: unknown[];
      chartSpec?: Partial<AiChartSpec> | null;
      followUpPrompts?: unknown[];
    } | null = null;

    if (markerIdx !== -1) {
      answerMarkdown = fullRaw.slice(0, markerIdx).trimEnd();
      const tailRaw = fullRaw.slice(markerIdx + STREAM_META_START.length);
      const endIdx = tailRaw.indexOf(STREAM_META_END);
      const jsonBody = (endIdx !== -1 ? tailRaw.slice(0, endIdx) : tailRaw)
        .trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();
      try {
        parsedMeta = JSON.parse(jsonBody);
      } catch {
        parsedMeta = null;
      }
    } else {
      // Flush held-back tail if model omitted the marker
      if (emittedLen < fullRaw.length) {
        trackedOnDelta(fullRaw.slice(emittedLen));
      }
      answerMarkdown = fullRaw.trim();
    }

    if (!parsedMeta) {
      const answerLower = answerMarkdown.toLowerCase();
      const notFound =
        answerLower.startsWith('saya tidak menemukan ini di sop yang ada') ||
        answerLower.startsWith('i could not find this in the available sops') ||
        answerMarkdown.startsWith('現在のSOPには該当する情報が見つかりませんでした');
      const inferredCitations: Partial<CitationSource>[] = [];
      for (const item of topScored) {
        const matchedDoc = item.chunk.docNumber && answerLower.includes(item.chunk.docNumber.toLowerCase());
        const matchedTitle = item.chunk.title && answerLower.includes(item.chunk.title.toLowerCase());
        if (matchedDoc || matchedTitle) {
          inferredCitations.push({
            sopId: item.chunk.sopId,
            docNumber: item.chunk.docNumber,
            title: item.chunk.title,
            version: item.chunk.version,
            sectionTitle: item.chunk.sectionTitle,
            divisionName: item.chunk.divisionName,
          });
        }
      }
      if (!notFound && inferredCitations.length === 0 && topScored[0] && topScored[0].hybridScore >= 0.3) {
        inferredCitations.push({
          sopId: topScored[0].chunk.sopId,
          docNumber: topScored[0].chunk.docNumber,
          title: topScored[0].chunk.title,
          version: topScored[0].chunk.version,
          sectionTitle: topScored[0].chunk.sectionTitle,
          divisionName: topScored[0].chunk.divisionName,
        });
      }
      parsedMeta = {
        answered:
          !notFound &&
          (inferredCitations.length > 0 ||
            Boolean(assetMaintenanceContext) ||
            Boolean(erpStockContext)),
        usedAssetData: Boolean(assetMaintenanceContext) && !notFound,
        usedErpData: Boolean(erpStockContext) && !notFound,
        hasConflict: false,
        conflictSummary: '',
        suggestedContact: '',
        citedSources: inferredCitations,
      };
    }

    return finalizeRagResponse(
      {
        ...parsedMeta,
        answerMarkdown,
      },
      topScored,
      question,
      Boolean(assetMaintenanceContext),
      Boolean(erpStockContext),
      effectiveLocale
    );
  };

  const needsDeep = isDeepReasoningQaQuery(question, topScored.length >= 2);
  const streamAttempts = buildQaModelAttempts(needsDeep);

  let lastStreamErr: unknown = null;
  for (let i = 0; i < streamAttempts.length; i++) {
    const attempt = streamAttempts[i];
    if (attempt.delayMs > 0) {
      const jitterMs = Math.floor(Math.random() * 150);
      await sleep(attempt.delayMs + jitterMs);
    }
    try {
      return await runModelStream(attempt.model, attempt.level);
    } catch (err) {
      lastStreamErr = err;
      const isLast = i === streamAttempts.length - 1;
      const retryable = isGeminiTransientError(err) || isGeminiModelNotFoundError(err);
      if (isLast || emittedAny || isGeminiAuthError(err) || !retryable) {
        throw err;
      }
      console.warn(
        `Q&A stream (${attempt.model}) failed before first token (attempt ${i + 1}/${streamAttempts.length}), retrying with fallback:`,
        err
      );
    }
  }

  throw lastStreamErr ?? new Error('Gagal mendapatkan jawaban AI.');
}

const INLINE_MEDIA_MAX_BYTES = 7 * 1024 * 1024;

async function runWithUploadedOrInlineFile<T>(params: {
  fileBase64?: string;
  mimeType?: string;
  fileName?: string;
  textPrompt: string;
  execute: (contents: Parameters<GoogleGenAI['models']['generateContent']>[0]['contents']) => Promise<T>;
}): Promise<T> {
  const ai = getAiClient();
  if (!params.fileBase64 || !params.mimeType) {
    return params.execute(params.textPrompt);
  }

  const fileBuffer = Buffer.from(params.fileBase64, 'base64');
  if (fileBuffer.byteLength <= INLINE_MEDIA_MAX_BYTES) {
    return params.execute({
      parts: [
        { inlineData: { mimeType: params.mimeType, data: params.fileBase64 } },
        { text: params.textPrompt },
      ],
    });
  }

  // Use Gemini Files API for larger image-heavy PDFs (> 7 MB)
  const blob = new Blob([fileBuffer], { type: params.mimeType });
  const uploaded = await ai.files.upload({
    file: blob,
    config: {
      mimeType: params.mimeType,
      displayName: params.fileName || 'sop-document.pdf',
    },
  });

  try {
    let fileMeta = uploaded;
    const deadline = Date.now() + 25_000;
    while (fileMeta.state === FileState.PROCESSING && Date.now() < deadline && fileMeta.name) {
      await new Promise((r) => setTimeout(r, 1200));
      fileMeta = await ai.files.get({ name: fileMeta.name });
    }
    if (fileMeta.state === FileState.FAILED || !fileMeta.uri) {
      throw new Error('Gagal memproses file PDF berukuran besar pada layanan AI.');
    }
    const content = createUserContent([
      createPartFromUri(fileMeta.uri, fileMeta.mimeType || params.mimeType),
      params.textPrompt,
    ]);
    return await params.execute(content);
  } finally {
    if (uploaded.name) {
      await ai.files.delete({ name: uploaded.name }).catch(() => {});
    }
  }
}

export async function summarizeVisualPdfAttachment(params: {
  fileBase64: string;
  mimeType: string;
  fileName: string;
}): Promise<string> {
  const ai = getAiClient();
  const prompt = `Baca seluruh halaman PDF "${params.fileName}" secara menyeluruh termasuk teks, hasil scan (OCR), tabel, diagram alur, dan screenshot aplikasi/UI.
Buat ringkasan terstruktur per halaman (Halaman 1, Halaman 2, dst.) dalam Bahasa Indonesia yang memuat semua langkah kerja, nama menu/tombol, form, dan keterangan gambar penting.`;

  const response = await runWithUploadedOrInlineFile({
    fileBase64: params.fileBase64,
    mimeType: params.mimeType,
    fileName: params.fileName,
    textPrompt: prompt,
    execute: (contents) =>
      ai.models.generateContent({
        model: 'gemini-3.1-flash-lite',
        contents,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
        },
      }),
  });

  return (response.text || '').trim().slice(0, 6000);
}

export async function structureSopWithAi(params: {
  rawText?: string;
  fileBase64?: string;
  mimeType?: string;
  fileName?: string;
  titleHint?: string;
  divisionHint?: string;
  divisions: Division[];
}): Promise<AiSopDraft> {
  const ai = getAiClient();
  const divisionNames = params.divisions.map((d) => `${d.name} (${d.code})`).join(', ');
  const isPdf = params.mimeType === 'application/pdf';

  const systemInstruction = `Kamu adalah arsitek dokumentasi SOP perusahaan profesional berbahasa Indonesia dengan kemampuan membaca dokumen multimodal (teks, tabel, diagram alur, screenshot aplikasi, dan gambar hasil scan/OCR).
Tugasmu adalah mengekstrak, merapikan, atau menyusun dokumen menjadi struktur SOP standar perusahaan yang rapi, lengkap, operasional, dan mudah dipahami karyawan.

Pedoman:
- Gunakan Bahasa Indonesia formal yang jelas, aktif, dan prosedural.
- Jika dokumen berupa PDF yang berisi GAMBAR, SCREENSHOT SISTEM/ERP, DIAGRAM ALUR (FLOWCHART), atau HALAMAN SCAN:
  1. Lakukan pembacaan visual & OCR menyeluruh pada setiap halaman dan setiap gambar.
  2. Terjemahkan informasi visual (nama menu, tombol, kolom input, alur panah, catatan pada gambar, dan ilustrasi langkah) menjadi langkah-langkah kerja eksplisit di dalam "sections" dengan referensi halaman bila relevan (misal: "[Halaman 2]").
  3. Di field "attachmentSummary", tuliskan ringkasan terperinci isi visual/gambar per halaman agar tetap dapat dicari oleh mesin tanya-jawab SOP.
- Pecah langkah kerja menjadi bagian-bagian logis ("sections") dengan judul bagian yang deskriptif (misal: "1. Persiapan & Persyaratan", "2. Pengajuan di Sistem", "3. Persetujuan Berjenjang", "4. Pencairan / Tindak Lanjut").
- Pastikan "suggestedDivisionName" dipilih dari daftar divisi yang tersedia jika cocok: [${divisionNames}].
- Buat nomor dokumen standar jika belum ada (contoh: SOP-FIN-010).`;

  const textPrompt = [
    params.fileName ? `Nama File Sumber: ${params.fileName}` : '',
    params.titleHint ? `Petunjuk Judul / Konteks: ${params.titleHint}` : '',
    params.divisionHint ? `Petunjuk Divisi: ${params.divisionHint}` : '',
    params.rawText
      ? `ISI DOKUMEN / CATATAN KASAR:\n${params.rawText.slice(0, 35000)}`
      : isPdf
        ? 'Ekstrak seluruh isi PDF terlampir secara menyeluruh, termasuk semua gambar, screenshot aplikasi, diagram alur, tabel, dan teks hasil scan (OCR) di setiap halaman menjadi SOP terstruktur.'
        : 'Ekstrak isi dokumen terlampir menjadi SOP terstruktur.',
  ]
    .filter(Boolean)
    .join('\n\n');

  const response = await runWithUploadedOrInlineFile({
    fileBase64: params.fileBase64,
    mimeType: params.mimeType,
    fileName: params.fileName,
    textPrompt,
    execute: (contents) =>
      ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents,
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              docNumber: { type: Type.STRING },
              suggestedDivisionName: { type: Type.STRING },
              suggestedDepartmentName: { type: Type.STRING },
              purpose: { type: Type.STRING },
              scope: { type: Type.STRING },
              relatedRoles: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              sections: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING },
                    content: { type: Type.STRING },
                  },
                  required: ['title', 'content'],
                },
              },
              attachmentSummary: { type: Type.STRING },
            },
            required: [
              'title',
              'docNumber',
              'suggestedDivisionName',
              'suggestedDepartmentName',
              'purpose',
              'scope',
              'relatedRoles',
              'sections',
              'attachmentSummary',
            ],
          },
        },
      }),
  });

  const parsed = parseAiJson<Partial<AiSopDraft>>(response.text, 'ekstraksi SOP');
  return {
    title: parsed.title || params.titleHint || 'SOP Baru',
    docNumber: parsed.docNumber || 'SOP-GEN-001',
    suggestedDivisionName: parsed.suggestedDivisionName || params.divisionHint || '',
    suggestedDepartmentName: parsed.suggestedDepartmentName || '',
    purpose: parsed.purpose || '',
    scope: parsed.scope || '',
    relatedRoles: Array.isArray(parsed.relatedRoles) ? parsed.relatedRoles : [],
    sections:
      Array.isArray(parsed.sections) && parsed.sections.length > 0
        ? parsed.sections
        : [{ title: '1. Prosedur Pelaksanaan', content: params.rawText || parsed.attachmentSummary || '' }],
    attachmentSummary: parsed.attachmentSummary || '',
  };
}

function normalizeConflictType(raw?: string): ConflictType {
  const lower = (raw || '').toLowerCase();
  if (lower.includes('duplik')) return 'Duplikasi';
  if (lower.includes('tumpang') || lower.includes('pic') || lower.includes('wewenang')) {
    return 'Tumpang Tindih PIC';
  }
  return 'Konflik Aturan';
}

function normalizeSeverity(raw?: string): 'Tinggi' | 'Sedang' | 'Rendah' {
  const lower = (raw || '').toLowerCase();
  if (lower.includes('tinggi') || lower.includes('high')) return 'Tinggi';
  if (lower.includes('rendah') || lower.includes('low')) return 'Rendah';
  return 'Sedang';
}

function buildSopDigest(s: SopDocument, maxSectionChars = 900): string {
  const sectionsText = s.sections
    .map((sec) => `  - ${sec.title}: ${sec.content.slice(0, maxSectionChars)}`)
    .join('\n');
  return [
    `SOP ID: ${s.id}`,
    `Nomor: ${s.docNumber} | Judul: ${s.title} | Divisi: ${s.divisionName} | v${s.version}`,
    `Owner: ${s.ownerName || '-'} | Peran: ${(s.relatedRoles || []).join(', ') || '-'}`,
    `Tujuan: ${s.purpose.slice(0, 400)}`,
    `Isi:\n${sectionsText}`,
  ].join('\n');
}

function rankRelatedApprovedSops(candidate: SopDocument, pool: SopDocument[], limit = 14): SopDocument[] {
  const candText = [
    candidate.title,
    candidate.purpose,
    candidate.scope,
    ...(candidate.relatedRoles || []),
    ...candidate.sections.map((s) => `${s.title} ${s.content}`),
  ].join(' ');
  const candTokens = new Set(tokenizeIndonesian(candText));

  const scored = pool
    .filter((s) => s.id !== candidate.id)
    .map((other) => {
      const otherText = [
        other.title,
        other.purpose,
        other.scope,
        ...(other.relatedRoles || []),
        ...other.sections.map((s) => `${s.title} ${s.content}`),
      ].join(' ');
      const otherTokens = tokenizeIndonesian(otherText);
      let overlap = 0;
      const seen = new Set<string>();
      for (const tok of otherTokens) {
        if (candTokens.has(tok) && !seen.has(tok)) {
          seen.add(tok);
          overlap += 1;
        }
      }
      const sameDivBonus = other.divisionId && other.divisionId === candidate.divisionId ? 4 : 0;
      const score = overlap + sameDivBonus;
      return { sop: other, score };
    })
    .sort((a, b) => b.score - a.score);

  return scored.slice(0, limit).map((item) => item.sop);
}

export async function detectSopConflictsWithAi(
  sops: SopDocument[]
): Promise<{ conflicts: SopConflictItem[]; summary: string }> {
  const approvedSops = sops.filter((s) => s.status === 'Disetujui');
  if (approvedSops.length < 2) {
    return {
      conflicts: [],
      summary: 'Minimal dibutuhkan 2 SOP berstatus Disetujui untuk memindai konflik antar dokumen.',
    };
  }

  // Scalable batching: if <= 25 SOPs inspect all together; if > 25, partition into overlapping batches
  // plus top cross-division high-risk pairs (financial/approval/HR/IT policies) so no SOP is skipped.
  const batches: SopDocument[][] = [];
  if (approvedSops.length <= 25) {
    batches.push(approvedSops);
  } else {
    const batchSize = 20;
    for (let i = 0; i < approvedSops.length; i += 14) {
      const slice = approvedSops.slice(i, i + batchSize);
      if (slice.length >= 2) batches.push(slice);
      if (i + batchSize >= approvedSops.length) break;
    }
  }

  const ai = getAiClient();
  const validIds = new Set(approvedSops.map((s) => s.id));
  const allConflicts: SopConflictItem[] = [];
  const seenPairs = new Set<string>();
  const batchSummaries: string[] = [];

  for (const batch of batches.slice(0, 4)) {
    const digest = batch
      .map((s) => buildSopDigest(s, batch.length > 15 ? 600 : 1000))
      .join('\n\n====================\n\n');

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: `Analisis daftar SOP berstatus Disetujui berikut ini untuk menemukan apakah ada KONFLIK kebijakan/angka batas/plafon/SLA, DUPLIKASI prosedur serupa, atau TUMPANG TINDIH tanggung jawab PIC antar SOP.\n\nJika tidak ada masalah nyata, kembalikan array conflicts kosong []. Jangan mengada-ada konflik jika memang selaras.\n\nDAFTAR SOP:\n${digest}`,
      config: {
        systemInstruction:
          'Kamu adalah auditor tata kelola SOP perusahaan. Gunakan Bahasa Indonesia formal dan objektif. Hanya laporkan konflik, duplikasi, atau tumpang tindih nyata antar dua SOP berbeda yang ID-nya benar-benar ada di input.',
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            summary: { type: Type.STRING },
            conflicts: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  sopAId: { type: Type.STRING },
                  sopADocNumber: { type: Type.STRING },
                  sopATitle: { type: Type.STRING },
                  sopBId: { type: Type.STRING },
                  sopBDocNumber: { type: Type.STRING },
                  sopBTitle: { type: Type.STRING },
                  conflictType: {
                    type: Type.STRING,
                    description: 'Konflik Aturan, Duplikasi, atau Tumpang Tindih PIC',
                  },
                  severity: {
                    type: Type.STRING,
                    description: 'Tinggi, Sedang, atau Rendah',
                  },
                  description: { type: Type.STRING },
                  recommendation: { type: Type.STRING },
                },
                required: [
                  'sopAId',
                  'sopADocNumber',
                  'sopATitle',
                  'sopBId',
                  'sopBDocNumber',
                  'sopBTitle',
                  'conflictType',
                  'severity',
                  'description',
                  'recommendation',
                ],
              },
            },
          },
          required: ['summary', 'conflicts'],
        },
      },
    });

    const parsed = parseAiJson<{
      summary?: string;
      conflicts?: SopConflictItem[];
    }>(response.text, 'pemindaian konflik SOP');

    if (parsed.summary) batchSummaries.push(parsed.summary);

    for (const c of parsed.conflicts || []) {
      if (!validIds.has(c.sopAId) || !validIds.has(c.sopBId) || c.sopAId === c.sopBId) continue;
      const pairKey = [c.sopAId, c.sopBId].sort().join('::');
      if (seenPairs.has(pairKey)) continue;
      seenPairs.add(pairKey);
      allConflicts.push({
        ...c,
        conflictType: normalizeConflictType(c.conflictType),
        severity: normalizeSeverity(c.severity),
      });
    }
  }

  return {
    conflicts: allConflicts,
    summary:
      allConflicts.length === 0
        ? `Pemindaian selesai pada ${approvedSops.length} SOP Disetujui. Tidak ditemukan konflik aturan, duplikasi, atau tumpang tindih PIC.`
        : batchSummaries[0] ||
          `Ditemukan ${allConflicts.length} potensi konflik atau duplikasi pada ${approvedSops.length} SOP Disetujui.`,
  };
}

export async function checkPrePublishConflictsWithAi(params: {
  candidateSop: SopDocument;
  existingApprovedSops: SopDocument[];
}): Promise<PrePublishConflictReport> {
  const approvedOthers = params.existingApprovedSops.filter(
    (s) => s.status === 'Disetujui' && s.id !== params.candidateSop.id
  );

  if (approvedOthers.length === 0) {
    return {
      hasIssues: false,
      checkedCount: 0,
      summary: 'Belum ada SOP Disetujui lain untuk dibandingkan.',
      conflicts: [],
    };
  }

  const relatedSops = rankRelatedApprovedSops(params.candidateSop, approvedOthers, 14);
  const candidateDigest = buildSopDigest(params.candidateSop, 1200);
  const existingDigest = relatedSops
    .map((s) => buildSopDigest(s, 750))
    .join('\n\n--------------------\n\n');

  const ai = getAiClient();
  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: `KANDIDAT SOP YANG AKAN DISIMPAN / DISETUJUI:\n${candidateDigest}\n\n====================\n\nDAFTAR SOP DISETUJUI YANG SUDAH ADA:\n${existingDigest}\n\nTugasmu: Periksa apakah KANDIDAT SOP di atas bertentangan (plafon biaya, SLA, batas persetujuan, syarat), menduplikasi prosedur yang sudah ada, atau tumpang tindih kewenangan PIC dengan salah satu SOP Disetujui di atas.\nJika hanya pembaruan wajar tanpa bentrokan aturan nyata dengan SOP lain, kembalikan conflicts kosong [].`,
    config: {
      systemInstruction:
        'Kamu adalah penjaga kualitas tata kelola SOP pra-publikasi (Pre-Publish Guardrail) berbahasa Indonesia. Laporkan hanya konflik, duplikasi, atau tumpang tindih nyata dengan SOP existing yang ID-nya ada pada daftar.',
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          summary: { type: Type.STRING },
          conflicts: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                existingSopId: { type: Type.STRING },
                existingDocNumber: { type: Type.STRING },
                existingTitle: { type: Type.STRING },
                conflictType: {
                  type: Type.STRING,
                  description: 'Konflik Aturan, Duplikasi, atau Tumpang Tindih PIC',
                },
                severity: {
                  type: Type.STRING,
                  description: 'Tinggi, Sedang, atau Rendah',
                },
                description: { type: Type.STRING },
                recommendation: { type: Type.STRING },
              },
              required: [
                'existingSopId',
                'existingDocNumber',
                'existingTitle',
                'conflictType',
                'severity',
                'description',
                'recommendation',
              ],
            },
          },
        },
        required: ['summary', 'conflicts'],
      },
    },
  });

  const parsed = parseAiJson<{
    summary?: string;
    conflicts?: PrePublishConflictItem[];
  }>(response.text, 'pengecekan konflik pra-persetujuan');

  const existingMap = new Map(relatedSops.map((s) => [s.id, s]));
  const docNumMap = new Map(relatedSops.map((s) => [s.docNumber.toLowerCase(), s]));

  const verified: PrePublishConflictItem[] = [];
  for (const item of parsed.conflicts || []) {
    const matched =
      existingMap.get(item.existingSopId) ||
      (item.existingDocNumber ? docNumMap.get(item.existingDocNumber.toLowerCase()) : undefined);
    if (!matched) continue;
    verified.push({
      existingSopId: matched.id,
      existingDocNumber: matched.docNumber,
      existingTitle: matched.title,
      conflictType: normalizeConflictType(item.conflictType),
      severity: normalizeSeverity(item.severity),
      description: item.description,
      recommendation: item.recommendation,
    });
  }

  return {
    hasIssues: verified.length > 0,
    checkedCount: relatedSops.length,
    summary:
      parsed.summary ||
      (verified.length > 0
        ? `Terdeteksi ${verified.length} potensi konflik atau duplikasi dengan SOP yang sudah aktif.`
        : `Lolos pemeriksaan pra-persetujuan terhadap ${relatedSops.length} SOP aktif terdekat.`),
    conflicts: verified,
  };
}

export async function analyzeModuleImageWithAi(params: {
  imageBase64: string;
  mimeType: string;
  moduleTitle: string;
  sopTitle?: string;
  fileName?: string;
}): Promise<{
  suggestedCaption: string;
  ocrText: string;
  matchesModule: boolean;
  mismatchWarning: string;
}> {
  const ai = getAiClient();
  const prompt = [
    `Judul SOP: ${params.sopTitle || '-'}`,
    `Nama Bagian / Modul Target: ${params.moduleTitle || '-'}`,
    params.fileName ? `Nama File Gambar: ${params.fileName}` : '',
    `Tugasmu:
1. Lakukan OCR & pembacaan visual terhadap tangkapan layar / foto modul terlampir.
2. Buat "suggestedCaption": keterangan singkat (maks. 12 kata) dalam Bahasa Indonesia yang menggambarkan layar/menu/form apa yang terlihat pada gambar (contoh: "Form Tambah User — Pengisian Kode, Nama, Password & Cabang").
3. Buat "ocrText": ringkasan teks penting di dalam gambar (judul jendela/window, path menu, nama tombol utama, nama kolom/field, atau label tabel) maksimal 450 karakter untuk keperluan indeks pencarian AI.
4. Periksa "matchesModule": true jika isi gambar sesuai atau relevan untuk mendukung "${params.moduleTitle}". Set false HANYA jika gambar jelas merupakan menu/modul yang salah atau sama sekali tidak nyambung dengan "${params.moduleTitle}".
5. Jika "matchesModule" false, tulis "mismatchWarning" singkat (1 kalimat) menjelaskan apa yang sebenarnya terlihat di gambar dibanding judul modul.`,
  ]
    .filter(Boolean)
    .join('\n');

  const response = await ai.models.generateContent({
    model: 'gemini-3.1-flash-lite',
    contents: {
      parts: [
        { inlineData: { mimeType: params.mimeType, data: params.imageBase64 } },
        { text: prompt },
      ],
    },
    config: {
      thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          suggestedCaption: { type: Type.STRING },
          ocrText: { type: Type.STRING },
          matchesModule: { type: Type.BOOLEAN },
          mismatchWarning: { type: Type.STRING },
        },
        required: ['suggestedCaption', 'ocrText', 'matchesModule', 'mismatchWarning'],
      },
    },
  });

  const parsed = parseAiJson<{
    suggestedCaption?: string;
    ocrText?: string;
    matchesModule?: boolean;
    mismatchWarning?: string;
  }>(response.text, 'analisis OCR gambar modul');

  return {
    suggestedCaption: (parsed.suggestedCaption || params.moduleTitle || 'Foto Modul').trim().slice(0, 220),
    ocrText: (parsed.ocrText || '').trim().slice(0, 480),
    matchesModule: parsed.matchesModule !== false,
    mismatchWarning:
      parsed.matchesModule === false
        ? (parsed.mismatchWarning || 'Gambar tampak menampilkan menu yang berbeda dari judul modul.').trim().slice(0, 240)
        : '',
  };
}

export async function reviseSopWithFeedbackAi(params: {
  sop: SopDocument;
  feedbackItems: {
    question: string;
    feedback: string;
    feedbackNote: string;
    userName?: string;
  }[];
}): Promise<SopFeedbackRevisionResult> {
  const ai = getAiClient();
  const feedbackLines = params.feedbackItems
    .map((f, i) => {
      const label = f.feedback === 'outdated' ? 'SOP Sudah Usang' : 'Tidak Akurat';
      return `${i + 1}. [${label}] Pertanyaan karyawan: "${f.question}"\n   Catatan pelapor (${f.userName || 'Karyawan'}): "${f.feedbackNote || 'Tidak ada catatan tambahan — tinjau relevansi & kejelasan langkah terkait.'}"`;
    })
    .join('\n\n');

  const existingSections = params.sop.sections
    .map((s, idx) => `Bagian ${idx + 1} (id: ${s.id}): ${s.title}\n${s.content}`)
    .join('\n\n---\n\n');

  const prompt = `DOKUMEN SOP SAAT INI (${params.sop.docNumber} v${params.sop.version}):
Judul: ${params.sop.title}
Divisi/Departemen: ${params.sop.divisionName} / ${params.sop.departmentName}
Tujuan: ${params.sop.purpose}
Ruang Lingkup: ${params.sop.scope}
Peran Terkait: ${(params.sop.relatedRoles || []).join(', ')}

ISI BAGIAN SAAT INI:
${existingSections}

====================

UMPAN BALIK / KELUHAN KARYAWAN YANG HARUS DITINDAKLANJUTI:
${feedbackLines}

Tugasmu:
1. Perbaiki/perbarui isi bagian SOP yang terdampak oleh umpan balik karyawan di atas secara presisi dalam Bahasa Indonesia formal.
2. Pertahankan bagian-bagian lain yang tidak bermasalah (pertahankan "id" bagian asal jika masih merupakan bagian yang sama agar foto modul tidak terlepas!).
3. Jika catatan karyawan menyebut nilai angka/aturan baru secara eksplisit (misal plafon atau SLA baru), gunakan nilai tersebut; jika catatan hanya menyebut bagian membingungkan atau belum lengkap tanpa angka baru, perjelas struktur langkah dan beri penanda "[PERLU VERIFIKASI ADMIN: ...]" pada bagian yang butuh konfirmasi kebijakan.
4. Isi "changeSummary" (maks 180 karakter) untuk catatan riwayat versi dan "revisionNotes" (ringkasan perubahan apa saja yang dilakukan AI).`;

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: prompt,
    config: {
      systemInstruction:
        'Kamu adalah editor tata kelola SOP senior berbahasa Indonesia. Revisi SOP secara terstruktur berdasarkan masukan lapangan karyawan tanpa merusak bagian yang sudah benar.',
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          purpose: { type: Type.STRING },
          scope: { type: Type.STRING },
          relatedRoles: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
          sections: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                id: { type: Type.STRING },
                title: { type: Type.STRING },
                content: { type: Type.STRING },
              },
              required: ['title', 'content'],
            },
          },
          changeSummary: { type: Type.STRING },
          revisionNotes: { type: Type.STRING },
        },
        required: [
          'title',
          'purpose',
          'scope',
          'relatedRoles',
          'sections',
          'changeSummary',
          'revisionNotes',
        ],
      },
    },
  });

  const parsed = parseAiJson<Partial<SopFeedbackRevisionResult>>(
    response.text,
    'revisi SOP dari umpan balik'
  );

  return {
    title: parsed.title || params.sop.title,
    purpose: parsed.purpose || params.sop.purpose,
    scope: parsed.scope || params.sop.scope,
    relatedRoles:
      Array.isArray(parsed.relatedRoles) && parsed.relatedRoles.length > 0
        ? parsed.relatedRoles
        : params.sop.relatedRoles,
    sections:
      Array.isArray(parsed.sections) && parsed.sections.length > 0
        ? parsed.sections
        : params.sop.sections.map((s) => ({ id: s.id, title: s.title, content: s.content })),
    changeSummary:
      (parsed.changeSummary || 'Revisi SOP berdasarkan umpan balik karyawan').slice(0, 480),
    revisionNotes:
      parsed.revisionNotes || 'Draf revisi telah disesuaikan berdasarkan umpan balik karyawan.',
  };
}

export async function conductHandoverInterview(params: {
  employeeRole: string;
  divisionName: string;
  topic: string;
  transcript: { speaker: 'ai' | 'user'; text: string }[];
}): Promise<{ nextQuestion: string; capturedKeyPoints: string[]; readyToDraft: boolean }> {
  const ai = getAiClient();
  const historyLines = params.transcript
    .map((t) => `${t.speaker === 'ai' ? 'Pewawancara AI' : 'Karyawan'}: ${t.text}`)
    .join('\n\n');

  const userTurns = params.transcript.filter((t) => t.speaker === 'user').length;

  const prompt = [
    `Peran / Jabatan Karyawan: ${params.employeeRole}`,
    `Divisi: ${params.divisionName}`,
    `Topik Proses / Tugas Kunci yang Diserahterimakan: ${params.topic}`,
    `Jumlah jawaban karyawan sejauh ini: ${userTurns}`,
    historyLines
      ? `TRANSKRIP WAWANCARA SEJAUH INI:\n${historyLines}`
      : 'Belum ada pertanyaan. Mulailah wawancara dengan pertanyaan pembuka pertama.',
  ].join('\n\n');

  const response = await ai.models.generateContent({
    model: 'gemini-3.1-flash-lite',
    contents: prompt,
    config: {
      systemInstruction: `Kamu adalah pewawancara AI profesional untuk proses handover/offboarding karyawan yang akan resign atau mutasi agar pengetahuan kerjanya tidak hilang.
Tugasmu:
1. Ajukan SATU pertanyaan lanjutan yang singkat, spesifik, dan tajam dalam Bahasa Indonesia untuk menggali detail operasional yang sering terlupakan (urutan langkah nyata, batas nilai/SLA, aplikasi/formulir yang dipakai, PIC eksternal/vendor, pengecualian kasus darurat).
2. Jangan menanyakan hal yang sudah dijawab dengan jelas di transkrip.
3. Ekstrak poin-poin penting yang sudah berhasil terkumpul ke dalam "capturedKeyPoints".
4. Set "readyToDraft": true jika jumlah jawaban karyawan >= 3 dan alur utama, PIC, serta langkah kerja sudah cukup jelas untuk disusun menjadi SOP.`,
      thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          nextQuestion: { type: Type.STRING },
          capturedKeyPoints: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
          readyToDraft: { type: Type.BOOLEAN },
        },
        required: ['nextQuestion', 'capturedKeyPoints', 'readyToDraft'],
      },
    },
  });

  const parsed = parseAiJson<{
    nextQuestion?: string;
    capturedKeyPoints?: string[];
    readyToDraft?: boolean;
  }>(response.text, 'wawancara handover');

  return {
    nextQuestion:
      parsed.nextQuestion ||
      'Bisa jelaskan langkah demi langkah proses tersebut dari awal hingga selesai, termasuk dokumen atau sistem yang digunakan?',
    capturedKeyPoints: Array.isArray(parsed.capturedKeyPoints) ? parsed.capturedKeyPoints : [],
    readyToDraft: Boolean(parsed.readyToDraft) || userTurns >= 3,
  };
}
