'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  Headphones,
  Loader2,
  Mic,
  Play,
  Repeat,
  Sparkles,
  Square,
  Turtle,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { tokenize } from '@/lib/glossary/tokens';
import { englishVoices, RATE_KEY, readStored, VOICE_KEY } from '@/components/reader/use-read-aloud';
import { useClientSession } from '@/components/session/session-provider';
import { countActivity } from '@/lib/activity/client';
import {
  flaggedWordKeys,
  MAX_AUDIO_BYTES,
  MAX_RECORDING_SECONDS,
  pronunciationWordKey,
  type PronunciationAssessment,
} from '@/lib/pronunciation';
import { recordingToWav } from '@/lib/wav';
import type { PronunciationScoreResponse, PronunciationUsageResponse } from '@/app/api/pronunciation/route';

export interface ShadowingSentence {
  id: string;
  textEn: string;
  textVi: string;
}

interface Progress {
  index: number;
  /** Best AI score (0–100) per sentence id. */
  best: Record<string, number>;
}

interface Recording {
  sentenceId: string;
  blob: Blob;
  url: string;
}

const SLOW_RATE = 0.7;
/** Recorder formats to try, best first; Safari only makes mp4. */
const RECORDER_TYPES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];

function storageKey(articleId: string) {
  return `rti:shadowing:${articleId}`;
}

function loadProgress(articleId: string): Progress {
  try {
    const raw = JSON.parse(localStorage.getItem(storageKey(articleId)) ?? 'null');
    if (raw && typeof raw.index === 'number' && raw.best && typeof raw.best === 'object') return raw;
  } catch {
    // Unreadable or no storage: start over.
  }
  return { index: 0, best: {} };
}

function saveProgress(articleId: string, progress: Progress) {
  try {
    localStorage.setItem(storageKey(articleId), JSON.stringify(progress));
  } catch {
    // Private browsing: progress lasts for this page only.
  }
}

function scoreStyle(score: number) {
  if (score >= 85) return 'text-emerald-700 dark:text-emerald-400 border-emerald-500/40 bg-emerald-500/5';
  if (score >= 65) return 'text-sky-700 dark:text-sky-400 border-sky-500/40 bg-sky-500/5';
  if (score >= 45) return 'text-amber-700 dark:text-amber-400 border-amber-500/40 bg-amber-500/5';
  return 'text-red-700 dark:text-red-400 border-red-500/40 bg-red-500/5';
}

function micErrorMessage(error: unknown): string {
  const name = error instanceof DOMException ? error.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'Trình duyệt chưa cho dùng micro. Hãy cho phép micro cho trang này (biểu tượng ổ khóa cạnh địa chỉ) rồi thử lại.';
  }
  if (name === 'NotFoundError') return 'Không tìm thấy micro. Hãy cắm hoặc bật micro rồi thử lại.';
  return 'Không mở được micro. Hãy thử lại.';
}

/** The sentence with the words the AI flagged underlined. */
function MarkedSentence({ text, assessment }: { text: string; assessment: PronunciationAssessment }) {
  const flagged = flaggedWordKeys(assessment);
  return (
    <p className="text-base leading-relaxed">
      {tokenize(text).map((token, i) =>
        token.isWord && flagged.has(pronunciationWordKey(token.text)) ? (
          <span
            key={i}
            className="font-semibold text-red-700 underline decoration-red-500/70 decoration-wavy underline-offset-4 dark:text-red-400"
          >
            {token.text}
          </span>
        ) : (
          <React.Fragment key={i}>{token.text}</React.Fragment>
        )
      )}
    </p>
  );
}

/**
 * Shadowing: listen to a sentence, record yourself saying it, then play the
 * two back to compare. Signed-in learners can also have the recording scored
 * by AI. Recordings stay in the browser unless sent for scoring, and the
 * server does not keep them.
 */
