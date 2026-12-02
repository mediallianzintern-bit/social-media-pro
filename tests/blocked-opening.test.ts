// A blocked kind of opening (2 Dec 2026): a reel on OpenAI's festive campaign
// was discarded twice because both drafts opened with a question, which the
// loop has blocked on this account at 1 hit in 4. The script's own
// alternative hook now takes over, and the reason reads in plain words, once.
import { describe, expect, it } from "vitest";

import type { BlockedPattern } from "@/lib/analytics-types";
import type { ContentIdea } from "@/lib/ai-types";
import { blockedOpening, blockedOpeningReason, blockReason } from "@/lib/loop";
import { promoteHook } from "@/server/ai/analyst";

const QUESTION: BlockedPattern = {
  kind: "hookType",
  value: "question",
  measured: 4,
  hits: 1,
  lastMeasuredAt: "2026-11-20T00:00:00.000Z",
  expiresAt: "2027-01-20T00:00:00.000Z",
};

const shot = (voiceover: string) => ({
  mark: "",
  shotType: "",
  visual: "",
  voiceover,
  onScreenText: "",
  transition: "",
});

const idea = (patch: Partial<ContentIdea>) =>
  ({ title: "t", hook: "", altHooks: [], shots: [], hashtags: [], ...patch }) as ContentIdea;

describe("a blocked opening", () => {
  it("is found by the same reading of the hook the loop measures", () => {
    expect(blockedOpening("Can ChatGPT sell in Hindi this Diwali?", [QUESTION])).toBe(QUESTION);
    expect(
      blockedOpening("OpenAI just gave ChatGPT Hindi voices for Diwali.", [QUESTION]),
    ).toBeNull();
    expect(blockedOpening("", [QUESTION])).toBeNull();
  });

  it("is explained in plain words, with what to write instead", () => {
    const reason = blockedOpeningReason(QUESTION);
    expect(reason).toBe(
      "the hook opens with a question, and only 1 of 4 measured scripts that opened this way beat the account's median, so that opening is blocked; open with a statement, with no question mark in the first sentence",
    );
    expect(
      blockReason({ contentLane: "Marketing stunts", winningTrait: "", hookType: "question" }, [
        QUESTION,
      ]),
    ).toBe(reason);
  });
});

describe("rescuing a script whose hook is blocked", () => {
  it("opens the script with the first alternative that is not blocked", () => {
    const rescued = promoteHook(
      idea({
        hook: "Can ChatGPT sell in Hindi this Diwali?",
        altHooks: [
          "Would you trust an AI voice in Hindi?",
          "OpenAI just gave ChatGPT Hindi voices for Diwali.",
        ],
        hookStyles: { "Can ChatGPT sell in Hindi this Diwali?": "question" },
        shots: [
          shot("Can ChatGPT sell in Hindi this Diwali? OpenAI thinks so."),
          shot("I'm Pritesh Patel."),
        ],
      }),
      "OpenAI just gave ChatGPT Hindi voices for Diwali.",
      [QUESTION],
    );
    expect(rescued.hook).toBe("OpenAI just gave ChatGPT Hindi voices for Diwali.");
    expect(rescued.shots[0]!.voiceover).toBe(
      "OpenAI just gave ChatGPT Hindi voices for Diwali. OpenAI thinks so.",
    );
    expect(rescued.shots[1]!.voiceover).toBe("I'm Pritesh Patel.");
    // The other question is not offered back, and nothing is left chosen.
    expect(rescued.altHooks).toBeUndefined();
    expect(rescued.chosenHook).toBeUndefined();
    expect(rescued.hookStyles).toBeUndefined();
  });

  it("keeps the alternatives that open another way", () => {
    const rescued = promoteHook(
      idea({
        hook: "Is this Diwali's smartest ad?",
        altHooks: [
          "OpenAI turned ChatGPT into a Diwali host.",
          "Brands now talk to India in Hindi.",
        ],
        shots: [shot("Is this Diwali's smartest ad?")],
      }),
      "OpenAI turned ChatGPT into a Diwali host.",
      [QUESTION],
    );
    expect(rescued.altHooks).toEqual(["Brands now talk to India in Hindi."]);
    expect(rescued.shots[0]!.voiceover).toBe("OpenAI turned ChatGPT into a Diwali host.");
  });
});
