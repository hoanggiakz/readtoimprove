import { describe, it, expect } from "vitest";
import { groupIntoParagraphs, keepBreaksInPlace, removeSentence } from "@/lib/paragraphs";

/** "A* B C*" : a star marks a sentence that opens a paragraph. */
const parse = (text: string) =>
  text.split(" ").map((token) => ({ id: token.replace("*", ""), startsParagraph: token.endsWith("*") }));
const show = (sentences: { id: string; startsParagraph: boolean }[]) =>
  sentences.map((s) => s.id + (s.startsParagraph ? "*" : "")).join(" ");

describe("groupIntoParagraphs", () => {
  it("TC-PARA-01: starts a paragraph at every break", () => {
    const groups = groupIntoParagraphs(parse("A* B C* D E"));
    expect(groups.map((group) => group.map((s) => s.id).join(""))).toEqual(["AB", "CDE"]);
  });

  it("TC-PARA-02: keeps leading sentences even when the first one has no break", () => {
    expect(groupIntoParagraphs(parse("A B C*"))).toHaveLength(2);
    expect(groupIntoParagraphs([])).toEqual([]);
  });
});

describe("editing sentences", () => {
  it("TC-PARA-03: moving a sentence leaves the paragraph sizes alone", () => {
    const before = parse("A* B C* D");
    const after = [before[0], before[2], before[1], before[3]];
    expect(show(keepBreaksInPlace(before, after))).toBe("A* C B* D");
  });

  it("TC-PARA-04: deleting the first sentence of a paragraph does not merge it into the one above", () => {
    expect(show(removeSentence(parse("A* B C* D"), "C"))).toBe("A* B D*");
    expect(show(removeSentence(parse("A* B C* D"), "B"))).toBe("A* C* D");
    expect(show(removeSentence(parse("A* B C*"), "C"))).toBe("A* B");
  });
});
