/** Browser voices the site reads English with. Browser only. */

const ACCENTS = [
  { test: /^en[-_]US/i, label: 'Anh–Mỹ' },
  { test: /^en[-_]GB/i, label: 'Anh–Anh' },
] as const;

/**
 * The voices worth listening to, best first; each browser has only its own.
 * Edge: the natural online voices. Safari (Mac, iPhone): Ava and Samantha,
 * the Premium/Enhanced downloads first. Chrome: Google's US and UK voices.
 * Older Windows: David and Zira.
 */
const PREFERRED: RegExp[] = [
  /^Microsoft Ava Online\b/i,
  /^Microsoft Andrew Online\b/i,
  /^Microsoft Emma Online\b/i,
  /^Microsoft Brian Online\b/i,
  /^Microsoft Aria Online\b/i,
  /^Microsoft Jenny Online\b/i,
  /^Microsoft Guy Online\b/i,
  /^Ava\b.*\bPremium\b/i,
  /^Samantha\b.*\bEnhanced\b/i,
  /^Ava\b/i,
  /^Samantha\b/i,
  /^Google US English$/i,
  /^Google UK English Female$/i,
  /^Microsoft David\b/i,
  /^Microsoft Zira\b/i,
];

function accentRank(voice: SpeechSynthesisVoice): number {
  const rank = ACCENTS.findIndex((a) => a.test.test(voice.lang));
  return rank === -1 ? ACCENTS.length : rank;
}

function preferredRank(voice: SpeechSynthesisVoice): number {
  const rank = PREFERRED.findIndex((p) => p.test(voice.name));
  return rank === -1 ? PREFERRED.length : rank;
}

/**
 * The recommended American and British voices the browser has, best first.
 * A browser with none of them gets its other American and British voices,
 * and one with neither (rare) its other English voices, so reading aloud
 * still works.
 */
export function englishVoices(): SpeechSynthesisVoice[] {
  const english = window.speechSynthesis.getVoices().filter((v) => /^en([-_]|$)/i.test(v.lang));
  const usUk = english.filter((v) => accentRank(v) < ACCENTS.length);
  const preferred = usUk.filter((v) => preferredRank(v) < PREFERRED.length);
  if (preferred.length > 0) {
    return preferred.sort((a, b) => preferredRank(a) - preferredRank(b) || a.name.localeCompare(b.name));
  }
  return (usUk.length > 0 ? usUk : english).sort((a, b) => accentRank(a) - accentRank(b) || a.name.localeCompare(b.name));
}

/** "Microsoft Ava Online (Natural) - English (United States)" → "Ava (Natural) · Anh–Mỹ". */
export function voiceLabel(voice: Pick<SpeechSynthesisVoice, 'name' | 'lang'>): string {
  const name =
    voice.name
      .replace(/\s+-\s+English\b.*$/i, '')
      .replace(/^Microsoft\s+/i, '')
      .replace(/\s+Online\b/i, '')
      .trim() || voice.name;
  const accent = ACCENTS.find((a) => a.test.test(voice.lang))?.label ?? voice.lang;
  return `${name} · ${accent}`;
}