export function ShadowingPractice({ articleId, sentences: allSentences }: { articleId: string; sentences: ShadowingSentence[] }) {
  const sentences = useMemo(() => allSentences.filter((s) => tokenize(s.textEn).some((t) => t.isWord)), [allSentences]);
  const session = useClientSession();
  const signedIn = session.status === 'ready' && Boolean(session.user);

  const [ttsSupported, setTtsSupported] = useState<boolean | null>(null);
  const [micSupported, setMicSupported] = useState<boolean | null>(null);
  const [progress, setProgress] = useState<Progress>({ index: 0, best: {} });
  const [showVi, setShowVi] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [recState, setRecState] = useState<'idle' | 'starting' | 'recording'>('idle');
  const [elapsed, setElapsed] = useState(0);
  const [recording, setRecording] = useState<Recording | null>(null);
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [scoring, setScoring] = useState(false);
  const [results, setResults] = useState<Record<string, PronunciationAssessment>>({});
  const [usage, setUsage] = useState<PronunciationUsageResponse | null>(null);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const recordingRef = useRef<Recording | null>(null);

  const index = Math.min(progress.index, Math.max(sentences.length - 1, 0));
  const sentence = sentences[index];
  const ownRecording = recording && sentence && recording.sentenceId === sentence.id ? recording : null;
  const result = sentence ? results[sentence.id] : undefined;

  useEffect(() => {
    // Stored progress, voices and the microphone only exist in the browser.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setProgress(loadProgress(articleId));
    setMicSupported(Boolean(navigator.mediaDevices?.getUserMedia) && typeof MediaRecorder !== 'undefined');
    if (!('speechSynthesis' in window)) {
      setTtsSupported(false);
      return;
    }
    const synth = window.speechSynthesis;
    const update = () => setTtsSupported(englishVoices().length > 0);
    update();
    synth.addEventListener('voiceschanged', update);
    return () => {
      synth.removeEventListener('voiceschanged', update);
      synth.cancel();
    };
  }, [articleId]);

  useEffect(() => {
    if (!signedIn) return;
    let active = true;
    fetch('/api/pronunciation', { cache: 'no-store', credentials: 'same-origin' })
      .then((res) => (res.ok ? (res.json() as Promise<PronunciationUsageResponse>) : null))
      .catch(() => null)
      .then((data) => {
        if (active && data) setUsage(data);
      });
    return () => {
      active = false;
    };
  }, [signedIn]);

  // Stop the microphone and free the recording when leaving the page.
  useEffect(() => {
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      streamRef.current?.getTracks().forEach((t) => t.stop());
      if (recordingRef.current) URL.revokeObjectURL(recordingRef.current.url);
      audioRef.current?.pause();
    };
  }, []);

  const stopPlayback = useCallback(() => {
    window.speechSynthesis?.cancel();
    audioRef.current?.pause();
    setPlaying(false);
    setSpeaking(false);
  }, []);

  const speak = useCallback((text: string, slow = false, onEnd?: () => void) => {
    const synth = window.speechSynthesis;
    synth.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    const voices = englishVoices();
    const voice = voices.find((v) => v.voiceURI === readStored(VOICE_KEY)) ?? voices[0];
    if (voice) utterance.voice = voice;
    utterance.lang = voice?.lang ?? 'en-US';
    const storedRate = Number(readStored(RATE_KEY));
    const rate = storedRate > 0 && storedRate <= 2 ? storedRate : 1;
    utterance.rate = slow ? Math.min(rate, SLOW_RATE) : rate;
    utterance.onstart = () => setSpeaking(true);
    utterance.onend = () => {
      setSpeaking(false);
      onEnd?.();
    };
    utterance.onerror = () => setSpeaking(false);
    synth.speak(utterance);
  }, []);

  const playRecording = useCallback((rec: Recording) => {
    audioRef.current?.pause();
    const audio = new Audio(rec.url);
    audioRef.current = audio;
    audio.onended = () => setPlaying(false);
    audio.onerror = () => setPlaying(false);
    setPlaying(true);
    void audio.play().catch(() => setPlaying(false));
  }, []);

  const keepRecording = useCallback((next: Recording | null) => {
    if (recordingRef.current) URL.revokeObjectURL(recordingRef.current.url);
    recordingRef.current = next;
    setRecording(next);
  }, []);

  const stopRecording = useCallback(() => {
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = null;
    if (recorderRef.current?.state === 'recording') recorderRef.current.stop();
  }, []);

  const startRecording = useCallback(async () => {
    if (!sentence || recState !== 'idle') return;
    stopPlayback();
    setError(null);
    setRecState('starting');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 },
      });
      streamRef.current = stream;
      const type = RECORDER_TYPES.find((t) => MediaRecorder.isTypeSupported(t));
      const recorder = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
      const chunks: Blob[] = [];
      const sentenceId = sentence.id;
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunks.push(event.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
        recorderRef.current = null;
        setRecState('idle');
        const blob = new Blob(chunks, { type: recorder.mimeType || type || 'audio/webm' });
        if (blob.size > 0) {
          keepRecording({ sentenceId, blob, url: URL.createObjectURL(blob) });
          countActivity('shadowingRecordings');
        }
      };
      recorderRef.current = recorder;
      recorder.start();
      const started = Date.now();
      setElapsed(0);
      setRecState('recording');
      timerRef.current = setInterval(() => {
        const seconds = (Date.now() - started) / 1000;
        setElapsed(seconds);
        if (seconds >= MAX_RECORDING_SECONDS) stopRecording();
      }, 200);
    } catch (err) {
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
      setRecState('idle');
      setError(micErrorMessage(err));
    }
  }, [keepRecording, recState, sentence, stopPlayback, stopRecording]);

  const goTo = useCallback(
    (next: number) => {
      stopRecording();
      stopPlayback();
      const target = Math.max(0, Math.min(next, sentences.length - 1));
      const updated = { ...progress, index: target };
      setProgress(updated);
      saveProgress(articleId, updated);
      setError(null);
    },
    [articleId, progress, sentences.length, stopPlayback, stopRecording]
  );

  const score = useCallback(async () => {
    if (!ownRecording || scoring) return;
    stopPlayback();
    setScoring(true);
    setError(null);
    try {
      // WAV is read by every model; keep the browser's own file if it cannot be converted.
      const audio = await recordingToWav(ownRecording.blob, MAX_RECORDING_SECONDS).catch(() => ownRecording.blob);
      if (audio.size > MAX_AUDIO_BYTES) {
        setError('Bản ghi quá dài. Hãy ghi lại ngắn hơn 30 giây.');
        return;
      }
      const form = new FormData();
      form.append('sentenceId', ownRecording.sentenceId);
      form.append('audio', audio, audio.type === 'audio/wav' ? 'recording.wav' : 'recording');
      const res = await fetch('/api/pronunciation', { method: 'POST', body: form, credentials: 'same-origin' });
      const data = (await res.json().catch(() => null)) as
        | (PronunciationScoreResponse & { message?: string })
        | { message?: string; used?: number; limit?: number }
        | null;
      if (!res.ok || !data || !('assessment' in data)) {
        setError(data?.message ?? 'Chưa chấm được. Vui lòng thử lại.');
        if (data && 'used' in data && typeof data.used === 'number') {
          setUsage((u) => (u ? { ...u, used: data.used as number } : u));
        }
        return;
      }
      const { assessment, used, limit } = data;
      setResults((r) => ({ ...r, [ownRecording.sentenceId]: assessment }));
      setUsage((u) => (u ? { ...u, used, limit } : u));
      const best = Math.max(progress.best[ownRecording.sentenceId] ?? 0, assessment.score);
      const updated = { ...progress, best: { ...progress.best, [ownRecording.sentenceId]: best } };
      setProgress(updated);
      saveProgress(articleId, updated);
    } catch {
      setError('Mất kết nối khi gửi bản ghi. Vui lòng thử lại.');
    } finally {
      setScoring(false);
    }
  }, [articleId, ownRecording, progress, scoring, stopPlayback]);

  if (sentences.length === 0) {
    return <p className="text-sm text-muted-foreground">Bài này chưa có câu nào để luyện nhại giọng.</p>;
  }

  const scored = sentences.filter((s) => progress.best[s.id] !== undefined);
  const average = scored.length ? scored.reduce((sum, s) => sum + progress.best[s.id], 0) / scored.length : 0;
  const isLast = index === sentences.length - 1;
  const remaining = usage ? Math.max(0, usage.limit - usage.used) : null;
  const recordingNow = recState === 'recording';

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-muted-foreground sm:text-sm">
        <span className="font-medium text-foreground">
          Câu {index + 1}/{sentences.length}
        </span>
        <span aria-live="polite">
          Đã chấm {scored.length}/{sentences.length} câu
          {scored.length > 0 && <> · Điểm trung bình {Math.round(average)}</>}
        </span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
        <div className="h-full bg-primary transition-all" style={{ width: `${((index + 1) / sentences.length) * 100}%` }} />
      </div>

      {ttsSupported === false && (
        <p className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-amber-800 dark:text-amber-300">
          Trình duyệt này không có giọng đọc tiếng Anh nên không phát được câu mẫu. Hãy thử Chrome, Edge hoặc Safari.
        </p>
      )}
      {micSupported === false && (
        <p className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-amber-800 dark:text-amber-300">
          Trình duyệt này không ghi âm được. Hãy mở trang bằng Chrome, Edge, Firefox hoặc Safari bản mới.
        </p>
      )}

      <div className="space-y-4 rounded-2xl border border-border/80 bg-card p-4 shadow-sm sm:p-6">
        <div className="space-y-2">
          {result ? (
            <MarkedSentence text={sentence.textEn} assessment={result} />
          ) : (
            <p className="text-base font-medium leading-relaxed text-foreground sm:text-lg">{sentence.textEn}</p>
          )}
          {showVi && <p className="text-sm italic text-muted-foreground">{sentence.textVi}</p>}
        </div>

        {/* 1. Listen */}
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" onClick={() => speak(sentence.textEn)} disabled={!ttsSupported || recordingNow} className="gap-1.5">
            <Headphones className="h-4 w-4" />
            <span>{speaking ? 'Đang đọc…' : 'Nghe câu mẫu'}</span>
          </Button>
          <Button type="button" variant="outline" onClick={() => speak(sentence.textEn, true)} disabled={!ttsSupported || recordingNow} className="gap-1.5">
            <Turtle className="h-4 w-4" />
            <span>Nghe chậm</span>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setShowVi((v) => !v)}
            className="ml-auto gap-1.5 text-muted-foreground"
            aria-pressed={showVi}
          >
            {showVi ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            <span>{showVi ? 'Ẩn nghĩa' : 'Nghĩa tiếng Việt'}</span>
          </Button>
        </div>

        {/* 2. Record and compare */}
        <div className="flex flex-wrap items-center gap-2 border-t border-border/60 pt-4">
          {recordingNow ? (
            <Button type="button" variant="destructive" onClick={stopRecording} className="gap-1.5">
              <Square className="h-4 w-4" />
              <span>Dừng ({Math.floor(elapsed)}s/{MAX_RECORDING_SECONDS}s)</span>
            </Button>
          ) : (
            <Button type="button" onClick={startRecording} disabled={!micSupported || recState === 'starting' || scoring} className="gap-1.5">
              {recState === 'starting' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Mic className="h-4 w-4" />}
              <span>{ownRecording ? 'Ghi âm lại' : 'Ghi âm giọng mình'}</span>
            </Button>
          )}
          {ownRecording && !recordingNow && (
            <>
              <Button type="button" variant="outline" onClick={() => playRecording(ownRecording)} className="gap-1.5">
                <Play className="h-4 w-4" />
                <span>{playing ? 'Đang phát…' : 'Nghe lại giọng mình'}</span>
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => speak(sentence.textEn, false, () => playRecording(ownRecording))}
                disabled={!ttsSupported}
                className="gap-1.5"
                title="Phát câu mẫu rồi phát ngay giọng của bạn"
              >
                <Repeat className="h-4 w-4" />
                <span>So: mẫu → giọng mình</span>
              </Button>
            </>
          )}
          {recordingNow && (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-red-600 dark:text-red-400" aria-live="polite">
              <span className="h-2 w-2 animate-pulse rounded-full bg-red-600" aria-hidden="true" />
              Đang ghi âm — đọc to câu trên
            </span>
          )}
        </div>

        {/* 3. AI scoring */}
        <div className="space-y-3 border-t border-border/60 pt-4">
          {!signedIn ? (
            <p className="text-xs text-muted-foreground">
              <Link href="/login" className="font-semibold text-primary hover:underline">
                Đăng nhập
              </Link>{' '}
              để AI chấm phát âm ({usage?.limit ?? 30} lượt mỗi ngày). Ghi âm và nghe lại thì không cần đăng nhập.
            </p>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                onClick={score}
                disabled={!ownRecording || scoring || recordingNow || remaining === 0 || usage?.available === false}
                className="gap-1.5"
              >
                {scoring ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                <span>{scoring ? 'AI đang nghe…' : 'Chấm phát âm bằng AI'}</span>
              </Button>
              {usage && (
                <span className="text-xs text-muted-foreground">
                  {usage.available ? `Còn ${remaining}/${usage.limit} lượt hôm nay` : 'Chức năng chấm chưa được bật.'}
                </span>
              )}
              {!ownRecording && <span className="text-xs text-muted-foreground">Ghi âm câu này trước đã.</span>}
            </div>
          )}

          {error && (
            <p role="alert" className="rounded-lg border border-red-500/30 bg-red-500/5 p-3 text-sm text-red-700 dark:text-red-400">
              {error}
            </p>
          )}

          {result && (
            <div className={cn('space-y-3 rounded-xl border p-4', scoreStyle(result.score))}>
              <div className="flex items-baseline gap-3">
                <span className="text-3xl font-extrabold tabular-nums">{result.score}</span>
                <span className="text-sm font-medium text-foreground">/100 · {result.summaryVi}</span>
              </div>
              {result.transcript && (
                <p className="text-xs text-muted-foreground">
                  AI nghe được: <span className="italic text-foreground/80">“{result.transcript}”</span>
                </p>
              )}
              {result.words.length > 0 && (
                <ul className="space-y-2 text-sm text-foreground">
                  {result.words.map((w) => (
                    <li key={w.word} className="rounded-lg bg-background/70 p-2.5">
                      <span className="font-semibold text-red-700 dark:text-red-400">{w.word}</span>
                      {w.heard && <span className="text-muted-foreground"> (nghe như “{w.heard}”)</span>}
                      <span>: {w.issueVi}</span>
                      {w.tipVi && <span className="mt-0.5 block text-xs text-muted-foreground">{w.tipVi}</span>}
                    </li>
                  ))}
                </ul>
              )}
              {result.tipsVi.length > 0 && (
                <ul className="list-disc space-y-1 pl-5 text-sm text-foreground/90">
                  {result.tipsVi.map((tip, i) => (
                    <li key={i}>{tip}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
          <p className="text-[11px] leading-relaxed text-muted-foreground">
            Bản ghi chỉ nằm trên máy bạn. Khi bấm chấm, bản ghi được gửi tới Google Gemini để chấm rồi bỏ đi, ReadToImprove
            không lưu lại. Điểm do AI ước lượng, dùng để tham khảo.
          </p>
        </div>

        <div className="flex items-center justify-between border-t border-border/60 pt-3">
          <Button type="button" variant="ghost" size="sm" onClick={() => goTo(index - 1)} disabled={index === 0} className="gap-1">
            <ChevronLeft className="h-4 w-4" />
            <span>Câu trước</span>
          </Button>
          <Button type="button" variant="ghost" size="sm" onClick={() => goTo(index + 1)} disabled={isLast} className="gap-1">
            <span>Câu tiếp</span>
            <ChevronRight className="h-4 w-4" />
          </Button>
        </div>
      </div>
    </div>
  );
}
