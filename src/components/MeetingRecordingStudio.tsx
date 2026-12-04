import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Check,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  Edit3,
  FileAudio,
  FileText,
  Globe,
  Languages,
  ListChecks,
  Loader2,
  Mic,
  Pause,
  Play,
  Plus,
  Save,
  Search,
  ShieldAlert,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Users,
  Volume2,
  X,
} from 'lucide-react';
import {
  analyzeMeetingRecordingApi,
  formatRecordingTranscriptMarkdown,
  linkMultipleSopsToMeeting,
  saveMeetingMinutesWithHistory,
  saveMeetingRecordingAnalysis,
  transcribeMeetingAudioChunkApi,
} from '../lib/meetingService';
import { makeSafeId, saveSopWithVersionAndIndex } from '../lib/sopService';
import type {
  AccessLevel,
  Department,
  DirectoryMember,
  Division,
  MeetingActionItem,
  MeetingDocument,
  MeetingLanguageCode,
  MeetingRecordingAnalysis,
  MeetingSopCandidate,
  SopDocument,
  SopStatus,
  UserProfile,
} from '../types/sop';

interface MeetingRecordingStudioProps {
  meeting: MeetingDocument;
  user: UserProfile;
  idToken?: string;
  divisions: Division[];
  departments: Department[];
  directory: DirectoryMember[];
  canEditMinutes: boolean;
  onMeetingUpdated: (updated: MeetingDocument) => void;
  onSopCreated?: (saved: SopDocument) => void;
  onOpenLinkedSop: (sopId: string) => void;
  onSwitchToMinutesTab?: () => void;
}

interface QueuedAudioItem {
  id: string;
  blob: Blob;
  fileName: string;
  durationSeconds: number;
  offsetSeconds: number;
  url: string;
  source: 'recording' | 'upload';
}

interface CandidatePublishConfig {
  divisionId: string;
  departmentId: string;
  status: SopStatus;
  accessLevel: AccessLevel;
}

const LANGUAGE_CHOICES: { code: string; label: string; short: string }[] = [
  { code: 'Indonesia (id)', label: 'Indonesia', short: 'ID' },
  { code: 'Jepang (ja)', label: 'Jepang', short: 'JA' },
  { code: 'Korea (ko)', label: 'Korea', short: 'KO' },
  { code: 'Mandarin/China (zh)', label: 'Mandarin', short: 'ZH' },
  { code: 'Inggris (en)', label: 'Inggris', short: 'EN' },
];

const LANG_BADGE_MAP: Record<MeetingLanguageCode, { label: string; cls: string }> = {
  id: {
    label: 'ID',
    cls: 'bg-teal-50 dark:bg-teal-950/50 text-teal-800 dark:text-teal-300 border-teal-200 dark:border-teal-800',
  },
  ja: {
    label: 'JA',
    cls: 'bg-rose-50 dark:bg-rose-950/50 text-rose-800 dark:text-rose-300 border-rose-200 dark:border-rose-800',
  },
  ko: {
    label: 'KO',
    cls: 'bg-indigo-50 dark:bg-indigo-950/50 text-indigo-800 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800',
  },
  zh: {
    label: 'ZH',
    cls: 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800',
  },
  en: {
    label: 'EN',
    cls: 'bg-sky-50 dark:bg-sky-950/50 text-sky-800 dark:text-sky-300 border-sky-200 dark:border-sky-800',
  },
  other: {
    label: 'LAIN',
    cls: 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700',
  },
};

const CHUNK_ROTATE_SECONDS = 300; // 5 minutes per standalone chunk for long meetings

function formatClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function pickSupportedRecorderMime(): { mimeType: string; ext: string } {
  if (typeof MediaRecorder === 'undefined') {
    return { mimeType: 'audio/webm', ext: 'webm' };
  }
  const candidates = [
    { mimeType: 'audio/webm;codecs=opus', ext: 'webm' },
    { mimeType: 'audio/webm', ext: 'webm' },
    { mimeType: 'audio/mp4', ext: 'm4a' },
    { mimeType: 'audio/ogg;codecs=opus', ext: 'ogg' },
  ];
  for (const c of candidates) {
    if (MediaRecorder.isTypeSupported(c.mimeType)) {
      return c;
    }
  }
  return { mimeType: '', ext: 'webm' };
}

function getTodayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function getNextYearIso(): string {
  const d = new Date();
  d.setFullYear(d.getFullYear() + 1);
  return d.toISOString().slice(0, 10);
}

