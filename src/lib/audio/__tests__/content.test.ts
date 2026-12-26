// @vitest-environment node
import { describe, it, expect } from "vitest";
import { AUDIO_VERSION, AUDIO_VOICE, audioContentHash, audioObjectKey, checkTimings } from "@/lib/audio/content";

const sentences = [
  { id: "s1", textEn: "Credit grew 15.5%." },
  { id: "s2", textEn: "Banks lent more." },
];

describe("audioContentHash", () => {
  it("is a 64-character hex SHA-256 that does not depend on anything but its input", () => {
    const hash = audioContentHash(sentences);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(audioContentHash(sentences.map((s) => ({ ...s })))).toBe(hash);
  });

  it("ignores the Vietnamese translation: editing it keeps the audio", () => {
    const withVi = sentences.map((s, i) => ({ ...s, textVi: `bản dịch ${i}` }));
    const editedVi = sentences.map((s) => ({ ...s, textVi: "bản dịch khác hẳn" }));
    expect(audioContentHash(withVi)).toBe(audioContentHash(sentences));
    expect(audioContentHash(editedVi)).toBe(audioContentHash(sentences));
  });

  it("changes with the English text, the order, a sentence id, the voice and the script version", () => {
    const hash = audioContentHash(sentences);
    expect(audioContentHash([{ ...sentences[0], textEn: "Credit grew 16%." }, sentences[1]])).not.toBe(hash);
    expect(audioContentHash([sentences[1], sentences[0]])).not.toBe(hash);
    expect(audioContentHash([{ ...sentences[0], id: "s9" }, sentences[1]])).not.toBe(hash);
    expect(audioContentHash(sentences.slice(0, 1))).not.toBe(hash);
    expect(audioContentHash(sentences, "bf_emma")).not.toBe(hash);
    expect(audioContentHash(sentences, AUDIO_VOICE, AUDIO_VERSION + 1)).not.toBe(hash);
  });

  it("matches what audioHashSql computes in Postgres, non-ASCII text included", () => {
    // Worked out on Neon with the same expression as audioHashSql over these two rows.
    const rows = [
      { id: "a", textEn: "Hi." },
      { id: "b", textEn: "Tô Lâm said “yes” — 15,5%." },
    ];
    expect(audioContentHash(rows, "af_heart", 1)).toBe("ed484d8cf221aedc810624e34553b1be9df2b7c2b640230d1e3aad474f686a3c");
  });
});

describe("audioObjectKey", () => {
  it("puts each content hash in its own file", () => {
    expect(audioObjectKey("art1", "f".repeat(64))).toBe(`audio/art1/${"f".repeat(64)}.mp3`);
  });
});

describe("checkTimings", () => {
  const ids = ["s1", "s2"];
  const good = [
    { id: "s1", start: 0, end: 4.2 },
    { id: "s2", start: 4.6, end: 9.1234 },
  ];

  it("accepts one timing per sentence in order and rounds to milliseconds", () => {
    const result = checkTimings(good, 9.2, ids);
    expect(result).toEqual({
      ok: true,
      duration: 9.2,
      timings: [
        { id: "s1", start: 0, end: 4.2 },
        { id: "s2", start: 4.6, end: 9.123 },
      ],
    });
  });

  it.each([
    ["a missing sentence", [good[0]], 9.2],
    ["sentences out of order", [good[1], good[0]], 9.2],
    ["a wrong id", [good[0], { ...good[1], id: "s3" }], 9.2],
    ["start not before end", [good[0], { ...good[1], end: 4.6 }], 9.2],
    ["an overlap", [good[0], { ...good[1], start: 3 }], 9.2],
    ["a sentence past the end of the file", good, 5],
    ["a negative start", [{ ...good[0], start: -1 }, good[1]], 9.2],
    ["no duration", good, 0],
    ["not a list", { s1: good[0] }, 9.2],
  ])("refuses %s", (_label, timings, duration) => {
    expect(checkTimings(timings, duration, ids).ok).toBe(false);
  });

  it("allows a little silence after the last sentence, and MP3 padding", () => {
    expect(checkTimings(good, 8.5, ids).ok).toBe(true);
  });
});
