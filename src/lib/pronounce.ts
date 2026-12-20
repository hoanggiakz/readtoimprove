function speak(word: string) {
  if (!('speechSynthesis' in window)) return;
  const utterance = new SpeechSynthesisUtterance(word);
  utterance.lang = 'en-US';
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