export const MeetingRecordingStudio: React.FC<MeetingRecordingStudioProps> = ({
  meeting,
  user,
  idToken = '',
  divisions,
  departments,
  directory,
  canEditMinutes,
  onMeetingUpdated,
  onSopCreated,
  onOpenLinkedSop,
  onSwitchToMinutesTab,
}) => {
  // Audio capture state
  const [captureMode, setCaptureMode] = useState<'record' | 'upload'>('record');
  const [selectedLangs, setSelectedLangs] = useState<string[]>(
    LANGUAGE_CHOICES.map((l) => l.code)
  );
  const [targetLanguage, setTargetLanguage] = useState<'id' | 'en' | 'ja'>(
    meeting.recordingAnalysis?.targetLanguage || 'id'
  );
  const [isRecording, setIsRecording] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [activeChunkIndex, setActiveChunkIndex] = useState(0);
  const [audioLevels, setAudioLevels] = useState<number[]>(Array(20).fill(8));
  const [queuedAudio, setQueuedAudio] = useState<QueuedAudioItem[]>([]);
  const [captureError, setCaptureError] = useState('');

  // Processing pipeline state
  const [processing, setProcessing] = useState(false);
  const [processingStep, setProcessingStep] = useState('');
  const [processingProgress, setProcessingProgress] = useState(0);
  const [statusNotice, setStatusNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  // Analysis view state
  const [analysis, setAnalysis] = useState<MeetingRecordingAnalysis | null>(
    meeting.recordingAnalysis || null
  );
  const [resultTab, setResultTab] = useState<'summary' | 'transcript' | 'sop'>('summary');
  const [transcriptMode, setTranscriptMode] = useState<'dual' | 'original' | 'translated'>('dual');
  const [transcriptLangFilter, setTranscriptLangFilter] = useState<string>('all');
  const [transcriptSearch, setTranscriptSearch] = useState('');
  const [copiedTranscript, setCopiedTranscript] = useState(false);
  const [expandedTopics, setExpandedTopics] = useState<Record<number, boolean>>({ 0: true, 1: true });

  // Speaker mapping state
  const [speakerMapDraft, setSpeakerMapDraft] = useState<Record<string, string>>(
    meeting.recordingAnalysis?.speakerMap || {}
  );
  const [savingSpeakerMap, setSavingSpeakerMap] = useState(false);

  // Sync to Official Minutes state
  const [syncingMinutes, setSyncingMinutes] = useState(false);

  // SOP Candidates selection & editing state
  const [selectedCandidateIds, setSelectedCandidateIds] = useState<Set<string>>(new Set());
  const [publishConfigs, setPublishConfigs] = useState<Record<string, CandidatePublishConfig>>({});
  const [editingCandidateId, setEditingCandidateId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<MeetingSopCandidate | null>(null);
  const [editPublishDraft, setEditPublishDraft] = useState<CandidatePublishConfig | null>(null);
  const [savingSops, setSavingSops] = useState(false);
  const [createdSopsBanner, setCreatedSopsBanner] = useState<SopDocument[]>([]);

  // Refs for recorder lifecycle
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunkBlobsRef = useRef<Blob[]>([]);
  const elapsedRef = useRef(0);
  const chunkStartSecRef = useRef(0);
  const chunkCounterRef = useRef(0);
  const isRotatingRef = useRef(false);
  const isPausedRef = useRef(false);
  const timerIntervalRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const levelRafRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const queuedAudioRef = useRef<QueuedAudioItem[]>([]);

  useEffect(() => {
    queuedAudioRef.current = queuedAudio;
  }, [queuedAudio]);

  // Sync local analysis state when selected meeting changes
  useEffect(() => {
    const nextAnalysis = meeting.recordingAnalysis || null;
    setAnalysis(nextAnalysis);
    setSpeakerMapDraft(nextAnalysis?.speakerMap || {});
    setTargetLanguage(nextAnalysis?.targetLanguage || 'id');
    setCreatedSopsBanner([]);
    setStatusNotice(null);
    setEditingCandidateId(null);
    setEditDraft(null);
    if (nextAnalysis?.sopCandidates) {
      const unsavedIds = nextAnalysis.sopCandidates
        .filter((c) => !c.savedSopId)
        .map((c) => c.id);
      setSelectedCandidateIds(new Set(unsavedIds));
    } else {
      setSelectedCandidateIds(new Set());
    }
  }, [meeting.id, meeting.recordingAnalysis]);

  const canCreateSop =
    user.role === 'Super Admin' || user.role === 'Admin Divisi' || user.role === 'Penulis';

  const canApproveDivision = useCallback(
    (divisionId: string) =>
      user.role === 'Super Admin' ||
      (user.role === 'Admin Divisi' && Boolean(divisionId) && user.divisionId === divisionId),
    [user.role, user.divisionId]
  );

  // Resolve default division/department for any SOP candidate
  const resolveDefaultPublishConfig = useCallback(
    (cand: MeetingSopCandidate): CandidatePublishConfig => {
      const lowerDiv = (cand.suggestedDivisionName || '').trim().toLowerCase();
      const matchedDiv =
        divisions.find((d) => d.name.trim().toLowerCase() === lowerDiv) ||
        divisions.find((d) => lowerDiv && d.name.toLowerCase().includes(lowerDiv)) ||
        divisions.find((d) => d.id === meeting.divisionId) ||
        divisions.find((d) => d.id === user.divisionId) ||
        divisions[0];

      const divId = matchedDiv?.id || '';
      const divDepts = departments.filter((dep) => dep.divisionId === divId);
      const lowerDept = (cand.suggestedDepartmentName || '').trim().toLowerCase();
      const matchedDept =
        divDepts.find((dep) => dep.name.trim().toLowerCase() === lowerDept) ||
        divDepts.find((dep) => lowerDept && dep.name.toLowerCase().includes(lowerDept)) ||
        divDepts[0] ||
        departments[0];

      return {
        divisionId: divId,
        departmentId: matchedDept?.id || '',
        status: 'Draft',
        accessLevel: 'Per Divisi',
      };
    },
    [divisions, departments, meeting.divisionId, user.divisionId]
  );

  // Initialize publishConfigs for candidates
  useEffect(() => {
    if (!analysis?.sopCandidates?.length) return;
    setPublishConfigs((prev) => {
      const next = { ...prev };
      for (const cand of analysis.sopCandidates) {
        if (!next[cand.id]) {
          next[cand.id] = resolveDefaultPublishConfig(cand);
        }
      }
      return next;
    });
  }, [analysis?.sopCandidates, resolveDefaultPublishConfig]);

  const cleanupAudioHardware = useCallback(() => {
    if (timerIntervalRef.current !== null) {
      window.clearInterval(timerIntervalRef.current);
      timerIntervalRef.current = null;
    }
    if (levelRafRef.current !== null) {
      window.cancelAnimationFrame(levelRafRef.current);
      levelRafRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
      analyserRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
    setAudioLevels(Array(20).fill(8));
  }, []);

  useEffect(() => {
    return () => {
      try {
        if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
          mediaRecorderRef.current.stop();
        }
      } catch {
        // ignore
      }
      cleanupAudioHardware();
      for (const item of queuedAudioRef.current) {
        URL.revokeObjectURL(item.url);
      }
    };
  }, [cleanupAudioHardware]);

  const startRecorderSegment = useCallback(
    (stream: MediaStream, mimeSpec: { mimeType: string; ext: string }) => {
      chunkBlobsRef.current = [];
      const rec = mimeSpec.mimeType
        ? new MediaRecorder(stream, { mimeType: mimeSpec.mimeType })
        : new MediaRecorder(stream);

      rec.ondataavailable = (evt) => {
        if (evt.data && evt.data.size > 0) {
          chunkBlobsRef.current.push(evt.data);
        }
      };

      rec.onstop = () => {
        const mimeUsed = rec.mimeType || mimeSpec.mimeType || 'audio/webm';
        const blob = new Blob(chunkBlobsRef.current, { type: mimeUsed });
        chunkBlobsRef.current = [];

        if (blob.size > 256) {
          const idx = chunkCounterRef.current;
          chunkCounterRef.current += 1;
          const offsetSec = chunkStartSecRef.current;
          const segDuration = Math.max(1, elapsedRef.current - offsetSec);
          const url = URL.createObjectURL(blob);
          const ext = mimeUsed.includes('mp4')
            ? 'm4a'
            : mimeUsed.includes('ogg')
              ? 'ogg'
              : mimeSpec.ext || 'webm';
          setQueuedAudio((prev) => [
            ...prev,
            {
              id: makeSafeId(`rec_${idx + 1}`),
              blob,
              fileName: `rekaman_meeting_segmen_${idx + 1}.${ext}`,
              durationSeconds: segDuration,
              offsetSeconds: offsetSec,
              url,
              source: 'recording',
            },
          ]);
        }

        if (isRotatingRef.current && mediaStreamRef.current) {
          isRotatingRef.current = false;
          chunkStartSecRef.current = elapsedRef.current;
          setActiveChunkIndex(chunkCounterRef.current);
          startRecorderSegment(mediaStreamRef.current, mimeSpec);
        }
      };

      mediaRecorderRef.current = rec;
      rec.start(1000);
    },
    []
  );

  const handleStartRecording = async () => {
    setCaptureError('');
    setStatusNotice(null);
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setCaptureError(
        'Browser ini tidak mendukung perekaman mikrofon langsung. Gunakan tab "Upload File Audio" sebagai alternatif.'
      );
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      mediaStreamRef.current = stream;

      // Setup live waveform visualizer
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        const ctx = new AudioCtx();
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 64;
        source.connect(analyser);
        audioCtxRef.current = ctx;
        analyserRef.current = analyser;

        const dataArray = new Uint8Array(analyser.frequencyBinCount);
        const tickLevels = () => {
          if (!analyserRef.current) return;
          if (!isPausedRef.current) {
            analyserRef.current.getByteFrequencyData(dataArray);
            const bars: number[] = [];
            for (let i = 0; i < 20; i++) {
              const val = dataArray[i] || 0;
              bars.push(Math.max(8, Math.min(100, Math.round((val / 255) * 100))));
            }
            setAudioLevels(bars);
          } else {
            setAudioLevels(Array(20).fill(8));
          }
          levelRafRef.current = window.requestAnimationFrame(tickLevels);
        };
        levelRafRef.current = window.requestAnimationFrame(tickLevels);
      }

      const mimeSpec = pickSupportedRecorderMime();
      const priorDuration = queuedAudio.reduce((sum, q) => sum + q.durationSeconds, 0);
      elapsedRef.current = priorDuration;
      chunkStartSecRef.current = priorDuration;
      chunkCounterRef.current = queuedAudio.length;
      setElapsedSeconds(priorDuration);
      setActiveChunkIndex(queuedAudio.length);
      isPausedRef.current = false;
      isRotatingRef.current = false;

      startRecorderSegment(stream, mimeSpec);
      setIsRecording(true);
      setIsPaused(false);

      timerIntervalRef.current = window.setInterval(() => {
        if (isPausedRef.current) return;
        elapsedRef.current += 1;
        setElapsedSeconds(elapsedRef.current);

        // Auto-rotate standalone audio chunk every 5 minutes for long meetings
        const chunkElapsed = elapsedRef.current - chunkStartSecRef.current;
        if (
          chunkElapsed >= CHUNK_ROTATE_SECONDS &&
          mediaRecorderRef.current &&
          mediaRecorderRef.current.state === 'recording' &&
          !isRotatingRef.current
        ) {
          isRotatingRef.current = true;
          mediaRecorderRef.current.stop();
        }
      }, 1000);
    } catch (err) {
      cleanupAudioHardware();
      const msg =
        err instanceof DOMException && err.name === 'NotAllowedError'
          ? 'Izin mikrofon ditolak oleh browser. Aktifkan izin mikrofon di pengaturan browser lalu coba lagi, atau gunakan Upload File Audio.'
          : err instanceof Error
            ? err.message
            : 'Gagal mengakses mikrofon perangkat.';
      setCaptureError(msg);
    }
  };

  const handleTogglePause = () => {
    const rec = mediaRecorderRef.current;
    if (!rec) return;
    if (rec.state === 'recording') {
      rec.pause();
      isPausedRef.current = true;
      setIsPaused(true);
    } else if (rec.state === 'paused') {
      rec.resume();
      isPausedRef.current = false;
      setIsPaused(false);
    }
  };

  const handleStopRecording = () => {
    isRotatingRef.current = false;
    isPausedRef.current = false;
    setIsRecording(false);
    setIsPaused(false);
    try {
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
    } catch {
      // ignore
    }
    cleanupAudioHardware();
  };

  const handleUploadFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setCaptureError('');
    setStatusNotice(null);

    const added: QueuedAudioItem[] = [];
    let runningOffset = queuedAudio.reduce((acc, q) => acc + q.durationSeconds, 0);

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      if (file.size > 45 * 1024 * 1024) {
        setCaptureError(`File "${file.name}" melebihi batas 45 MB. Pecah audio menjadi beberapa bagian terlebih dahulu.`);
        continue;
      }
      const url = URL.createObjectURL(file);
      // Estimate duration via HTMLAudioElement metadata
      const dur = await new Promise<number>((resolve) => {
        const audio = new Audio();
        audio.preload = 'metadata';
        audio.onloadedmetadata = () => {
          const d = Number.isFinite(audio.duration) ? Math.round(audio.duration) : 0;
          resolve(d);
        };
        audio.onerror = () => resolve(0);
        audio.src = url;
      });
      added.push({
        id: makeSafeId(`upl_${i + 1}`),
        blob: file,
        fileName: file.name,
        durationSeconds: dur,
        offsetSeconds: runningOffset,
        url,
        source: 'upload',
      });
      runningOffset += dur;
    }

    if (added.length > 0) {
      setQueuedAudio((prev) => [...prev, ...added]);
    }
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleRemoveQueuedAudio = (id: string) => {
    setQueuedAudio((prev) => {
      const target = prev.find((q) => q.id === id);
      if (target) URL.revokeObjectURL(target.url);
      const remaining = prev.filter((q) => q.id !== id);
      let running = 0;
      return remaining.map((item) => {
        const next = { ...item, offsetSeconds: running };
        running += item.durationSeconds;
        return next;
      });
    });
  };

  const handleClearAllQueued = () => {
    for (const q of queuedAudio) {
      URL.revokeObjectURL(q.url);
    }
    setQueuedAudio([]);
    setElapsedSeconds(0);
    elapsedRef.current = 0;
  };

  const handleDownloadAudio = (item: QueuedAudioItem) => {
    const a = document.createElement('a');
    a.href = item.url;
    a.download = item.fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const toggleLanguageChoice = (code: string) => {
    setSelectedLangs((prev) => {
      if (prev.includes(code)) {
        if (prev.length === 1) return prev;
        return prev.filter((c) => c !== code);
      }
      return [...prev, code];
    });
  };

  // Full 2-stage AI Transcription & Multilingual Analysis Pipeline
  const handleRunAiPipeline = async () => {
    if (queuedAudio.length === 0) {
      setCaptureError('Belum ada rekaman atau file audio yang dipilih.');
      return;
    }
    if (isRecording) {
      setCaptureError('Hentikan rekaman terlebih dahulu sebelum menjalankan analisa AI.');
      return;
    }

    setProcessing(true);
    setProcessingProgress(5);
    setCaptureError('');
    setStatusNotice(null);

    try {
      const participantNames = [
        ...(meeting.participantNames || []),
        ...(meeting.externalParticipants
          ? meeting.externalParticipants
              .split(/[,;\n]+/)
              .map((s) => s.trim())
              .filter(Boolean)
          : []),
      ];

      const rawTranscripts: { chunkIndex: number; offsetSeconds: number; rawTranscript: string }[] = [];

      // Stage 1: Sequential audio chunk transcription
      for (let i = 0; i < queuedAudio.length; i++) {
        const item = queuedAudio[i];
        setProcessingStep(
          `Tahap 1/2: Mentranskrip audio multi-bahasa (Segmen ${i + 1} dari ${queuedAudio.length})...`
        );
        setProcessingProgress(Math.round(10 + (i / queuedAudio.length) * 55));

        const chunkRes = await transcribeMeetingAudioChunkApi({
          idToken,
          audioBlob: item.blob,
          fileName: item.fileName,
          chunkIndex: i,
          totalChunks: queuedAudio.length,
          offsetSeconds: item.offsetSeconds,
          meetingTitle: meeting.title,
          participantNames,
          expectedLanguages: selectedLangs,
        });

        rawTranscripts.push(chunkRes);
      }

      // Stage 2: Multilingual translation, speaker structuring, summary & SOP candidate extraction
      setProcessingStep(
        'Tahap 2/2: Menerjemahkan transkrip, menyusun ringkasan detail & mendeteksi kandidat SOP...'
      );
      setProcessingProgress(75);

      const availableDivisions = divisions.map((d) => ({
        name: d.name,
        departments: departments.filter((dep) => dep.divisionId === d.id).map((dep) => dep.name),
      }));

      const totalDuration =
        queuedAudio.reduce((acc, q) => acc + q.durationSeconds, 0) || elapsedSeconds;
      const firstSource = queuedAudio[0]?.source || 'recording';

      const freshAnalysis = await analyzeMeetingRecordingApi({
        idToken,
        meetingTitle: meeting.title,
        divisionName: meeting.divisionName || 'Lintas Divisi',
        existingAgenda: meeting.description || '',
        participantNames: meeting.participantNames || [],
        externalParticipants: meeting.externalParticipants || '',
        availableDivisions,
        rawTranscripts,
        targetLanguage,
        durationSeconds: totalDuration,
        sourceType: firstSource,
        audioFileName:
          queuedAudio.length === 1
            ? queuedAudio[0].fileName
            : `${queuedAudio.length} segmen audio`,
      });

      setProcessingStep('Menyimpan hasil analisa ke database meeting...');
      setProcessingProgress(92);

      const updatedMeeting = await saveMeetingRecordingAnalysis({
        meeting,
        analysis: freshAnalysis,
        actor: user,
        directory,
      });

      onMeetingUpdated(updatedMeeting);
      setAnalysis(updatedMeeting.recordingAnalysis || freshAnalysis);
      setSpeakerMapDraft(freshAnalysis.speakerMap || {});
      setSelectedCandidateIds(new Set(freshAnalysis.sopCandidates.map((c) => c.id)));
      setResultTab(freshAnalysis.sopCandidates.length > 0 ? 'sop' : 'summary');
      setProcessingProgress(100);
      setStatusNotice({
        type: 'success',
        text: `Berhasil memproses rekaman: ${freshAnalysis.segments.length} segmen transkrip (${freshAnalysis.detectedLanguages.map((l) => l.toUpperCase()).join(', ') || 'ID'}) dan ${freshAnalysis.sopCandidates.length} kandidat SOP terdeteksi.`,
      });
    } catch (err) {
      setStatusNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal memproses rekaman audio meeting.',
      });
    } finally {
      setProcessing(false);
      setProcessingStep('');
    }
  };

  // Unique speakers in transcript
  const uniqueSpeakers = useMemo(() => {
    if (!analysis) return [];
    return Array.from(new Set(analysis.segments.map((s) => s.speakerLabel)));
  }, [analysis]);

  const participantDropdownOptions = useMemo(() => {
    const set = new Set<string>();
    for (const p of meeting.participantNames || []) {
      if (p.trim()) set.add(p.trim());
    }
    if (meeting.externalParticipants) {
      for (const ext of meeting.externalParticipants.split(/[,;\n]+/)) {
        if (ext.trim()) set.add(ext.trim());
      }
    }
    return Array.from(set);
  }, [meeting.participantNames, meeting.externalParticipants]);

  const handleSaveSpeakerMap = async () => {
    if (!analysis) return;
    setSavingSpeakerMap(true);
    setStatusNotice(null);
    try {
      const nextAnalysis: MeetingRecordingAnalysis = {
        ...analysis,
        speakerMap: speakerMapDraft,
      };
      const updated = await saveMeetingRecordingAnalysis({
        meeting,
        analysis: nextAnalysis,
        actor: user,
        directory,
        auditAction: 'Perbarui Nama Pembicara Transkrip',
      });
      onMeetingUpdated(updated);
      setAnalysis(updated.recordingAnalysis || nextAnalysis);
      setStatusNotice({
        type: 'success',
        text: 'Pemetaan nama pembicara berhasil disimpan ke transkrip meeting.',
      });
    } catch (err) {
      setStatusNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal menyimpan pemetaan pembicara.',
      });
    } finally {
      setSavingSpeakerMap(false);
    }
  };

  // Filtered transcript segments
  const filteredSegments = useMemo(() => {
    if (!analysis) return [];
    const q = transcriptSearch.trim().toLowerCase();
    return analysis.segments.filter((seg) => {
      if (transcriptLangFilter !== 'all' && seg.language !== transcriptLangFilter) {
        return false;
      }
      if (!q) return true;
      const mappedName = (speakerMapDraft[seg.speakerLabel] || seg.speakerLabel).toLowerCase();
      return (
        mappedName.includes(q) ||
        seg.originalText.toLowerCase().includes(q) ||
        seg.translatedText.toLowerCase().includes(q) ||
        seg.timestamp.toLowerCase().includes(q)
      );
    });
  }, [analysis, transcriptLangFilter, transcriptSearch, speakerMapDraft]);

  const handleCopyTranscript = async () => {
    if (!analysis) return;
    const md = formatRecordingTranscriptMarkdown(meeting, {
      ...analysis,
      speakerMap: speakerMapDraft,
    });
    try {
      await navigator.clipboard.writeText(md);
      setCopiedTranscript(true);
      window.setTimeout(() => setCopiedTranscript(false), 2000);
    } catch {
      // ignore clipboard fallback
    }
  };

  const handleExportTranscriptMd = () => {
    if (!analysis) return;
    const md = formatRecordingTranscriptMarkdown(meeting, {
      ...analysis,
      speakerMap: speakerMapDraft,
    });
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `transkrip_${meeting.date}_${meeting.id}.md`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  // Sync AI Summary + Decisions + Action Items into Official Versioned Meeting Minutes
  const handleApplyToOfficialMinutes = async () => {
    if (!analysis || !canEditMinutes) return;
    setSyncingMinutes(true);
    setStatusNotice(null);
    try {
      const topicBreakdownText =
        analysis.detailedTopics.length > 0
          ? '\n\nRincian Pembahasan per Topik:\n' +
            analysis.detailedTopics
              .map(
                (t, idx) =>
                  `${idx + 1}. ${t.topic}${t.timeRange ? ` (${t.timeRange})` : ''}: ${t.summary}` +
                  (t.keyPoints.length > 0
                    ? '\n   - ' + t.keyPoints.join('\n   - ')
                    : '')
              )
              .join('\n')
          : '';

      const fullSummary = `${analysis.executiveSummary}${topicBreakdownText}`.slice(0, 12000);
      const mergedDecisions = Array.from(
        new Set([...(meeting.decisions || []), ...analysis.decisions])
      ).slice(0, 40);

      const existingTasks = new Set(
        (meeting.actionItems || []).map((a) => a.task.trim().toLowerCase())
      );
      const addedActions: MeetingActionItem[] = analysis.actionItems
        .filter((a) => !existingTasks.has(a.task.trim().toLowerCase()))
        .map((a, idx) => ({
          id: makeSafeId(`act_ai_${idx + 1}`),
          task: a.task,
          assigneeName: a.assigneeName || '',
          dueDate: /^\d{4}-\d{2}-\d{2}$/.test(a.dueDate) ? a.dueDate : '',
          done: false,
        }));
      const mergedActions = [...(meeting.actionItems || []), ...addedActions].slice(0, 40);

      const { meeting: updated } = await saveMeetingMinutesWithHistory({
        meeting,
        minutesSummary: fullSummary,
        decisions: mergedDecisions,
        actionItems: mergedActions,
        changeNote: `Disinkronkan otomatis dari hasil analisa rekaman AI (${analysis.detectedLanguages
          .map((l) => l.toUpperCase())
          .join(', ')})`,
        actor: user,
        directory,
      });

      onMeetingUpdated(updated);
      setStatusNotice({
        type: 'success',
        text: `Notulen resmi berhasil diperbarui ke versi v${updated.minutesVersion} dengan ringkasan, keputusan, dan action items dari rekaman AI.`,
      });
    } catch (err) {
      setStatusNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal menyinkronkan ke notulen resmi.',
      });
    } finally {
      setSyncingMinutes(false);
    }
  };

  // Candidate SOP Selection & Full Editor Modal
  const toggleSelectCandidate = (candId: string) => {
    setSelectedCandidateIds((prev) => {
      const next = new Set(prev);
      if (next.has(candId)) next.delete(candId);
      else next.add(candId);
      return next;
    });
  };

  const handleOpenCandidateEditor = (cand: MeetingSopCandidate) => {
    setEditingCandidateId(cand.id);
    setEditDraft({
      ...cand,
      relatedRoles: [...(cand.relatedRoles || [])],
      sections: (cand.sections || []).map((s) => ({ ...s })),
    });
    setEditPublishDraft(
      publishConfigs[cand.id] ? { ...publishConfigs[cand.id] } : resolveDefaultPublishConfig(cand)
    );
  };

  const handleSaveCandidateEdits = async () => {
    if (!analysis || !editDraft || !editingCandidateId || !editPublishDraft) return;
    const cleanedDraft: MeetingSopCandidate = {
      ...editDraft,
      title: editDraft.title.trim() || 'SOP Hasil Meeting',
      docNumberSuggestion: editDraft.docNumberSuggestion.trim() || 'SOP-MTG-001',
      sections: editDraft.sections.filter((s) => s.title.trim() || s.content.trim()),
    };

    const nextCandidates = analysis.sopCandidates.map((c) =>
      c.id === editingCandidateId ? cleanedDraft : c
    );
    const nextAnalysis: MeetingRecordingAnalysis = {
      ...analysis,
      sopCandidates: nextCandidates,
    };

    setPublishConfigs((prev) => ({
      ...prev,
      [editingCandidateId]: editPublishDraft,
    }));
    setAnalysis(nextAnalysis);
    setEditingCandidateId(null);
    setEditDraft(null);
    setEditPublishDraft(null);

    try {
      const updated = await saveMeetingRecordingAnalysis({
        meeting,
        analysis: nextAnalysis,
        actor: user,
        directory,
        auditAction: 'Edit Draf Kandidat SOP Meeting',
      });
      onMeetingUpdated(updated);
    } catch {
      // Keep local edit even if background persist warns
    }
  };

  const handleAddManualCandidate = () => {
    if (!analysis) return;
    const nextNum = analysis.sopCandidates.length + 1;
    const newCand: MeetingSopCandidate = {
      id: makeSafeId(`cand_manual_${nextNum}`),
      title: `SOP Baru dari ${meeting.title}`.slice(0, 200),
      docNumberSuggestion: `SOP-MTG-${meeting.date.replace(/-/g, '').slice(0, 6)}-${String(
        nextNum
      ).padStart(2, '0')}`,
      suggestedDivisionName: meeting.divisionName || divisions[0]?.name || '',
      suggestedDepartmentName: '',
      purpose: 'Menetapkan standar prosedur kerja berdasarkan hasil kesepakatan rapat.',
      scope: `Berlaku untuk tim ${meeting.divisionName || 'terkait'}.`,
      relatedRoles: meeting.participantNames.slice(0, 5),
      sections: [
        { title: '1. Persiapan & Ketentuan Umum', content: '1. Pastikan seluruh persyaratan telah dipenuhi.' },
        { title: '2. Langkah Pelaksanaan', content: '1. Jalankan prosedur sesuai keputusan rapat.' },
      ],
      rationale: 'Ditambahkan manual oleh peserta rapat.',
      sourceExcerpt: `Notulen meeting ${meeting.title} (${meeting.date})`,
      priority: 'Sedang',
    };
    const nextAnalysis: MeetingRecordingAnalysis = {
      ...analysis,
      sopCandidates: [...analysis.sopCandidates, newCand],
    };
    setAnalysis(nextAnalysis);
    setSelectedCandidateIds((prev) => new Set([...prev, newCand.id]));
    handleOpenCandidateEditor(newCand);
  };

  const handleRemoveCandidate = async (candId: string) => {
    if (!analysis) return;
    const nextCandidates = analysis.sopCandidates.filter((c) => c.id !== candId);
    const nextAnalysis: MeetingRecordingAnalysis = { ...analysis, sopCandidates: nextCandidates };
    setAnalysis(nextAnalysis);
    setSelectedCandidateIds((prev) => {
      const next = new Set(prev);
      next.delete(candId);
      return next;
    });
    try {
      const updated = await saveMeetingRecordingAnalysis({
        meeting,
        analysis: nextAnalysis,
        actor: user,
        directory,
        auditAction: 'Hapus Kandidat SOP Meeting',
      });
      onMeetingUpdated(updated);
    } catch {
      // ignore
    }
  };

  // Save all selected (unsaved) SOP Candidates directly to Pusat SOP & link them to this meeting
  const handleSaveSelectedSopsToRepository = async () => {
    if (!analysis || !canCreateSop) return;
    const toSave = analysis.sopCandidates.filter(
      (c) => selectedCandidateIds.has(c.id) && !c.savedSopId
    );
    if (toSave.length === 0) {
      setStatusNotice({
        type: 'error',
        text: 'Pilih minimal satu kandidat SOP yang belum tersimpan untuk dibuat ke Pusat SOP.',
      });
      return;
    }

    if (divisions.length === 0 || departments.length === 0) {
      setStatusNotice({
        type: 'error',
        text: 'Master Divisi & Departemen belum tersedia. Silakan lengkapi di menu Admin terlebih dahulu.',
      });
      return;
    }

    setSavingSops(true);
    setStatusNotice(null);
    const createdList: SopDocument[] = [];
    const updatedCandidatesMap = new Map<string, { sopId: string; docNumber: string }>();

    try {
      for (const cand of toSave) {
        const cfg = publishConfigs[cand.id] || resolveDefaultPublishConfig(cand);
        const div = divisions.find((d) => d.id === cfg.divisionId) || divisions[0];
        const divDepts = departments.filter((dep) => dep.divisionId === div.id);
        const dept =
          divDepts.find((dep) => dep.id === cfg.departmentId) ||
          divDepts[0] ||
          departments[0];

        const allowedToApprove = canApproveDivision(div.id);
        const finalStatus: SopStatus =
          cfg.status === 'Disetujui' && !allowedToApprove ? 'Review' : cfg.status;

        const sopId = makeSafeId('sop');
        const newSop: SopDocument = {
          id: sopId,
          docNumber: (cand.docNumberSuggestion || `SOP-MTG-${Date.now().toString().slice(-4)}`).slice(
            0,
            60
          ),
          title: cand.title.slice(0, 240),
          divisionId: div.id,
          divisionName: div.name,
          departmentId: dept.id,
          departmentName: dept.name,
          purpose: cand.purpose || `Prosedur standar hasil meeting "${meeting.title}".`,
          scope: cand.scope || `Berlaku untuk divisi ${div.name}.`,
          ownerUid: user.uid,
          ownerName: user.displayName,
          relatedRoles:
            cand.relatedRoles.length > 0 ? cand.relatedRoles.slice(0, 20) : ['Tim Terkait'],
          sections:
            cand.sections.length > 0
              ? cand.sections.map((sec, sIdx) => ({
                  id: makeSafeId(`sec_${sIdx + 1}`),
                  order: sIdx + 1,
                  title: sec.title || `Bab ${sIdx + 1}`,
                  content: sec.content,
                }))
              : [
                  {
                    id: makeSafeId('sec_1'),
                    order: 1,
                    title: 'Prosedur Pelaksanaan',
                    content: cand.rationale || cand.purpose || 'Ikuti hasil kesepakatan meeting.',
                  },
                ],
          attachments: [],
          effectiveDate: getTodayIso(),
          nextReviewDate: getNextYearIso(),
          status: finalStatus,
          accessLevel: cfg.accessLevel || 'Per Divisi',
          allowedUserUids: cfg.accessLevel === 'Rahasia' ? [user.uid] : [],
          viewerUids: [],
          version: 1,
          createdByUid: user.uid,
          createdByName: user.displayName,
          approvedByUid: finalStatus === 'Disetujui' ? user.uid : '',
          approvedByName: finalStatus === 'Disetujui' ? user.displayName : '',
        };

        const saved = await saveSopWithVersionAndIndex({
          sop: newSop,
          isNew: true,
          changeNote: `Dibuat dari rekaman AI meeting "${meeting.title}" (${meeting.date})`,
          actor: user,
          directory,
          idToken,
        });

        createdList.push(saved);
        updatedCandidatesMap.set(cand.id, { sopId: saved.id, docNumber: saved.docNumber });
        onSopCreated?.(saved);
      }

      const nextCandidates = analysis.sopCandidates.map((c) => {
        const createdRef = updatedCandidatesMap.get(c.id);
        return createdRef
          ? { ...c, savedSopId: createdRef.sopId, savedSopDocNumber: createdRef.docNumber }
          : c;
      });

      const updatedMeeting = await linkMultipleSopsToMeeting({
        meeting: { ...meeting, recordingAnalysis: analysis },
        sops: createdList,
        updatedCandidates: nextCandidates,
        actor: user,
        directory,
      });

      onMeetingUpdated(updatedMeeting);
      setAnalysis(updatedMeeting.recordingAnalysis || { ...analysis, sopCandidates: nextCandidates });
      setSelectedCandidateIds((prev) => {
        const next = new Set(prev);
        for (const id of updatedCandidatesMap.keys()) next.delete(id);
        return next;
      });
      setCreatedSopsBanner(createdList);
      setStatusNotice({
        type: 'success',
        text: `${createdList.length} dokumen SOP berhasil disimpan ke Pusat SOP dan ditautkan ke meeting ini.`,
      });
    } catch (err) {
      setStatusNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Gagal menyimpan kandidat SOP ke Pusat SOP.',
      });
    } finally {
      setSavingSops(false);
    }
  };

  const unsavedSelectedCount = useMemo(() => {
    if (!analysis) return 0;
    return analysis.sopCandidates.filter((c) => selectedCandidateIds.has(c.id) && !c.savedSopId)
      .length;
  }, [analysis, selectedCandidateIds]);

  return (
    <div className="p-4 sm:p-5 space-y-5">
      {/* Status Banner */}
      {statusNotice && (
        <div
          className={`px-3.5 py-2.5 rounded-lg border text-xs flex items-start justify-between gap-2.5 ${
            statusNotice.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200'
              : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-900 dark:text-rose-200'
          }`}
        >
          <div className="flex items-start gap-2">
            {statusNotice.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600 dark:text-emerald-400" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
            )}
            <span>{statusNotice.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setStatusNotice(null)}
            className="text-current opacity-70 hover:opacity-100 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Newly Created SOP Quick Links */}
      {createdSopsBanner.length > 0 && (
        <div className="p-3.5 bg-teal-50/70 dark:bg-teal-950/30 border border-teal-200 dark:border-teal-800 rounded-xl space-y-2">
          <div className="text-xs font-semibold text-teal-900 dark:text-teal-200 flex items-center gap-1.5">
            <BookOpen className="w-4 h-4 text-teal-600 dark:text-teal-400" />
            <span>Dokumen SOP Baru Berhasil Masuk ke Pusat SOP:</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {createdSopsBanner.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => onOpenLinkedSop(s.id)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-white dark:bg-slate-900 border border-teal-200 dark:border-teal-800 text-teal-800 dark:text-teal-300 hover:bg-teal-50 dark:hover:bg-teal-900/40 transition-colors cursor-pointer"
              >
                <span className="font-mono font-semibold">{s.docNumber}</span>
                <span className="truncate max-w-[200px]">— {s.title}</span>
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                  {s.status}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Section 1: Audio Capture & Multilingual Settings */}
      <div className="bg-[var(--surface-2)] dark:bg-slate-950/60 border border-[var(--border)] dark:border-slate-800 rounded-xl p-4 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <Mic className="w-4 h-4 text-[var(--accent)]" />
              <span>Rekaman Audio &amp; Analisa Multi-Bahasa AI</span>
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
              Rekam rapat langsung atau upload rekaman (Zoom/Teams/HP). Mendukung rapat campur bahasa
              (Indonesia, Jepang, Korea, Mandarin, Inggris) sekaligus ekstraksi draf SOP selektif.
            </p>
          </div>

          {/* Mode Toggle: Record vs Upload */}
          <div className="inline-flex items-center p-1 bg-[var(--surface)] dark:bg-slate-900 border border-[var(--border)] dark:border-slate-800 rounded-lg">
            <button
              type="button"
              disabled={isRecording || processing}
              onClick={() => setCaptureMode('record')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                captureMode === 'record'
                  ? 'bg-[var(--accent)] text-white'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <Mic className="w-3.5 h-3.5" />
              <span>Rekam Langsung</span>
            </button>
            <button
              type="button"
              disabled={isRecording || processing}
              onClick={() => setCaptureMode('upload')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                captureMode === 'upload'
                  ? 'bg-[var(--accent)] text-white'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Upload Audio</span>
            </button>
          </div>
        </div>

        {/* Multilingual Configuration Bar */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 pt-3 border-t border-slate-200/70 dark:border-slate-800">
          <div className="lg:col-span-8 space-y-1.5">
            <label className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
              <Globe className="w-3.5 h-3.5" />
              <span>Bahasa Peserta dalam Meeting (Bisa Multi-Bahasa)</span>
            </label>
            <div className="flex flex-wrap gap-1.5">
              {LANGUAGE_CHOICES.map((lang) => {
                const active = selectedLangs.includes(lang.code);
                return (
                  <button
                    key={lang.code}
                    type="button"
                    disabled={processing}
                    onClick={() => toggleLanguageChoice(lang.code)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md border transition-colors cursor-pointer ${
                      active
                        ? 'bg-[var(--accent-soft)] dark:bg-teal-950/50 text-[var(--accent-text)] dark:text-teal-300 border-teal-300 dark:border-teal-700'
                        : 'bg-[var(--surface)] dark:bg-slate-900 text-slate-600 dark:text-slate-400 border-[var(--border)] dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                    }`}
                  >
                    {active && <Check className="w-3 h-3" />}
                    <span>{lang.label}</span>
                    <span className="text-[10px] font-mono opacity-75">{lang.short}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="lg:col-span-4 space-y-1.5">
            <label className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
              <Languages className="w-3.5 h-3.5" />
              <span>Bahasa Terjemahan &amp; Draf SOP</span>
            </label>
            <select
              value={targetLanguage}
              disabled={processing}
              onChange={(e) => setTargetLanguage(e.target.value as 'id' | 'en' | 'ja')}
              className="w-full px-3 py-1.5 text-xs font-medium bg-[var(--surface)] dark:bg-slate-900 border border-[var(--border)] dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
            >
              <option value="id">Bahasa Indonesia</option>
              <option value="en">English (Bahasa Inggris)</option>
              <option value="ja">日本語 (Bahasa Jepang)</option>
            </select>
          </div>
        </div>

        {/* Consent Notice */}
        <div className="flex items-start gap-2 px-3 py-2 rounded-lg bg-amber-50/70 dark:bg-amber-950/25 border border-amber-200/80 dark:border-amber-800/60 text-[11px] text-amber-900 dark:text-amber-200">
          <ShieldAlert className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
          <span>
            <strong>Etika &amp; Penyimpanan:</strong> Pastikan seluruh peserta rapat mengetahui sesi ini direkam.
            Database hanya menyimpan teks transkrip, ringkasan &amp; draf SOP; file audio mentah dapat Anda unduh ke perangkat sebagai arsip lokal.
          </span>
        </div>

        {/* Capture Controls */}
        {!canEditMinutes ? (
          <div className="text-xs text-slate-500 dark:text-slate-400 italic py-2">
            Anda hanya memiliki akses melihat hasil rekaman meeting ini (khusus penyelenggara, peserta rapat, atau admin yang dapat merekam/mengunggah audio).
          </div>
        ) : captureMode === 'record' ? (
          <div className="bg-[var(--surface)] dark:bg-slate-900 border border-[var(--border)] dark:border-slate-800 rounded-xl p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div
                  className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 transition-colors ${
                    isRecording && !isPaused
                      ? 'bg-rose-600 text-white animate-pulse'
                      : isPaused
                        ? 'bg-amber-500 text-white'
                        : 'bg-[var(--accent-soft)] dark:bg-teal-950/60 text-[var(--accent)]'
                  }`}
                >
                  <Mic className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-lg font-mono font-bold text-slate-900 dark:text-slate-100 tabular-nums">
                      {formatClock(elapsedSeconds)}
                    </span>
                    {isRecording && (
                      <span
                        className={`text-[11px] font-semibold px-2 py-0.5 rounded-md ${
                          isPaused
                            ? 'bg-amber-100 dark:bg-amber-900/50 text-amber-800 dark:text-amber-300'
                            : 'bg-rose-100 dark:bg-rose-900/50 text-rose-700 dark:text-rose-300'
                        }`}
                      >
                        {isPaused ? 'Jeda' : `Merekam · Segmen ${activeChunkIndex + 1}`}
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {isRecording
                      ? 'Auto-split otomatis tiap 5 menit agar rapat panjang 1–2 jam tetap stabil.'
                      : 'Tekan Mulai Rekam untuk merekam suara rapat melalui mikrofon perangkat.'}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {!isRecording ? (
                  <button
                    type="button"
                    disabled={processing}
                    onClick={handleStartRecording}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <Mic className="w-3.5 h-3.5" />
                    <span>{queuedAudio.length > 0 ? 'Lanjut Rekam Segmen Baru' : 'Mulai Rekam'}</span>
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={handleTogglePause}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition-colors cursor-pointer"
                    >
                      {isPaused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
                      <span>{isPaused ? 'Lanjutkan' : 'Jeda'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleStopRecording}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 dark:bg-slate-100 dark:text-slate-900 hover:opacity-90 rounded-lg transition-opacity cursor-pointer"
                    >
                      <Square className="w-3.5 h-3.5 fill-current" />
                      <span>Selesai Rekam</span>
                    </button>
                  </>
                )}
              </div>
            </div>

            {/* Live Microphone Level Visualizer */}
            {isRecording && (
              <div className="flex items-end gap-1 h-9 px-3 py-1.5 bg-slate-50 dark:bg-slate-950 border border-slate-200/80 dark:border-slate-800 rounded-lg overflow-hidden">
                <Volume2 className="w-3.5 h-3.5 text-slate-400 mr-1.5 self-center shrink-0" />
                {audioLevels.map((lvl, idx) => (
                  <div
                    key={idx}
                    className={`flex-1 rounded-sm transition-all duration-75 ${
                      isPaused
                        ? 'bg-slate-300 dark:bg-slate-700'
                        : lvl > 65
                          ? 'bg-rose-500'
                          : 'bg-[var(--accent)]'
                    }`}
                    style={{ height: `${Math.max(12, lvl)}%` }}
                  />
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="bg-[var(--surface)] dark:bg-slate-900 border border-dashed border-slate-300 dark:border-slate-700 rounded-xl p-5 text-center space-y-2.5">
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept="audio/*,.mp3,.wav,.m4a,.webm,.ogg,.aac,.mp4,.flac"
              onChange={(e) => void handleUploadFiles(e.target.files)}
              className="hidden"
            />
            <div className="w-10 h-10 mx-auto rounded-xl bg-[var(--accent-soft)] dark:bg-teal-950/50 text-[var(--accent)] flex items-center justify-center">
              <FileAudio className="w-5 h-5" />
            </div>
            <div>
              <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                Upload Rekaman Meeting (Zoom, Teams, Google Meet, atau Voice Recorder HP)
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Format: MP3, M4A, WAV, WEBM, OGG, AAC, FLAC · Maks. 45 MB per file (bisa pilih beberapa bagian sekaligus)
              </p>
            </div>
            <button
              type="button"
              disabled={processing}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[var(--accent)] hover:opacity-95 rounded-lg transition-opacity cursor-pointer disabled:opacity-50"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Pilih File Audio</span>
            </button>
          </div>
        )}

        {captureError && (
          <div className="text-xs text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 rounded-lg px-3 py-2 flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{captureError}</span>
          </div>
        )}

        {/* Queued Audio Segments Ready for Transcription */}
        {queuedAudio.length > 0 && (
          <div className="bg-[var(--surface)] dark:bg-slate-900 border border-[var(--border)] dark:border-slate-800 rounded-xl p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                Antrean Audio Siap Diproses ({queuedAudio.length} segmen ·{' '}
                {formatFileSize(queuedAudio.reduce((s, q) => s + q.blob.size, 0))})
              </span>
              <button
                type="button"
                disabled={processing || isRecording}
                onClick={handleClearAllQueued}
                className="text-[11px] font-medium text-rose-600 dark:text-rose-400 hover:underline cursor-pointer disabled:opacity-40"
              >
                Bersihkan Semua
              </button>
            </div>

            <div className="space-y-2">
              {queuedAudio.map((item, idx) => (
                <div
                  key={item.id}
                  className="flex flex-col sm:flex-row sm:items-center gap-2.5 p-2.5 bg-[var(--surface-2)] dark:bg-slate-950 border border-slate-200/70 dark:border-slate-800 rounded-lg"
                >
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 text-xs font-medium text-slate-800 dark:text-slate-200">
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                        #{idx + 1}
                      </span>
                      <span className="truncate">{item.fileName}</span>
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      {formatFileSize(item.blob.size)}
                      {item.durationSeconds > 0 ? ` · Durasi ${formatClock(item.durationSeconds)}` : ''}
                      {idx > 0 ? ` · Offset ${formatClock(item.offsetSeconds)}` : ''}
                    </div>
                  </div>
                  <audio controls src={item.url} className="h-8 max-w-full sm:w-56" />
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleDownloadAudio(item)}
                      title="Unduh file audio untuk arsip lokal"
                      className="p-1.5 text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800 rounded-md cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={processing || isRecording}
                      onClick={() => handleRemoveQueuedAudio(item.id)}
                      title="Hapus segmen"
                      className="p-1.5 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 rounded-md cursor-pointer disabled:opacity-40"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200/70 dark:border-slate-800">
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                AI akan mentranskrip multi-bahasa, menerjemahkan ke{' '}
                <strong>
                  {targetLanguage === 'id'
                    ? 'Indonesia'
                    : targetLanguage === 'en'
                      ? 'Inggris'
                      : 'Jepang'}
                </strong>
                , menyusun ringkasan detail, dan mengekstrak kandidat SOP.
              </p>
              <button
                type="button"
                disabled={processing || isRecording}
                onClick={handleRunAiPipeline}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[var(--accent)] hover:opacity-95 rounded-lg transition-opacity cursor-pointer disabled:opacity-50"
              >
                {processing ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" />
                )}
                <span>{processing ? 'Memproses AI...' : 'Transkrip & Analisa AI'}</span>
              </button>
            </div>
          </div>
        )}

        {/* Live Progress Indicator */}
        {processing && (
          <div className="bg-[var(--surface)] dark:bg-slate-900 border border-teal-200 dark:border-teal-800 rounded-xl p-3.5 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-teal-900 dark:text-teal-200 flex items-center gap-2">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent)]" />
                {processingStep || 'Memproses rekaman audio...'}
              </span>
              <span className="font-mono font-semibold text-teal-700 dark:text-teal-300">
                {processingProgress}%
              </span>
            </div>
            <div className="w-full h-2 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
              <div
                className="h-full bg-[var(--accent)] transition-all duration-300"
                style={{ width: `${processingProgress}%` }}
              />
            </div>
          </div>
        )}
      </div>

      {/* Section 2: Analysis Results (Summary, Multilingual Transcript, Selective SOP Candidates) */}
      {analysis && (
        <div className="space-y-4">
          {/* Result Header & Sub-tabs */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-[var(--border)] dark:border-slate-800">
            <div className="flex flex-wrap items-center gap-1 p-1 bg-[var(--surface-3)] dark:bg-slate-950 border border-[var(--border)] dark:border-slate-800 rounded-lg w-fit">
              <button
                type="button"
                onClick={() => setResultTab('summary')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  resultTab === 'summary'
                    ? 'bg-[var(--surface)] dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <FileText className="w-3.5 h-3.5" />
                <span>Ringkasan &amp; Detail</span>
              </button>
              <button
                type="button"
                onClick={() => setResultTab('transcript')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  resultTab === 'transcript'
                    ? 'bg-[var(--surface)] dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <Languages className="w-3.5 h-3.5" />
                <span>Transkrip ({analysis.segments.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setResultTab('sop')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  resultTab === 'sop'
                    ? 'bg-[var(--surface)] dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Kandidat SOP ({analysis.sopCandidates.length})</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
              <span>Terdeteksi:</span>
              {analysis.detectedLanguages.map((code) => {
                const badge =
                  LANG_BADGE_MAP[code as MeetingLanguageCode] || LANG_BADGE_MAP.other;
                return (
                  <span
                    key={code}
                    className={`px-1.5 py-0.5 font-mono font-semibold text-[10px] rounded border ${badge.cls}`}
                  >
                    {badge.label}
                  </span>
                );
              })}
              {analysis.durationSeconds > 0 && (
                <span className="font-mono">· {formatClock(analysis.durationSeconds)}</span>
              )}
            </div>
          </div>

          {/* SUB-TAB 1: SUMMARY & DETAILED TOPICS */}
          {resultTab === 'summary' && (
            <div className="space-y-4">
              {/* Executive Summary */}
              <div className="bg-[var(--surface)] dark:bg-slate-900 border border-[var(--border)] dark:border-slate-800 rounded-xl p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                    Ringkasan Eksekutif Meeting
                  </h4>
                  {canEditMinutes && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={syncingMinutes}
                        onClick={handleApplyToOfficialMinutes}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[var(--accent)] hover:opacity-95 rounded-lg transition-opacity cursor-pointer disabled:opacity-50"
                      >
                        {syncingMinutes ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        )}
                        <span>Terapkan ke Notulen Resmi</span>
                      </button>
                      {onSwitchToMinutesTab && meeting.minutesVersion > 0 && (
                        <button
                          type="button"
                          onClick={onSwitchToMinutesTab}
                          className="text-xs font-medium text-[var(--accent-text)] dark:text-[var(--accent)] hover:underline cursor-pointer"
                        >
                          Buka Tab Notulen →
                        </button>
                      )}
                    </div>
                  )}
                </div>
                <p className="text-sm text-slate-800 dark:text-slate-200 whitespace-pre-line leading-relaxed">
                  {analysis.executiveSummary || 'Belum ada ringkasan.'}
                </p>
              </div>

              {/* Detailed Topic Breakdown */}
              {analysis.detailedTopics.length > 0 && (
                <div className="space-y-2.5">
                  <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                    Detail Pembahasan per Topik ({analysis.detailedTopics.length})
                  </h4>
                  <div className="space-y-2">
                    {analysis.detailedTopics.map((topic, idx) => {
                      const isOpen = expandedTopics[idx] ?? idx < 2;
                      return (
                        <div
                          key={idx}
                          className="bg-[var(--surface)] dark:bg-slate-900 border border-[var(--border)] dark:border-slate-800 rounded-xl overflow-hidden"
                        >
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedTopics((prev) => ({ ...prev, [idx]: !isOpen }))
                            }
                            className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-[var(--surface-2)] dark:hover:bg-slate-800/50 transition-colors cursor-pointer"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="text-xs font-mono font-semibold text-[var(--accent)]">
                                  #{idx + 1}
                                </span>
                                <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                                  {topic.topic}
                                </span>
                                {topic.timeRange && (
                                  <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 shrink-0">
                                    ({topic.timeRange})
                                  </span>
                                )}
                              </div>
                            </div>
                            {isOpen ? (
                              <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
                            ) : (
                              <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                            )}
                          </button>
                          {isOpen && (
                            <div className="px-4 pb-3.5 pt-1 border-t border-slate-100 dark:border-slate-800 space-y-2">
                              <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                                {topic.summary}
                              </p>
                              {topic.keyPoints.length > 0 && (
                                <ul className="space-y-1 pl-4 list-disc text-xs text-slate-700 dark:text-slate-300">
                                  {topic.keyPoints.map((kp, kIdx) => (
                                    <li key={kIdx}>{kp}</li>
                                  ))}
                                </ul>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Decisions & Action Items Grid */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="bg-[var(--surface)] dark:bg-slate-900 border border-[var(--border)] dark:border-slate-800 rounded-xl p-4 space-y-2.5">
                  <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                    <CheckSquare className="w-3.5 h-3.5 text-emerald-600" />
                    <span>Keputusan Rapat ({analysis.decisions.length})</span>
                  </h4>
                  {analysis.decisions.length === 0 ? (
                    <p className="text-xs text-slate-500 dark:text-slate-400 italic">
                      Tidak ada keputusan formal yang terdeteksi.
                    </p>
                  ) : (
                    <ol className="space-y-1.5 pl-4 list-decimal text-xs text-slate-800 dark:text-slate-200">
                      {analysis.decisions.map((d, idx) => (
                        <li key={idx} className="leading-relaxed">
                          {d}
                        </li>
                      ))}
                    </ol>
                  )}
                </div>

                <div className="bg-[var(--surface)] dark:bg-slate-900 border border-[var(--border)] dark:border-slate-800 rounded-xl p-4 space-y-2.5">
                  <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                    <ListChecks className="w-3.5 h-3.5 text-[var(--accent)]" />
                    <span>Tindak Lanjut / Action Items ({analysis.actionItems.length})</span>
                  </h4>
                  {analysis.actionItems.length === 0 ? (
                    <p className="text-xs text-slate-500 dark:text-slate-400 italic">
                      Tidak ada action item spesifik yang terdeteksi.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {analysis.actionItems.map((act, idx) => (
                        <div
                          key={idx}
                          className="p-2.5 rounded-lg bg-[var(--surface-2)] dark:bg-slate-950 border border-slate-200/70 dark:border-slate-800 text-xs"
                        >
                          <p className="font-medium text-slate-800 dark:text-slate-200">
                            {act.task}
                          </p>
                          <div className="flex flex-wrap items-center gap-2 mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                            <span>PIC: {act.assigneeName || 'Tim Terkait'}</span>
                            {act.dueDate && <span>· Tenggat: {act.dueDate}</span>}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* SUB-TAB 2: MULTILINGUAL TRANSCRIPT & SPEAKER MAPPING */}
          {resultTab === 'transcript' && (
            <div className="space-y-4">
              {/* Speaker Mapping Card */}
              {uniqueSpeakers.length > 0 && (
                <div className="bg-[var(--surface-2)] dark:bg-slate-950/60 border border-[var(--border)] dark:border-slate-800 rounded-xl p-3.5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
                      <Users className="w-3.5 h-3.5 text-[var(--accent)]" />
                      <span>Pemetaan Nama Pembicara ({uniqueSpeakers.length})</span>
                    </div>
                    {canEditMinutes && (
                      <button
                        type="button"
                        disabled={savingSpeakerMap}
                        onClick={handleSaveSpeakerMap}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold text-white bg-[var(--accent)] hover:opacity-95 rounded-md cursor-pointer disabled:opacity-50"
                      >
                        {savingSpeakerMap ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Save className="w-3 h-3" />
                        )}
                        <span>Simpan Nama Pembicara</span>
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                    {uniqueSpeakers.map((sp) => (
                      <div
                        key={sp}
                        className="flex items-center gap-2 p-2 bg-[var(--surface)] dark:bg-slate-900 border border-[var(--border)] dark:border-slate-800 rounded-lg"
                      >
                        <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 shrink-0">
                          {sp} →
                        </span>
                        <input
                          type="text"
                          list={`participants-list-${meeting.id}`}
                          disabled={!canEditMinutes}
                          value={speakerMapDraft[sp] || ''}
                          onChange={(e) =>
                            setSpeakerMapDraft((prev) => ({
                              ...prev,
                              [sp]: e.target.value,
                            }))
                          }
                          placeholder="Pilih / ketik nama..."
                          className="flex-1 min-w-0 text-xs bg-transparent text-slate-900 dark:text-slate-100 focus:outline-none"
                        />
                      </div>
                    ))}
                    <datalist id={`participants-list-${meeting.id}`}>
                      {participantDropdownOptions.map((name) => (
                        <option key={name} value={name} />
                      ))}
                    </datalist>
                  </div>
                </div>
              )}

              {/* Transcript Filter & Display Mode Toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={transcriptSearch}
                      onChange={(e) => setTranscriptSearch(e.target.value)}
                      placeholder="Cari isi transkrip..."
                      className="pl-8 pr-3 py-1.5 text-xs bg-[var(--surface)] dark:bg-slate-900 border border-[var(--border)] dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-[var(--accent)] w-48 sm:w-56"
                    />
                  </div>
                  <select
                    value={transcriptLangFilter}
                    onChange={(e) => setTranscriptLangFilter(e.target.value)}
                    className="px-2.5 py-1.5 text-xs bg-[var(--surface)] dark:bg-slate-900 border border-[var(--border)] dark:border-slate-700 rounded-lg text-slate-700 dark:text-slate-200"
                  >
                    <option value="all">Semua Bahasa</option>
                    {analysis.detectedLanguages.map((code) => (
                      <option key={code} value={code}>
                        Bahasa: {code.toUpperCase()}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <div className="inline-flex p-0.5 bg-[var(--surface-3)] dark:bg-slate-950 border border-[var(--border)] dark:border-slate-800 rounded-lg text-[11px]">
                    {(
                      [
                        { id: 'dual', label: 'Dual Bahasa' },
                        { id: 'original', label: 'Asli' },
                        { id: 'translated', label: 'Terjemahan' },
                      ] as const
                    ).map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setTranscriptMode(m.id)}
                        className={`px-2 py-1 rounded-md font-medium cursor-pointer ${
                          transcriptMode === m.id
                            ? 'bg-[var(--surface)] dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={handleCopyTranscript}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 bg-[var(--surface)] dark:bg-slate-900 border border-[var(--border)] dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    {copiedTranscript ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedTranscript ? 'Tersalin' : 'Salin'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleExportTranscriptMd}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 bg-[var(--surface)] dark:bg-slate-900 border border-[var(--border)] dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Export .MD</span>
                  </button>
                </div>
              </div>

              {/* Transcript Rows */}
              <div className="space-y-2 max-h-[520px] overflow-y-auto pr-1">
                {filteredSegments.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-slate-800 rounded-xl">
                    Tidak ada baris transkrip yang cocok dengan filter pencarian.
                  </div>
                ) : (
                  filteredSegments.map((seg) => {
                    const displaySpeaker =
                      speakerMapDraft[seg.speakerLabel] || seg.speakerName || seg.speakerLabel;
                    const badge = LANG_BADGE_MAP[seg.language] || LANG_BADGE_MAP.other;
                    const hasDifferentTranslation =
                      seg.translatedText &&
                      seg.translatedText.trim().toLowerCase() !==
                        seg.originalText.trim().toLowerCase();

                    return (
                      <div
                        key={seg.id}
                        className="p-3 bg-[var(--surface)] dark:bg-slate-900 border border-[var(--border)] dark:border-slate-800 rounded-xl space-y-1.5"
                      >
                        <div className="flex flex-wrap items-center gap-2 text-[11px]">
                          <span className="font-mono text-slate-500 dark:text-slate-400">
                            [{seg.timestamp}]
                          </span>
                          <span className="font-semibold text-slate-900 dark:text-slate-100">
                            {displaySpeaker}
                          </span>
                          <span
                            className={`px-1.5 py-0.2 font-mono font-semibold text-[10px] rounded border ${badge.cls}`}
                          >
                            {badge.label}
                          </span>
                        </div>

                        {(transcriptMode === 'dual' || transcriptMode === 'original') && (
                          <p className="text-xs text-slate-800 dark:text-slate-200 leading-relaxed">
                            {seg.originalText}
                          </p>
                        )}

                        {transcriptMode === 'translated' && (
                          <p className="text-xs text-slate-800 dark:text-slate-200 leading-relaxed">
                            {seg.translatedText || seg.originalText}
                          </p>
                        )}

                        {transcriptMode === 'dual' && hasDifferentTranslation && (
                          <p className="text-xs text-teal-900 dark:text-teal-200 bg-teal-50/60 dark:bg-teal-950/30 border-l-2 border-[var(--accent)] pl-2.5 py-1 rounded-r-md leading-relaxed">
                            <span className="text-[10px] font-semibold uppercase tracking-wide text-teal-700 dark:text-teal-400 mr-1.5">
                              {analysis.targetLanguage.toUpperCase()}:
                            </span>
                            {seg.translatedText}
                          </p>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {/* SUB-TAB 3: SELECTIVE MULTI-SOP CANDIDATE PICKER & EDITOR */}
          {resultTab === 'sop' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div>
                  <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Pilih &amp; Edit Poin yang Akan Dijadikan Dokumen SOP
                  </h4>
                  <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                    Centang kandidat yang sesuai, klik <strong>Edit Detail SOP</strong> untuk
                    menyesuaikan isi/divisi/langkah prosedur, lalu simpan sekaligus ke Pusat SOP.
                  </p>
                </div>
                {canCreateSop && (
                  <button
                    type="button"
                    onClick={handleAddManualCandidate}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[var(--accent-text)] dark:text-teal-300 bg-[var(--accent-soft)] dark:bg-teal-950/50 border border-teal-200 dark:border-teal-800 rounded-lg hover:opacity-90 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Tambah Kandidat Manual</span>
                  </button>
                )}
              </div>

              {!canCreateSop && (
                <div className="px-3.5 py-2.5 bg-slate-100 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 rounded-lg text-xs text-slate-700 dark:text-slate-300">
                  Akun dengan role <strong>{user.role}</strong> hanya dapat melihat rekomendasi kandidat SOP. Hubungi Penulis, Admin Divisi, atau Super Admin untuk menerbitkannya ke Pusat SOP.
                </div>
              )}

              {analysis.sopCandidates.length === 0 ? (
                <div className="p-6 text-center bg-[var(--surface-2)] dark:bg-slate-950/60 border border-dashed border-slate-300 dark:border-slate-700 rounded-xl space-y-2">
                  <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    AI tidak menemukan aturan/prosedur baru yang spesifik untuk dijadikan SOP dari rekaman ini.
                  </p>
                  {canCreateSop && (
                    <button
                      type="button"
                      onClick={handleAddManualCandidate}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-[var(--accent)] rounded-lg cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Buat Draf SOP Manual dari Meeting Ini</span>
                    </button>
                  )}
                </div>
              ) : (
                <div className="space-y-3">
                  {analysis.sopCandidates.map((cand) => {
                    const isSaved = Boolean(cand.savedSopId);
                    const isChecked = !isSaved && selectedCandidateIds.has(cand.id);
                    const cfg = publishConfigs[cand.id] || resolveDefaultPublishConfig(cand);
                    const resolvedDiv = divisions.find((d) => d.id === cfg.divisionId);
                    const resolvedDept = departments.find((d) => d.id === cfg.departmentId);

                    return (
                      <div
                        key={cand.id}
                        className={`rounded-xl border p-4 transition-colors ${
                          isSaved
                            ? 'bg-emerald-50/40 dark:bg-emerald-950/20 border-emerald-200 dark:border-emerald-800/70'
                            : isChecked
                              ? 'bg-[var(--surface)] dark:bg-slate-900 border-[var(--accent)] ring-1 ring-[var(--accent)]/25'
                              : 'bg-[var(--surface)] dark:bg-slate-900 border-[var(--border)] dark:border-slate-800'
                        }`}
                      >
                        <div className="flex items-start gap-3">
                          {canCreateSop && !isSaved ? (
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={() => toggleSelectCandidate(cand.id)}
                              className="mt-1 w-4 h-4 rounded accent-[var(--accent)] cursor-pointer shrink-0"
                            />
                          ) : (
                            <CheckCircle2
                              className={`mt-0.5 w-4 h-4 shrink-0 ${
                                isSaved ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'
                              }`}
                            />
                          )}

                          <div className="flex-1 min-w-0 space-y-2">
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="text-[11px] font-mono font-semibold px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                                    {cand.savedSopDocNumber || cand.docNumberSuggestion}
                                  </span>
                                  <span
                                    className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                                      cand.priority === 'Tinggi'
                                        ? 'bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300'
                                        : cand.priority === 'Rendah'
                                          ? 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                                          : 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                                    }`}
                                  >
                                    Prioritas {cand.priority}
                                  </span>
                                  {isSaved && (
                                    <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-900/50 text-emerald-800 dark:text-emerald-300">
                                      Sudah Disimpan ke Pusat SOP
                                    </span>
                                  )}
                                </div>
                                <h5 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mt-1">
                                  {cand.title}
                                </h5>
                              </div>

                              <div className="flex items-center gap-1.5 shrink-0">
                                {isSaved && cand.savedSopId ? (
                                  <button
                                    type="button"
                                    onClick={() => onOpenLinkedSop(cand.savedSopId!)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-emerald-800 dark:text-emerald-300 bg-emerald-100/80 dark:bg-emerald-900/40 hover:bg-emerald-100 rounded-lg cursor-pointer"
                                  >
                                    <BookOpen className="w-3.5 h-3.5" />
                                    <span>Buka SOP →</span>
                                  </button>
                                ) : (
                                  canCreateSop && (
                                    <>
                                      <button
                                        type="button"
                                        onClick={() => handleOpenCandidateEditor(cand)}
                                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg cursor-pointer"
                                      >
                                        <Edit3 className="w-3.5 h-3.5" />
                                        <span>Edit Detail SOP</span>
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => void handleRemoveCandidate(cand.id)}
                                        title="Hapus kandidat ini"
                                        className="p-1.5 text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 rounded-lg cursor-pointer"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </button>
                                    </>
                                  )
                                )}
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-600 dark:text-slate-400">
                              <span>
                                Divisi: <strong>{resolvedDiv?.name || cand.suggestedDivisionName || '-'}</strong>
                              </span>
                              <span>
                                Dept: <strong>{resolvedDept?.name || cand.suggestedDepartmentName || '-'}</strong>
                              </span>
                              <span>
                                Status Simpan: <strong>{cfg.status}</strong> ({cfg.accessLevel})
                              </span>
                              <span>· {cand.sections.length} Bab Prosedur</span>
                            </div>

                            {cand.purpose && (
                              <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                                {cand.purpose}
                              </p>
                            )}

                            {cand.rationale && (
                              <div className="text-[11px] text-slate-600 dark:text-slate-400 bg-[var(--surface-2)] dark:bg-slate-950/70 border border-slate-200/70 dark:border-slate-800 rounded-lg px-3 py-2 space-y-1">
                                <div>
                                  <strong className="text-slate-700 dark:text-slate-300">
                                    Alasan layak jadi SOP:
                                  </strong>{' '}
                                  {cand.rationale}
                                </div>
                                {cand.sourceExcerpt && (
                                  <div className="italic text-slate-500 dark:text-slate-400">
                                    Sumber rapat: &ldquo;{cand.sourceExcerpt}&rdquo;
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Sticky Action Bar for Saving Selected SOPs */}
              {canCreateSop && analysis.sopCandidates.some((c) => !c.savedSopId) && (
                <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 bg-[var(--surface-2)] dark:bg-slate-950 border border-[var(--border)] dark:border-slate-800 rounded-xl">
                  <div className="text-xs text-slate-700 dark:text-slate-300">
                    <strong>{unsavedSelectedCount}</strong> kandidat SOP dipilih untuk disimpan ke
                    Pusat SOP.
                  </div>
                  <button
                    type="button"
                    disabled={savingSops || unsavedSelectedCount === 0}
                    onClick={handleSaveSelectedSopsToRepository}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[var(--accent)] hover:opacity-95 rounded-lg transition-opacity cursor-pointer disabled:opacity-50"
                  >
                    {savingSops ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Save className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {savingSops
                        ? 'Menyimpan ke Pusat SOP...'
                        : `Simpan ${unsavedSelectedCount} SOP Terpilih ke Pusat SOP`}
                    </span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Full SOP Candidate Editor Modal */}
      {editingCandidateId && editDraft && editPublishDraft && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5">
          <div className="w-full max-w-3xl max-h-[90vh] bg-[var(--surface)] dark:bg-slate-900 border border-[var(--border)] dark:border-slate-800 rounded-2xl shadow-2xl flex flex-col overflow-hidden">
            {/* Modal Header */}
            <div className="px-5 py-3.5 border-b border-[var(--border)] dark:border-slate-800 flex items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  Edit Detail Draf SOP Sebelum Disimpan
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Sesuaikan nomor dokumen, divisi, status, tujuan, dan langkah prosedur sesuai standar perusahaan.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setEditingCandidateId(null);
                  setEditDraft(null);
                  setEditPublishDraft(null);
                }}
                className="p-1.5 text-slate-500 hover:text-slate-900 dark:hover:text-slate-200 rounded-lg cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-5 overflow-y-auto space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Nomor Dokumen SOP
                  </label>
                  <input
                    type="text"
                    value={editDraft.docNumberSuggestion}
                    onChange={(e) =>
                      setEditDraft({ ...editDraft, docNumberSuggestion: e.target.value })
                    }
                    className="w-full px-3 py-2 font-mono bg-[var(--surface-2)] dark:bg-slate-950 border border-[var(--border)] dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Judul Dokumen SOP
                  </label>
                  <input
                    type="text"
                    value={editDraft.title}
                    onChange={(e) => setEditDraft({ ...editDraft, title: e.target.value })}
                    className="w-full px-3 py-2 bg-[var(--surface-2)] dark:bg-slate-950 border border-[var(--border)] dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Divisi
                  </label>
                  <select
                    value={editPublishDraft.divisionId}
                    onChange={(e) => {
                      const nextDivId = e.target.value;
                      const firstDept = departments.find((d) => d.divisionId === nextDivId);
                      setEditPublishDraft({
                        ...editPublishDraft,
                        divisionId: nextDivId,
                        departmentId: firstDept?.id || '',
                      });
                    }}
                    className="w-full px-2.5 py-2 bg-[var(--surface-2)] dark:bg-slate-950 border border-[var(--border)] dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                  >
                    {divisions.map((div) => (
                      <option key={div.id} value={div.id}>
                        {div.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Departemen
                  </label>
                  <select
                    value={editPublishDraft.departmentId}
                    onChange={(e) =>
                      setEditPublishDraft({ ...editPublishDraft, departmentId: e.target.value })
                    }
                    className="w-full px-2.5 py-2 bg-[var(--surface-2)] dark:bg-slate-950 border border-[var(--border)] dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                  >
                    {departments
                      .filter((dep) => dep.divisionId === editPublishDraft.divisionId)
                      .map((dep) => (
                        <option key={dep.id} value={dep.id}>
                          {dep.name}
                        </option>
                      ))}
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Status Publikasi
                  </label>
                  <select
                    value={editPublishDraft.status}
                    onChange={(e) =>
                      setEditPublishDraft({
                        ...editPublishDraft,
                        status: e.target.value as SopStatus,
                      })
                    }
                    className="w-full px-2.5 py-2 bg-[var(--surface-2)] dark:bg-slate-950 border border-[var(--border)] dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                  >
                    <option value="Draft">Draft</option>
                    <option value="Review">Review</option>
                    {canApproveDivision(editPublishDraft.divisionId) && (
                      <option value="Disetujui">Disetujui (Langsung Aktif)</option>
                    )}
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Tingkat Akses
                  </label>
                  <select
                    value={editPublishDraft.accessLevel}
                    onChange={(e) =>
                      setEditPublishDraft({
                        ...editPublishDraft,
                        accessLevel: e.target.value as AccessLevel,
                      })
                    }
                    className="w-full px-2.5 py-2 bg-[var(--surface-2)] dark:bg-slate-950 border border-[var(--border)] dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                  >
                    <option value="Umum">Umum</option>
                    <option value="Per Divisi">Per Divisi</option>
                    <option value="Rahasia">Rahasia</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Tujuan SOP
                  </label>
                  <textarea
                    rows={3}
                    value={editDraft.purpose}
                    onChange={(e) => setEditDraft({ ...editDraft, purpose: e.target.value })}
                    className="w-full px-3 py-2 bg-[var(--surface-2)] dark:bg-slate-950 border border-[var(--border)] dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Ruang Lingkup
                  </label>
                  <textarea
                    rows={3}
                    value={editDraft.scope}
                    onChange={(e) => setEditDraft({ ...editDraft, scope: e.target.value })}
                    className="w-full px-3 py-2 bg-[var(--surface-2)] dark:bg-slate-950 border border-[var(--border)] dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Peran / Pihak Terkait (pisahkan dengan koma)
                </label>
                <input
                  type="text"
                  value={editDraft.relatedRoles.join(', ')}
                  onChange={(e) =>
                    setEditDraft({
                      ...editDraft,
                      relatedRoles: e.target.value
                        .split(',')
                        .map((s) => s.trim())
                        .filter(Boolean),
                    })
                  }
                  className="w-full px-3 py-2 bg-[var(--surface-2)] dark:bg-slate-950 border border-[var(--border)] dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                />
              </div>

              {/* Editable Procedure Sections */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <label className="font-semibold text-slate-700 dark:text-slate-300">
                    Bab &amp; Langkah Prosedur ({editDraft.sections.length})
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      setEditDraft({
                        ...editDraft,
                        sections: [
                          ...editDraft.sections,
                          {
                            title: `${editDraft.sections.length + 1}. Bagian Baru`,
                            content: '',
                          },
                        ],
                      })
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-[var(--accent-text)] dark:text-teal-300 bg-[var(--accent-soft)] dark:bg-teal-950/50 rounded-md cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    <span>Tambah Bab</span>
                  </button>
                </div>

                <div className="space-y-2.5">
                  {editDraft.sections.map((sec, sIdx) => (
                    <div
                      key={sIdx}
                      className="p-3 bg-[var(--surface-2)] dark:bg-slate-950 border border-[var(--border)] dark:border-slate-800 rounded-xl space-y-2"
                    >
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          value={sec.title}
                          onChange={(e) => {
                            const nextSecs = editDraft.sections.map((s, idx) =>
                              idx === sIdx ? { ...s, title: e.target.value } : s
                            );
                            setEditDraft({ ...editDraft, sections: nextSecs });
                          }}
                          placeholder={`Judul Bab ${sIdx + 1}`}
                          className="flex-1 px-2.5 py-1.5 font-semibold bg-[var(--surface)] dark:bg-slate-900 border border-[var(--border)] dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100"
                        />
                        {editDraft.sections.length > 1 && (
                          <button
                            type="button"
                            onClick={() => {
                              const nextSecs = editDraft.sections.filter((_, idx) => idx !== sIdx);
                              setEditDraft({ ...editDraft, sections: nextSecs });
                            }}
                            className="p-1.5 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50 rounded-lg cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                      <textarea
                        rows={4}
                        value={sec.content}
                        onChange={(e) => {
                          const nextSecs = editDraft.sections.map((s, idx) =>
                            idx === sIdx ? { ...s, content: e.target.value } : s
                          );
                          setEditDraft({ ...editDraft, sections: nextSecs });
                        }}
                        placeholder="Tuliskan langkah prosedur secara jelas dan bernomor..."
                        className="w-full px-2.5 py-1.5 bg-[var(--surface)] dark:bg-slate-900 border border-[var(--border)] dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-200 leading-relaxed"
                      />
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Modal Footer */}
            <div className="px-5 py-3.5 border-t border-[var(--border)] dark:border-slate-800 flex items-center justify-end gap-2 bg-[var(--surface-2)] dark:bg-slate-950/60">
              <button
                type="button"
                onClick={() => {
                  setEditingCandidateId(null);
                  setEditDraft(null);
                  setEditPublishDraft(null);
                }}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 bg-[var(--surface)] dark:bg-slate-800 border border-[var(--border)] dark:border-slate-700 rounded-lg cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleSaveCandidateEdits}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[var(--accent)] hover:opacity-95 rounded-lg cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" />
                <span>Simpan Perubahan Draf</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
