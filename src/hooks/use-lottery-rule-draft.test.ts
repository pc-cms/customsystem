import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useLotteryRuleDraft } from "./use-lottery-rule-draft";

describe("lottery rule drafts across saved-settings refreshes", () => {
  it("adopts a new saved value only while the form is unedited", () => {
    const { result, rerender } = renderHook(
      ({ saved, version }) => useLotteryRuleDraft(saved, version),
      { initialProps: { saved: "500 000", version: "1" } },
    );
    rerender({ saved: "600 000", version: "2" });
    expect(result.current.draft).toBe("600 000");

    act(() => result.current.setDraft("750 000"));
    rerender({ saved: "700 000", version: "3" });
    expect(result.current.draft).toBe("750 000");
    act(() => result.current.resetDraft());
    expect(result.current.draft).toBe("700 000");
  });

  it("keeps invalid local input during a background refresh", () => {
    const { result, rerender } = renderHook(
      ({ saved, version }) => useLotteryRuleDraft(saved, version),
      { initialProps: { saved: "500 000", version: "1" } },
    );
    act(() => result.current.setDraft(""));
    rerender({ saved: "600 000", version: "2" });
    expect(result.current.draft).toBe("");
  });

  it("acknowledges an own-save response as the new baseline without replacing newer edits", () => {
    const { result, rerender } = renderHook(
      ({ saved, version }) => useLotteryRuleDraft(saved, version),
      { initialProps: { saved: "500 000", version: "1" } },
    );
    act(() => result.current.setDraft("700 000"));
    rerender({ saved: "700 000", version: "2" });
    expect(result.current.draft).toBe("700 000");
    // This later remote save is adopted because the acknowledged form is clean.
    rerender({ saved: "800 000", version: "3" });
    expect(result.current.draft).toBe("800 000");

    act(() => result.current.setDraft("900 000"));
    rerender({ saved: "850 000", version: "4" });
    expect(result.current.draft).toBe("900 000");
  });

  it("compares a structured draft with the previous baseline, preserving all edited fields", () => {
    const equal = (a: { loss: number; win: number }, b: { loss: number; win: number }) =>
      a.loss === b.loss && a.win === b.win;
    const { result, rerender } = renderHook(
      ({ saved, version }) => useLotteryRuleDraft(saved, version, equal),
      { initialProps: { saved: { loss: 500_000, win: 500_000 }, version: "1" } },
    );
    act(() => result.current.setDraft({ loss: 250_000, win: 500_000 }));
    rerender({ saved: { loss: 600_000, win: 800_000 }, version: "2" });
    expect(result.current.draft).toEqual({ loss: 250_000, win: 500_000 });
  });
});
