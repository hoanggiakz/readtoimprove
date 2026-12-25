import { describe, expect, it } from "vitest";
import { audioType, flaggedWordKeys, normalizeAssessment, vietnamDay, type PronunciationAnswer } from "@/lib/pronunciation";
import { encodeWav } from "@/lib/wav";

describe("audioType", () => {
  it("drops codec parameters and names WAV one way", () => {
    expect(audioType("audio/webm;codecs=opus")).toBe("audio/webm");
    expect(audioType("audio/x-wav")).toBe("audio/wav");
    expect(audioType("AUDIO/WAV")).toBe("audio/wav");
  });

  it("refuses anything that is not audio", () => {
    expect(audioType("text/html")).toBeNull();
    expect(audioType("")).toBeNull();
    expect(audioType("video/webm")).toBeNull();
  });
});

describe("vietnamDay", () => {
  it("turns over at midnight in Vietnam, not UTC", () => {
    expect(vietnamDay(new Date("2026-12-25T16:59:59Z"))).toBe("2026-12-25");
    expect(vietnamDay(new Date("2026-12-25T17:00:00Z"))).toBe("2026-12-26");
  });
});

describe("normalizeAssessment", () => {
  const answer = (over: Partial<PronunciationAnswer> = {}): PronunciationAnswer => ({
    transcript: " the bank raise rates ",
    score: 81.6,
    summaryVi: " Khá tốt. ",
    words: [
      { word: "raised", heard: "raise", issueVi: "thiếu âm /d/", tipVi: "/reɪzd/" },
      { word: "Raised,", heard: "", issueVi: "lặp", tipVi: "" },
      { word: "banana", heard: "", issueVi: "không có trong câu", tipVi: "" },
    ],
    tipsVi: ["Nối âm", " ", "Âm cuối", "Ngữ điệu", "Thừa"],
    ...over,
  });

  it("keeps a whole score in 0..100", () => {
    const sentence = "The bank raised rates.";
    expect(normalizeAssessment(answer(), sentence).score).toBe(82);
    expect(normalizeAssessment(answer({ score: 140 }), sentence).score).toBe(100);
    expect(normalizeAssessment(answer({ score: -3 }), sentence).score).toBe(0);
    expect(normalizeAssessment(answer({ score: Number.NaN }), sentence).score).toBe(0);
  });

  it("keeps only flagged words of the sentence, once each, and at most three tips", () => {
    const result = normalizeAssessment(answer(), "The bank raised rates.");
    expect(result.words.map((w) => w.word)).toEqual(["raised"]);
    expect(result.tipsVi).toEqual(["Nối âm", "Âm cuối", "Ngữ điệu"]);
    expect(result.transcript).toBe("the bank raise rates");
    expect([...flaggedWordKeys(result)]).toEqual(["raised"]);
  });
});

describe("encodeWav", () => {
  it("writes a mono 16-bit PCM header and clips samples", () => {
    const wav = new DataView(encodeWav(new Float32Array([0, 1, -1, 2]), 16000));
    const text = (at: number, n: number) => String.fromCharCode(...Array.from({ length: n }, (_, i) => wav.getUint8(at + i)));
    expect(text(0, 4)).toBe("RIFF");
    expect(text(8, 4)).toBe("WAVE");
    expect(wav.getUint16(22, true)).toBe(1);
    expect(wav.getUint32(24, true)).toBe(16000);
    expect(wav.getUint32(40, true)).toBe(8);
    expect(wav.byteLength).toBe(52);
    expect(wav.getInt16(46, true)).toBe(0x7fff);
    expect(wav.getInt16(48, true)).toBe(-0x8000);
    expect(wav.getInt16(50, true)).toBe(0x7fff);
  });
});
