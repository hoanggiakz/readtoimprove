import { englishVoices } from '@/lib/voices';

/** Same key as the reader's voice choice (src/components/reader/use-read-aloud.ts). */
const VOICE_KEY = 'rti:tts-voice';

function chosenVoiceUri(): string | null {
  try {
    return localStorage.getItem(VOICE_KEY);
  } catch {
    return null;
  }
}

function speak(word: string) {
  if (!('speechSynthesis' in window)) return;
  const utterance = new SpeechSynthesisUtterance(word);
  // The voice chosen in the reader, else the first American (then British) one.
  const voices = englishVoices();
  const voice = voices.find((v) => v.voiceURI === chosenVoiceUri()) ?? voices[0];
  if (voice) utterance.voice = voice;
  utterance.lang = voice?.lang ?? 'en-US';
  window.speechSynthesis.speak(utterance);
}

/** Plays the recorded audio of a word, or the browser's English voice when there is none. Browser only. */
export function pronounceWord(word: string, audioUrl?: string | null) {
  if (!audioUrl) {
    speak(word);
    return;
  }
  new Audio(audioUrl).play().catch(() => speak(word));
}
