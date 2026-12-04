import { createPartFromUri, createUserContent, FileState, GoogleGenAI, Type } from '@google/genai';
import { formatGeminiErrorMessage, isGeminiAuthError, isGeminiTransientError } from './ai.ts';
import type {
  MeetingLanguageCode,
  MeetingRecordingAnalysis,
  MeetingSopCandidate,
  MeetingTranscriptSegment,
} from '../src/types/sop.ts';

let cachedAudioAi: GoogleGenAI | null = null;
let cachedAudioKey: string | null = null;

function getAudioAiClient(): GoogleGenAI {
  const raw = (process.env.GEMINI_API_KEY || '')
    .trim()
    .replace(/^GEMINI_API_KEY\s*=\s*/i, '')
    .replace(/^["']+|["']+$/g, '')
    .trim();
  if (!raw || raw === 'MY_GEMINI_API_KEY') {
    throw new Error(
      'GEMINI_API_KEY belum dikonfigurasi. Silakan periksa API key di Settings > Secrets.'
    );
  }
  if (cachedAudioAi && cachedAudioKey === raw) {
    return cachedAudioAi;
  }
  cachedAudioKey = raw;
  cachedAudioAi = new GoogleGenAI({
    apiKey: raw,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
  return cachedAudioAi;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const ALLOWED_AUDIO_MIMES: Record<string, string> = {
  'audio/webm': 'audio/webm',
  'video/webm': 'audio/webm',
  'audio/ogg': 'audio/ogg',
  'audio/opus': 'audio/ogg',
  'audio/mp3': 'audio/mp3',
  'audio/mpeg': 'audio/mp3',
  'audio/wav': 'audio/wav',
  'audio/x-wav': 'audio/wav',
  'audio/wave': 'audio/wav',
  'audio/mp4': 'audio/mp4',
  'audio/m4a': 'audio/mp4',
  'audio/x-m4a': 'audio/mp4',
  'video/mp4': 'audio/mp4',
  'audio/aac': 'audio/aac',
  'audio/flac': 'audio/flac',
  'audio/x-flac': 'audio/flac',
};

const EXT_TO_AUDIO_MIME: Record<string, string> = {
  '.webm': 'audio/webm',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.mp3': 'audio/mp3',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.mp4': 'audio/mp4',
  '.aac': 'audio/aac',
  '.flac': 'audio/flac',
};

export function resolveAllowedAudioMime(rawMime: string, fileName: string): string | null {
  const baseMime = (rawMime || '').split(';')[0].trim().toLowerCase();
  if (baseMime && ALLOWED_AUDIO_MIMES[baseMime]) {
    return ALLOWED_AUDIO_MIMES[baseMime];
  }
  const lower = (fileName || '').toLowerCase();
  for (const [ext, mapped] of Object.entries(EXT_TO_AUDIO_MIME)) {
    if (lower.endsWith(ext)) return mapped;
  }
  return null;
}

function formatOffsetLabel(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return hrs > 0 ? `${pad(hrs)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

const LANGUAGE_LABELS: Record<'id' | 'en' | 'ja', string> = {
  id: 'Bahasa Indonesia',
  en: 'English',
  ja: '日本語 (Japanese)',
};

export interface TranscribeAudioChunkInput {
  audioBuffer: Buffer;
  mimeType: string;
  fileName: string;
  chunkIndex: number;
  totalChunks: number;
  offsetSeconds: number;
  meetingTitle: string;
  participantNames: string[];
  expectedLanguages: string[];
}

export interface TranscribeAudioChunkResult {
  rawTranscript: string;
  chunkIndex: number;
  offsetSeconds: number;
}

export async function transcribeMeetingAudioChunk(
  input: TranscribeAudioChunkInput
): Promise<TranscribeAudioChunkResult> {
  const ai = getAudioAiClient();
  const normalizedMime = resolveAllowedAudioMime(input.mimeType, input.fileName);
  if (!normalizedMime) {
    throw new Error(
      'Format file audio tidak didukung. Gunakan format MP3, WAV, M4A, WEBM, OGG, AAC, atau FLAC.'
    );
  }
  if (!input.audioBuffer || input.audioBuffer.length < 256) {
    throw new Error('File audio kosong atau terlalu pendek untuk ditranskrip.');
  }

  const expectedLangText =
    input.expectedLanguages.length > 0
      ? input.expectedLanguages.join(', ')
      : 'Indonesia (id), Jepang (ja), Korea (ko), Mandarin/China (zh), Inggris (en)';

  const participantsText =
    input.participantNames.length > 0
      ? input.participantNames.slice(0, 30).join(', ')
      : 'Peserta internal & eksternal';

  const offsetLabel = formatOffsetLabel(input.offsetSeconds);

  const transcribePrompt = [
    'Transkrip rekaman rapat perusahaan berikut secara LENGKAP, AKURAT, dan VERBATIM dalam bahasa asli setiap pembicara.',
    `Konteks Rapat: "${input.meetingTitle || 'Meeting Internal'}" (Segmen ${input.chunkIndex + 1} dari ${Math.max(1, input.totalChunks)}, mulai pada offset waktu ${offsetLabel}).`,
    `Daftar Peserta Rapat (referensi ejaan nama bila disebut): ${participantsText}.`,
    `Bahasa yang mungkin muncul (bisa campur bahasa / code-switching dalam satu kalimat atau antar pembicara): ${expectedLangText}.`,
    '',
    'ATURAN WAJIB TRANSKRIPSI:',
    '1. PERTAHANKAN bahasa asli yang diucapkan tiap pembicara (Indonesia tulis dalam Indonesia, Jepang tulis dalam Kanji/Kana Jepang, Korea tulis dalam Hangul Korea, Mandarin tulis dalam Hanzi Mandarin, Inggris tulis dalam Inggris). JANGAN menerjemahkan pada tahap ini.',
    '2. Tandai setiap pergantian pembicara dengan format: [MM:SS] [Pembicara N] [KODE_BAHASA] teks ucapan',
    `   - Gunakan kode bahasa: ID, JA, KO, ZH, EN, atau OTHER.`,
    `   - Hitung timestamp [MM:SS] dengan menambahkan offset awal ${offsetLabel} (contoh jika offset 05:00 dan ucapan mulai di detik 15 rekaman ini, tulis [05:15]).`,
    '   - Konsisten menggunakan label Pembicara 1, Pembicara 2, Pembicara 3, dst. berdasarkan perbedaan suara.',
    '3. Jangan menghilangkan angka penting, nama dokumen, nomor SOP, tenggat waktu, keputusan, atau aturan prosedural yang disebutkan.',
    '4. Jika rekaman benar-benar hening/tidak ada suara manusia yang dapat dipahami, kembalikan tepat teks: [TIDAK_ADA_SUARA]',
  ].join('\n');

  // For files > 12MB, use Gemini Files API to stay safely under inline request payload limits
  const USE_FILES_API_THRESHOLD = 12 * 1024 * 1024;
  let uploadedFileName: string | null = null;
  let audioPart: unknown;

  try {
    if (input.audioBuffer.length > USE_FILES_API_THRESHOLD) {
      const blob = new Blob([new Uint8Array(input.audioBuffer)], { type: normalizedMime });
      const uploaded = await ai.files.upload({
        file: blob,
        config: { mimeType: normalizedMime, displayName: input.fileName.slice(0, 80) },
      });
      uploadedFileName = uploaded.name || null;

      let fileInfo = uploaded;
      const pollDeadline = Date.now() + 90_000;
      while (fileInfo.state === FileState.PROCESSING && Date.now() < pollDeadline) {
        await sleep(1800);
        if (!fileInfo.name) break;
        fileInfo = await ai.files.get({ name: fileInfo.name });
      }
      if (fileInfo.state === FileState.FAILED || !fileInfo.uri) {
        throw new Error('Gagal memproses file audio berukuran besar di server AI.');
      }
      audioPart = createPartFromUri(fileInfo.uri, fileInfo.mimeType || normalizedMime);
    } else {
      audioPart = {
        inlineData: {
          mimeType: normalizedMime,
          data: input.audioBuffer.toString('base64'),
        },
      };
    }

    const attempts = [
      { model: 'gemini-3.5-transcribe', delayMs: 0 },
      { model: 'gemini-3.5-transcribe', delayMs: 1200 },
      { model: 'gemini-4-hydrogen', delayMs: 800 },
    ];

    let lastErr: unknown = null;
    for (const attempt of attempts) {
      if (attempt.delayMs > 0) await sleep(attempt.delayMs);
      try {
        const response = await ai.models.generateContent({
          model: attempt.model,
          contents: createUserContent([audioPart as never, transcribePrompt]),
          config: {
            temperature: 0.1,
          },
        });
        const text = (response.text || '').trim();
        if (text) {
          return {
            rawTranscript: text,
            chunkIndex: input.chunkIndex,
            offsetSeconds: input.offsetSeconds,
          };
        }
      } catch (err) {
        lastErr = err;
        if (isGeminiAuthError(err)) throw err;
        if (!isGeminiTransientError(err) && attempt.model === 'gemini-4-hydrogen') {
          throw err;
        }
      }
    }

    throw lastErr || new Error('Transkripsi audio tidak menghasilkan teks.');
  } catch (err) {
    throw new Error(formatGeminiErrorMessage(err, 'Gagal mentranskrip rekaman audio meeting.'));
  } finally {
    if (uploadedFileName) {
      ai.files.delete({ name: uploadedFileName }).catch(() => {
        // Ignore best-effort cleanup error
      });
    }
  }
}

export interface AnalyzeMeetingTranscriptInput {
  meetingTitle: string;
  divisionName: string;
  existingAgenda: string;
  participantNames: string[];
  externalParticipants: string;
  availableDivisions: { name: string; departments: string[] }[];
  rawTranscripts: { chunkIndex: number; offsetSeconds: number; rawTranscript: string }[];
  targetLanguage: 'id' | 'en' | 'ja';
  durationSeconds: number;
  sourceType: 'recording' | 'upload';
  audioFileName?: string;
  analyzedByName: string;
}

function normalizeLanguageCode(raw: string): MeetingLanguageCode {
  const lower = (raw || '').trim().toLowerCase();
  if (lower === 'id' || lower.startsWith('ind')) return 'id';
  if (lower === 'en' || lower.startsWith('eng')) return 'en';
  if (lower === 'ja' || lower === 'jp' || lower.startsWith('jap') || lower.startsWith('jep')) return 'ja';
  if (lower === 'ko' || lower === 'kr' || lower.startsWith('kor')) return 'ko';
  if (lower === 'zh' || lower === 'cn' || lower.startsWith('chi') || lower.startsWith('man')) return 'zh';
  return 'other';
}

function makeCandidateId(index: number): string {
  return `cand_${Date.now()}_${index + 1}_${Math.random().toString(36).slice(2, 6)}`;
}

export async function analyzeMeetingTranscriptWithAi(
  input: AnalyzeMeetingTranscriptInput
): Promise<MeetingRecordingAnalysis> {
  const ai = getAudioAiClient();

  const mergedRawTranscript = input.rawTranscripts
    .sort((a, b) => a.chunkIndex - b.chunkIndex)
    .map((chunk, idx) => {
      const clean = (chunk.rawTranscript || '').trim();
      if (!clean || clean === '[TIDAK_ADA_SUARA]') return '';
      return `=== SEGMEN ${idx + 1} (Mulai ${formatOffsetLabel(chunk.offsetSeconds)}) ===\n${clean}`;
    })
    .filter(Boolean)
    .join('\n\n')
    .slice(0, 95_000);

  if (!mergedRawTranscript) {
    throw new Error(
      'Tidak ditemukan ucapan yang jelas di dalam rekaman audio. Pastikan mikrofon aktif atau audio tidak hening.'
    );
  }

  const targetLangName = LANGUAGE_LABELS[input.targetLanguage] || 'Bahasa Indonesia';
  const divisionCatalog =
    input.availableDivisions.length > 0
      ? input.availableDivisions
          .map(
            (d) =>
              `- Divisi "${d.name}" (Departemen: ${d.departments.length > 0 ? d.departments.join(', ') : 'Umum'})`
          )
          .join('\n')
      : `- Divisi "${input.divisionName || 'Operasional'}"`;

  const allParticipants = [
    ...input.participantNames,
    ...(input.externalParticipants
      ? input.externalParticipants
          .split(/[,;\n]+/)
          .map((s) => s.trim())
          .filter(Boolean)
      : []),
  ].slice(0, 40);

  const analysisPrompt = [
    `Anda adalah analis sistem manajemen rapat & arsitek SOP perusahaan multinasional.`,
    `Tugas Anda: menganalisis transkrip mentah rapat multi-bahasa di bawah ini secara MENDALAM, AKURAT, dan TERSTRUKTUR.`,
    '',
    `INFORMASI RAPAT:`,
    `- Judul Meeting: ${input.meetingTitle || 'Rapat Perusahaan'}`,
    `- Divisi Penyelenggara: ${input.divisionName || 'Lintas Divisi'}`,
    `- Agenda Awal: ${input.existingAgenda || '(Tidak ada agenda tertulis)'}`,
    `- Daftar Peserta: ${allParticipants.length > 0 ? allParticipants.join(', ') : '(Tidak tercantum)'}`,
    `- Bahasa Target Output (Terjemahan, Ringkasan, Notulen & Draf SOP): ${targetLangName}`,
    '',
    `DAFTAR DIVISI & DEPARTEMEN PERUSAHAAN (gunakan nama yang paling cocok untuk rekomendasi SOP):`,
    divisionCatalog,
    '',
    `INSTRUKSI WAJIB:`,
    `1. SEGMENTS (Transkrip Rapi Multi-Bahasa):`,
    `   - Pecah percakapan menjadi segmen logis (maksimal 180 segmen, gabungkan kalimat pendek berurutan dari pembicara & bahasa yang sama agar mudah dibaca).`,
    `   - Setiap segmen WAJIB berisi: timestamp ("MM:SS"), speakerLabel ("Pembicara 1", "Pembicara 2", atau nama peserta jika jelas disebut), language ("id" | "en" | "ja" | "ko" | "zh" | "other"), originalText (teks ASLI dalam bahasa yang diucapkan tanpa diubah bahasanya), dan translatedText (terjemahan akurat ke ${targetLangName}; jika bahasa asli sudah sama dengan ${targetLangName}, salin teks yang sudah dirapikan tanda bacanya).`,
    `2. DETECTED LANGUAGES: Daftar kode bahasa unik yang terdeteksi dalam rapat (mis. ["id", "ja", "en"]).`,
    `3. EXECUTIVE SUMMARY: Ringkasan eksekutif komprehensif dalam ${targetLangName} (2-4 paragraf padat mencakup konteks, hasil utama, kesepakatan, dan dampak operasional).`,
    `4. DETAILED TOPICS: Rincian isi pembahasan rapat per topik/pokok bahasan (judul topik, rentang waktu jika ada, ringkasan pembahasan, dan poin-poin detail penting).`,
    `5. DECISIONS: Daftar keputusan resmi yang disepakati dalam rapat dalam ${targetLangName}.`,
    `6. ACTION ITEMS: Daftar tugas tindak lanjut (task, assigneeName — cocokkan dengan daftar peserta jika disebut, dueDate format YYYY-MM-DD jika disebut atau string deskriptif singkat).`,
    `7. SOP CANDIDATES (Ekstraksi Selektif Kandidat SOP):`,
    `   - Identifikasi SEMUA alur kerja baru, perubahan prosedur, kebijakan operasional, standar kualitas, aturan approval, atau panduan teknis yang dibahas/disepakati di rapat dan LAYAK dijadikan dokumen SOP.`,
    `   - JANGAN menggabungkan topik yang berbeda jauh ke dalam 1 SOP. Pisahkan menjadi beberapa kandidat SOP yang spesifik (mis. 1 hingga 8 kandidat) agar user bebas memilih mana yang mau dijadikan SOP dan mengeditnya.`,
    `   - Jika rapat hanya berisi koordinasi ringan tanpa prosedur/aturan baru, tetap boleh mengembalikan 0 kandidat atau 1 kandidat prioritas "Rendah" dengan penjelasan jujur.`,
    `   - Setiap kandidat SOP WAJIB lengkap & siap edit: title, docNumberSuggestion (mis. SOP-OPS-2026-01), suggestedDivisionName, suggestedDepartmentName, purpose, scope, relatedRoles, sections (minimal 3-5 bab operasional dengan langkah bernomor 1, 2, 3 yang konkret), rationale (mengapa bagian rapat ini layak jadi SOP), sourceExcerpt (kutipan/timestamp rapat yang mendasarinya), dan priority ("Tinggi" | "Sedang" | "Rendah").`,
    `   - Tulis seluruh isi kandidat SOP dalam ${targetLangName}.`,
    '',
    `TRANSKRIP MENTAH RAPAT:`,
    mergedRawTranscript,
  ].join('\n');

  const responseSchema = {
    type: Type.OBJECT,
    properties: {
      detectedLanguages: {
        type: Type.ARRAY,
        items: { type: Type.STRING },
      },
      segments: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            timestamp: { type: Type.STRING },
            speakerLabel: { type: Type.STRING },
            language: { type: Type.STRING },
            originalText: { type: Type.STRING },
            translatedText: { type: Type.STRING },
          },
          required: ['timestamp', 'speakerLabel', 'language', 'originalText', 'translatedText'],
        },
      },
      executiveSummary: { type: Type.STRING },
      detailedTopics: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            topic: { type: Type.STRING },
            timeRange: { type: Type.STRING },
            summary: { type: Type.STRING },
            keyPoints: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
          },
          required: ['topic', 'summary', 'keyPoints'],
        },
      },
      decisions: {
        type: Type.ARRAY,
        items: { type: Type.STRING },
      },
      actionItems: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            task: { type: Type.STRING },
            assigneeName: { type: Type.STRING },
            dueDate: { type: Type.STRING },
          },
          required: ['task', 'assigneeName', 'dueDate'],
        },
      },
      sopCandidates: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            title: { type: Type.STRING },
            docNumberSuggestion: { type: Type.STRING },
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
            rationale: { type: Type.STRING },
            sourceExcerpt: { type: Type.STRING },
            priority: { type: Type.STRING },
          },
          required: [
            'title',
            'docNumberSuggestion',
            'suggestedDivisionName',
            'suggestedDepartmentName',
            'purpose',
            'scope',
            'relatedRoles',
            'sections',
            'rationale',
            'sourceExcerpt',
            'priority',
          ],
        },
      },
    },
    required: [
      'detectedLanguages',
      'segments',
      'executiveSummary',
      'detailedTopics',
      'decisions',
      'actionItems',
      'sopCandidates',
    ],
  };

  let rawJsonText = '';
  const attempts = [0, 1200];
  let lastErr: unknown = null;

  for (const delay of attempts) {
    if (delay > 0) await sleep(delay);
    try {
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: analysisPrompt,
        config: {
          responseMimeType: 'application/json',
          responseSchema,
          temperature: 0.2,
        },
      });
      rawJsonText = (response.text || '').trim();
      if (rawJsonText) break;
    } catch (err) {
      lastErr = err;
      if (isGeminiAuthError(err) || !isGeminiTransientError(err)) {
        throw new Error(formatGeminiErrorMessage(err, 'Gagal menganalisis transkrip meeting.'));
      }
    }
  }

  if (!rawJsonText) {
    throw new Error(formatGeminiErrorMessage(lastErr, 'AI tidak mengembalikan hasil analisa meeting.'));
  }

  let parsed: {
    detectedLanguages?: string[];
    segments?: Array<{
      timestamp?: string;
      speakerLabel?: string;
      language?: string;
      originalText?: string;
      translatedText?: string;
    }>;
    executiveSummary?: string;
    detailedTopics?: Array<{
      topic?: string;
      timeRange?: string;
      summary?: string;
      keyPoints?: string[];
    }>;
    decisions?: string[];
    actionItems?: Array<{
      task?: string;
      assigneeName?: string;
      dueDate?: string;
    }>;
    sopCandidates?: Array<{
      title?: string;
      docNumberSuggestion?: string;
      suggestedDivisionName?: string;
      suggestedDepartmentName?: string;
      purpose?: string;
      scope?: string;
      relatedRoles?: string[];
      sections?: Array<{ title?: string; content?: string }>;
      rationale?: string;
      sourceExcerpt?: string;
      priority?: string;
    }>;
  };

  try {
    parsed = JSON.parse(rawJsonText);
  } catch {
    throw new Error('Respons analisa meeting tidak berformat JSON valid. Silakan ulangi proses.');
  }

  const segments: MeetingTranscriptSegment[] = (parsed.segments || [])
    .slice(0, 220)
    .map((seg, idx) => ({
      id: `seg_${idx + 1}`,
      timestamp: String(seg.timestamp || '00:00').slice(0, 12),
      speakerLabel: String(seg.speakerLabel || `Pembicara 1`).slice(0, 60),
      language: normalizeLanguageCode(String(seg.language || input.targetLanguage)),
      originalText: String(seg.originalText || '').trim().slice(0, 1200),
      translatedText: String(seg.translatedText || seg.originalText || '').trim().slice(0, 1200),
    }))
    .filter((s) => s.originalText.length > 0);

  const detectedLangSet = new Set<string>();
  for (const l of parsed.detectedLanguages || []) {
    detectedLangSet.add(normalizeLanguageCode(l));
  }
  for (const seg of segments) {
    detectedLangSet.add(seg.language);
  }

  // Build initial speaker map (auto-match if speakerLabel already matches a known participant name)
  const speakerMap: Record<string, string> = {};
  const uniqueSpeakers = Array.from(new Set(segments.map((s) => s.speakerLabel)));
  for (const sp of uniqueSpeakers) {
    const exactMatch = allParticipants.find(
      (p) => p.trim().toLowerCase() === sp.trim().toLowerCase()
    );
    if (exactMatch) {
      speakerMap[sp] = exactMatch;
    }
  }

  const detailedTopics = (parsed.detailedTopics || [])
    .slice(0, 12)
    .map((t) => ({
      topic: String(t.topic || 'Topik Pembahasan').trim().slice(0, 180),
      timeRange: String(t.timeRange || '').trim().slice(0, 30),
      summary: String(t.summary || '').trim().slice(0, 1200),
      keyPoints: (t.keyPoints || [])
        .map((p) => String(p || '').trim().slice(0, 400))
        .filter(Boolean)
        .slice(0, 10),
    }))
    .filter((t) => t.topic.length > 0);

  const decisions = (parsed.decisions || [])
    .map((d) => String(d || '').trim().slice(0, 500))
    .filter(Boolean)
    .slice(0, 30);

  const actionItems = (parsed.actionItems || [])
    .map((a) => ({
      task: String(a.task || '').trim().slice(0, 400),
      assigneeName: String(a.assigneeName || '').trim().slice(0, 120),
      dueDate: String(a.dueDate || '').trim().slice(0, 30),
    }))
    .filter((a) => a.task.length > 0)
    .slice(0, 30);

  const sopCandidates: MeetingSopCandidate[] = (parsed.sopCandidates || [])
    .slice(0, 10)
    .map((cand, idx) => {
      const rawPriority = String(cand.priority || 'Sedang').trim();
      const priority: 'Tinggi' | 'Sedang' | 'Rendah' =
        rawPriority === 'Tinggi' || rawPriority === 'Rendah' ? rawPriority : 'Sedang';
      return {
        id: makeCandidateId(idx),
        title: String(cand.title || `Kandidat SOP #${idx + 1}`).trim().slice(0, 220),
        docNumberSuggestion: String(cand.docNumberSuggestion || `SOP-MTG-${idx + 1}`)
          .trim()
          .slice(0, 50),
        suggestedDivisionName: String(cand.suggestedDivisionName || input.divisionName || '').trim().slice(0, 120),
        suggestedDepartmentName: String(cand.suggestedDepartmentName || '').trim().slice(0, 120),
        purpose: String(cand.purpose || '').trim().slice(0, 2500),
        scope: String(cand.scope || '').trim().slice(0, 2500),
        relatedRoles: (cand.relatedRoles || [])
          .map((r) => String(r || '').trim().slice(0, 80))
          .filter(Boolean)
          .slice(0, 15),
        sections: (cand.sections || [])
          .slice(0, 15)
          .map((sec, sIdx) => ({
            title: String(sec.title || `Langkah ${sIdx + 1}`).trim().slice(0, 200),
            content: String(sec.content || '').trim().slice(0, 3500),
          }))
          .filter((sec) => sec.content.length > 0),
        rationale: String(cand.rationale || '').trim().slice(0, 600),
        sourceExcerpt: String(cand.sourceExcerpt || '').trim().slice(0, 500),
        priority,
      };
    })
    .filter((c) => c.title.length > 0);

  return {
    targetLanguage: input.targetLanguage,
    detectedLanguages: Array.from(detectedLangSet).slice(0, 8),
    durationSeconds: Math.max(0, Math.round(input.durationSeconds || 0)),
    sourceType: input.sourceType,
    audioFileName: (input.audioFileName || '').slice(0, 160),
    speakerMap,
    segments,
    executiveSummary: String(parsed.executiveSummary || '').trim().slice(0, 6000),
    detailedTopics,
    decisions,
    actionItems,
    sopCandidates,
    analyzedAtIso: new Date().toISOString(),
    analyzedByName: (input.analyzedByName || 'User').slice(0, 120),
  };
}
