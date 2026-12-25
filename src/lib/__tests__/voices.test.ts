import { afterEach, describe, expect, it, vi } from 'vitest';
import { englishVoices, voiceLabel } from '@/lib/voices';

const voice = (voiceURI: string, name: string, lang: string) => ({ voiceURI, name, lang }) as SpeechSynthesisVoice;

function stubVoices(list: SpeechSynthesisVoice[]) {
  vi.stubGlobal('speechSynthesis', { getVoices: () => list });
}

const names = () => englishVoices().map((v) => v.name);

afterEach(() => vi.unstubAllGlobals());

describe('englishVoices', () => {
  it('Edge: only the recommended natural voices, in the recommended order', () => {
    stubVoices([
      voice('1', 'Microsoft Guy Online (Natural) - English (United States)', 'en-US'),
      voice('2', 'Microsoft AvaMultilingual Online (Natural) - English (United States)', 'en-US'),
      voice('3', 'Microsoft Aria Online (Natural) - English (United States)', 'en-US'),
      voice('4', 'Microsoft Ava Online (Natural) - English (United States)', 'en-US'),
      voice('5', 'Microsoft Natasha Online (Natural) - English (Australia)', 'en-AU'),
      voice('6', 'Microsoft Ryan Online (Natural) - English (United Kingdom)', 'en-GB'),
      voice('7', 'Microsoft David - English (United States)', 'en-US'),
    ]);
    expect(names()).toEqual([
      'Microsoft Ava Online (Natural) - English (United States)',
      'Microsoft Aria Online (Natural) - English (United States)',
      'Microsoft Guy Online (Natural) - English (United States)',
      'Microsoft David - English (United States)',
    ]);
  });

  it('Safari: Ava and Samantha, the Premium and Enhanced ones first', () => {
    stubVoices([
      voice('1', 'Samantha', 'en-US'),
      voice('2', 'Daniel', 'en-GB'),
      voice('3', 'Samantha (Enhanced)', 'en-US'),
      voice('4', 'Ava (Premium)', 'en-US'),
      voice('5', 'Karen', 'en-AU'),
    ]);
    expect(names()).toEqual(['Ava (Premium)', 'Samantha (Enhanced)', 'Samantha']);
  });

  it('Chrome: Google US English, then Google UK English Female', () => {
    stubVoices([
      voice('1', 'Google UK English Male', 'en-GB'),
      voice('2', 'Google UK English Female', 'en-GB'),
      voice('3', 'Google US English', 'en-US'),
      voice('4', 'Google Deutsch', 'de-DE'),
    ]);
    expect(names()).toEqual(['Google US English', 'Google UK English Female']);
  });

  it('with none recommended, the American then British voices; with neither, any English voice', () => {
    stubVoices([voice('1', 'Serena', 'en-GB'), voice('2', 'Rishi', 'en-IN'), voice('3', 'Zoe', 'en-US')]);
    expect(names()).toEqual(['Zoe', 'Serena']);
    stubVoices([voice('1', 'Karen', 'en-AU'), voice('2', 'Amélie', 'fr-FR')]);
    expect(names()).toEqual(['Karen']);
  });
});

describe('voiceLabel', () => {
  it('drops the vendor and the long English suffix and names the accent in Vietnamese', () => {
    expect(voiceLabel(voice('a', 'Microsoft Ava Online (Natural) - English (United States)', 'en-US'))).toBe('Ava (Natural) · Anh–Mỹ');
    expect(voiceLabel(voice('b', 'Microsoft Zira - English (United States)', 'en-US'))).toBe('Zira · Anh–Mỹ');
    expect(voiceLabel(voice('c', 'Google UK English Female', 'en-GB'))).toBe('Google UK English Female · Anh–Anh');
    expect(voiceLabel(voice('d', 'Karen', 'en-AU'))).toBe('Karen · en-AU');
  });
});
