'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

export type ReadAloudStatus = 'idle' | 'playing' | 'paused';

export const READ_ALOUD_RATES = [0.75, 0.9, 1, 1.15] as const;
export const RATE_KEY = 'rti:tts-rate';
export const VOICE_KEY = 'rti:tts-voice';

export interface ReadAloudVoice {
  uri: string;
  label: string;
  lang: string;
}

interface Sentence {
  id: string;
  textEn: string;
}

/** English voices first by accent (US, then UK, then others), then by name. */
export function englishVoices(): SpeechSynthesisVoice[] {
  const rank = (v: SpeechSynthesisVoice) => (/^en[-_]US/i.test(v.lang) ? 0 : /^en[-_]GB/i.test(v.lang) ? 1 : 2);
  return window.speechSynthesis
    .getVoices()
    .filter((v) => /^en([-_]|$)/i.test(v.lang))
    .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}

export function readStored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function store(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Private browsing: the choice lasts for this page only.
  }
}

/**
 * Reads an article aloud with the browser's own English voices, one sentence
 * at a time, so the sentence being read can be marked and the reader can skip
 * back and forth. Nothing is sent to a server.
 */
export function useReadAloud(sentences: Sentence[]) {
  const [supported, setSupported] = useState(false);
  const [voices, setVoices] = useState<ReadAloudVoice[]>([]);
  const [voiceUri, setVoiceUri] = useState<string | null>(null);
  const [rate, setRateState] = useState<number>(1);
  const [status, setStatus] = useState<ReadAloudStatus>('idle');
  const [index, setIndex] = useState(-1);

  // Each start gets a new run number; callbacks of an older run are ignored,
  // because cancel() still fires "end" or "error" on the utterance it stops.
  const run = useRef(0);
  const settings = useRef({ rate: 1, voiceUri: null as string | null });
  const sentencesRef = useRef(sentences);
  useEffect(() => {
    sentencesRef.current = sentences;
  }, [sentences]);

  useEffect(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const storedRate = Number(readStored(RATE_KEY));
    const initialRate = READ_ALOUD_RATES.includes(storedRate as (typeof READ_ALOUD_RATES)[number]) ? storedRate : 1;
    settings.current.rate = initialRate;
    settings.current.voiceUri = readStored(VOICE_KEY);

    const update = () => {
      const list = englishVoices();
      setVoices(list.map((v) => ({ uri: v.voiceURI, label: `${v.name} (${v.lang})`, lang: v.lang })));
      setSupported(list.length > 0);
      if (!list.some((v) => v.voiceURI === settings.current.voiceUri)) {
        settings.current.voiceUri = list[0]?.voiceURI ?? null;
      }
      setVoiceUri(settings.current.voiceUri);
    };
    // Settings read from storage and the voice list only exist in the browser.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setRateState(initialRate);
    update();
    const synth = window.speechSynthesis;
    synth.addEventListener('voiceschanged', update);
    const runs = run;
    return () => {
      synth.removeEventListener('voiceschanged', update);
      runs.current++;
      synth.cancel();
    };
  }, []);

  const speakFrom = useCallback((start: number) => {
    const list = sentencesRef.current;
    const synth = window.speechSynthesis;
    const speak = (at: number) => {
      const current = ++run.current;
      synth.cancel();
      if (at < 0 || at >= list.length) {
        setStatus('idle');
        setIndex(-1);
        return;
      }

      const utterance = new SpeechSynthesisUtterance(list[at].textEn);
      const voice = englishVoices().find((v) => v.voiceURI === settings.current.voiceUri);
      if (voice) utterance.voice = voice;
      utterance.lang = voice?.lang ?? 'en-US';
      utterance.rate = settings.current.rate;
      utterance.onend = () => {
        if (run.current === current) speak(at + 1);
      };
      utterance.onerror = (event) => {
        if (run.current !== current || event.error === 'interrupted' || event.error === 'canceled') return;
        setStatus('idle');
      };
      setIndex(at);
      setStatus('playing');
      synth.speak(utterance);
    };
    speak(start);
  }, []);

  const pause = useCallback(() => {
    // pause()/resume() are unreliable on Android, so pausing stops the
    // sentence and resuming starts it again.
    run.current++;
    window.speechSynthesis.cancel();
    setStatus('paused');
  }, []);

  const stop = useCallback(() => {
    run.current++;
    window.speechSynthesis.cancel();
    setStatus('idle');
    setIndex(-1);
  }, []);

  const resume = useCallback(() => speakFrom(Math.max(index, 0)), [index, speakFrom]);

  const setRate = useCallback(
    (value: number) => {
      settings.current.rate = value;
      setRateState(value);
      store(RATE_KEY, String(value));
      if (status === 'playing') speakFrom(index);
    },
    [index, status, speakFrom]
  );

  const setVoice = useCallback(
    (uri: string) => {
      settings.current.voiceUri = uri;
      setVoiceUri(uri);
      store(VOICE_KEY, uri);
      if (status === 'playing') speakFrom(index);
    },
    [index, status, speakFrom]
  );

  return {
    supported,
    voices,
    voiceUri,
    rate,
    status,
    index,
    activeSentenceId: status === 'idle' ? null : (sentences[index]?.id ?? null),
    playFrom: speakFrom,
    pause,
    resume,
    stop,
    next: () => speakFrom(Math.min(index + 1, sentences.length - 1)),
    previous: () => speakFrom(Math.max(index - 1, 0)),
    setRate,
    setVoice,
  };
}

export type ReadAloud = ReturnType<typeof useReadAloud>;
