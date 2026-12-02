// The second pass: Pritesh's own "review and rewrite" prompt, run on each
// Instagram reel draft before it is checked and saved.
//
// Why it exists. The strategist call carries about seventy thousand tokens of
// account data, and on gpt-4o-mini (production, for its per-minute limit) the
// voice instructions get lost in it: drafts came back at 45-85 spoken words
// against a 90-115 target, as slides instead of a demo, with "revolutionize"
// in them. Measured on stored ideas and on a live test, Oct 2026.
//
// So the draft is handed to a second, SMALL request: his master prompt, his
// review prompt, the source the idea is built on, and the draft. A few thousand
// tokens, which fits a stronger model's per-minute limit (gpt-4o by default,
// OPENAI_REVIEW_MODEL to change it) for about a cent per script.
//
// Never allowed to lose work: if the review fails, or returns something that
// does not validate, the draft goes on exactly as it was. The review's change
// notes and the claims it says need checking are added to the editor notes, so
// the team sees them.
import { z } from "zod";

import type { GenerationCost } from "@/lib/ai-cost";
import { costOf } from "@/lib/ai-cost";
import type { PlatformId } from "@/lib/analytics-types";
import type { SourceItem } from "@/lib/sources";

import { completeJson } from "./client";
import { factSheetText, factUsed, type FactCategory, type StoryResearch } from "@/lib/research";
import { voiceFlags } from "@/lib/voice-check";
import { toneReferencesBlock, type ToneReference } from "@/lib/tone-references";
import type { ContentIdea } from "@/lib/ai-types";
import { brandRule, ctaRule, reelLaneNote } from "@/lib/script-families";
import {
  attributionIssue,
  extraNumbers,
  leftInDespitePlan,
  newsSummaryHook,
  SET_APART,
  TURN_LINE,
} from "@/lib/reel-rules";

import { isAiToolWorkflowLane, toolWorkflowIssues, toolWorkflowPrompt } from "./tool-workflow";
import { workflowCtaIssue } from "@/lib/tool-workflow";
import { HYPOTHETICAL_OPENER, hookIssue } from "@/lib/hook-check";
import { NO_RULES, type LearnedRules } from "@/lib/reel-learning-types";
import type { BlockedPattern } from "@/lib/analytics-types";
import { blockedOpening, blockedOpeningReason } from "@/lib/loop";
import { HOOK_TYPE_LABEL, hookTypeOf } from "@/lib/reel-parts";
import {
  DASHBOARD_HANDOVER,
  INSTAGRAM_MASTER_PROMPT,
  INSTAGRAM_REVIEW_PROMPT,
  REEL_EXAMPLES,
} from "./voice";
import { FIXED_INTRO, isFixedIntro, scriptWords } from "@/lib/reel-intro";
import {
  REEL_AIM_WORDS,
  REEL_MAX_SECONDS,
  REEL_MIN_SECONDS,
  REEL_WORDS,
  REEL_WORDS_LIMIT,
} from "@/lib/reel-length";

const REVIEW_MODEL_DEFAULT = "gpt-4o";

export function reviewModel(): string {
  return process.env["OPENAI_REVIEW_MODEL"]?.trim() || REVIEW_MODEL_DEFAULT;
}

/** Off with OPENAI_REVIEW=off, which leaves generation exactly as before. */
export function reviewEnabled(): boolean {
  return !/^(off|false|0|no)$/i.test(process.env["OPENAI_REVIEW"]?.trim() ?? "");
}

const shotJson = {
  type: "object",
  additionalProperties: false,
  required: ["mark", "shotType", "visual", "voiceover", "onScreenText", "transition"],
  properties: {
    mark: { type: "string", description: 'Time range like "0:00–0:04".' },
    shotType: {
      type: "string",
      description: 'e.g. "Talking head — medium", "Screen recording", "B-roll", "Text card".',
    },
    visual: { type: "string", description: "What is on screen. Concrete enough to shoot." },
    voiceover: {
      type: "string",
      description: "The spoken words for this shot: one short paragraph of the script.",
    },
    onScreenText: {
      type: "string",
      description: "Burned-in text. At most three shots in the whole reel have any.",
    },
    transition: { type: "string" },
  },
} as const;

const reviewSchema = {
  type: "object",
  additionalProperties: false,
  // Order matters: the model writes fields in this order. The PLAN comes
  // first, as the team's per-story prompts were written (the one lesson, the
  // facts that serve it, what to leave out): asked to plan "silently", the
  // model followed the article's own framing instead (live test, 11 Nov 2026:
  // Levi's yeti came back named "Gus", on the sheet's own leave-out list).
  // Then the whole script, as prose, and only then cut into shots. Writing it
  // shot by shot produced ~10 words a shot and ~60 in total, however often
  // the target was repeated; as one piece, it is written the way he asks.
  required: [
    "plan",
    "script",
    "spokenWordCount",
    "hook",
    "altHooks",
    "shots",
    "durationSeconds",
    "caption",
    "hashtags",
    "changeNotes",
    "needsVerification",
  ],
  properties: {
    plan: {
      type: "object",
      additionalProperties: false,
      required: ["surprisingPart", "oneLesson", "keyFacts", "leaveOut"],
      description:
        "STEP 1 of the brief, written out before the script, the way the team writes a brief for one reel.",
      properties: {
        surprisingPart: {
          type: "string",
          description:
            "The one surprising or interesting part of this story, in one sentence, from the source.",
        },
        oneLesson: {
          type: "string",
          description:
            "The ONE lesson a business owner can use, in one sentence, specific to this story. The script's closing insight says this, and its hook leads to it.",
        },
        keyFacts: {
          type: "array",
          items: { type: "string" },
          description:
            'Only the facts from the source that serve that lesson, each one the script will say, in order. At most one number besides a year. Company claims marked as claims ("The company says…").',
        },
        leaveOut: {
          type: "array",
          items: { type: "string" },
          description:
            'What is true in the source but off the lesson, so the script never says it. Name each specific thing in brackets: "the character\'s name (Gus)", "benchmark score (71.8)", "staff names (Nick Scarcella, Jens Jebens)", "prices (INR 6,000, INR 20,000)". Usually: specs, benchmarks, market figures, extra campaigns, staff names, channel rollouts, press-release phrases.',
        },
      },
    },
    script: {
      type: "string",
      description:
        "The one ready-to-record script, complete, as short paragraphs separated by blank lines, " +
        "one short sentence per line, following the brief's flow without labels: the hook, the " +
        `fixed intro ("${FIXED_INTRO}") right after it, the context, the story in order, an ` +
        'optional pause, the turn ("And there\'s a lesson here for businesses."), one balanced ' +
        `closing insight, then the lane's closing line. ${REEL_WORDS.min}-${REEL_WORDS.max} spoken words ` +
        `from the hook to the insight, never more than ${REEL_WORDS.max}; the fixed intro and the closing line are not counted.`,
    },
    spokenWordCount: {
      type: "integer",
      description:
        "The words in `script` from the hook to the closing insight, counted one by one, without the fixed intro and the closing line.",
    },
    hook: {
      type: "string",
      description:
        'The script\'s first line, word for word: one of the brief\'s hook types (a curiosity question about what the brand did, a familiar brand fact, a plain question about the problem the tech solves, or a bold concrete line). Never "Did you hear", "Why does [brand]", "What\'s unique about" or a hypothetical business.',
    },
    altHooks: {
      type: "array",
      items: { type: "string" },
      description:
        "Exactly two alternative hooks, each one of the brief's hook types, each leading into the same script (the fixed intro, then the same context line).",
    },
    shots: {
      type: "array",
      items: shotJson,
      description:
        "The script above cut into shots for the editor, in order. Each shot's voiceover is " +
        "one paragraph of `script`, WORD FOR WORD: every spoken word of the script appears in " +
        "exactly one shot, and no shot adds spoken words the script does not have. Shot 1 is the " +
        "whole hook; shot 2 is exactly the fixed intro.",
    },
    durationSeconds: { type: "integer", minimum: REEL_MIN_SECONDS, maximum: REEL_MAX_SECONDS },
    caption: { type: "string" },
    hashtags: { type: "array", items: { type: "string" }, description: "Exactly 5." },
    changeNotes: {
      type: "array",
      items: { type: "string" },
      description: "A maximum of three brief notes on the most important changes.",
    },
    needsVerification: {
      type: "array",
      items: { type: "string" },
      description: "Every factual claim in the script that needs verification. Empty if none.",
    },
  },
} as const;

const reviewResult = z.object({
  plan: z.object({
    surprisingPart: z.string(),
    oneLesson: z.string(),
    keyFacts: z.array(z.string()),
    leaveOut: z.array(z.string()),
  }),
  script: z.string().min(1),
  hook: z.string().min(1),
  altHooks: z.array(z.string()),
  shots: z
    .array(
      z.object({
        mark: z.string(),
        shotType: z.string(),
        visual: z.string(),
        voiceover: z.string(),
        onScreenText: z.string(),
        transition: z.string(),
      }),
    )
    .min(3),
  durationSeconds: z.number().int(),
  spokenWordCount: z.number().int(),
  caption: z.string(),
  hashtags: z.array(z.string()),
  changeNotes: z.array(z.string()),
  needsVerification: z.array(z.string()),
});

type RawIdea = Record<string, unknown> & {
  format?: unknown;
  contentLane?: unknown;
  source?: { sourceId?: unknown } | null;
  production?: Record<string, unknown> | null;
};

/** The parts of a draft the review reads. Everything else passes through untouched. */
function draftFor(idea: RawIdea) {
  return {
    title: idea["title"],
    contentLane: idea.contentLane,
    hook: idea["hook"],
    altHooks: idea["altHooks"],
    shots: idea["shots"],
    durationSeconds: idea.production?.["durationSeconds"],
    caption: idea["caption"],
    hashtags: idea["hashtags"],
  };
}

function sourceBlock(idea: RawIdea, sources: SourceItem[]): string {
  const id = typeof idea.source?.sourceId === "string" ? idea.source.sourceId : null;
  const source = id ? sources.find((item) => item.id === id) : undefined;
  if (!source) {
    return "SOURCE MATERIAL: none beyond the draft itself. Any figure, date, capability or result in the draft that is not common knowledge goes in needsVerification.";
  }
  if (source.research) {
    return `SOURCE MATERIAL — the only facts available. The story was researched across several outlets; each fact names the outlets that state it:
Headline: ${source.title}
${factSheetText(source.research)}

Keep every specific fact the draft uses, and where the draft is thin, add the fact sheet's specifics (who, where, the figures, how it was done, the result) in Pritesh's words. A fact marked CONFLICTING is said only as its outlet reported it. Anything not in the fact sheet goes in needsVerification, never into the script as fact.`;
  }
  if (source.article?.text) {
    return `SOURCE MATERIAL — the only facts available. The article was read from ${source.article.publisher ?? "another outlet"}${source.publisher && source.article.publisher !== source.publisher ? ` (the story's own outlet, ${source.publisher}, could not be read)` : ""}:
Headline: ${source.title}
Article text:
${source.article.text}

The script may state what this article says, and nothing beyond it. Say it in Pritesh's words: never copy the article's sentences, and quote only a short phrase the brand itself used, such as a slogan or campaign name. A figure, quote or result the article does not contain goes in needsVerification, never into the script as fact.`;
  }
  return `SOURCE MATERIAL — the only facts available. Only the headline was fetched, not the article:
Headline: ${source.title}
Publisher: ${source.publisher ?? "unknown"}${source.publishedAt ? `, ${source.publishedAt.slice(0, 10)}` : ""}
Link: ${source.url}
Anything the draft states beyond this headline, such as how the tool works, which buttons to press, what it costs or what results it gets, is either removed, written as a bracketed "[verify: ...]" note for the team, or listed in needsVerification. Never present it as confirmed.`;
}

function reviewSystem(lane: string | null): string {
  const workflow =
    lane && isAiToolWorkflowLane(lane) ? toolWorkflowPrompt("instagram", [lane]) : "";
  return [INSTAGRAM_MASTER_PROMPT, DASHBOARD_HANDOVER, REEL_EXAMPLES, workflow]
    .filter(Boolean)
    .join("\n\n");
}

/**
 * A relaxed speaking pace. His brief puts 90-110 words at roughly 45-55
 * seconds, which is about two words a second.
 */
const WORDS_PER_SECOND = 2;

/** Two rounds at most: the first rewrite, and one more if it misses a hard rule. */
const REVIEW_ROUNDS = 2;
/**
 * One more round, only when the best rewrite so far is still short of the
 * reel length: two rounds left scripts at 101 words, short of 110 (29 Oct
 * 2026), and length is the rule the model most often misses.
 */
const MAX_REVIEW_ROUNDS = 3;
const isLengthProblem = (problem: string) => /spoken words.*it needs|the maximum is/.test(problem);

/**
 * A closing line that is still the example, not the point. Checked loosely on
 * purpose: his own posted reels close on takeaways in many shapes ("Making it
 * profitable is.", "Is the website updated?"), and a stricter word test
 * rejected four of them. What it catches is the one clear miss, a reel that
 * goes from "Imagine…" straight to the sign-off.
 */
const STILL_THE_EXAMPLE = /\b(imagine|let'?s say|for example|for instance|suppose|picture this)\b/i;
/**
 * A takeaway that names a general benefit instead of something to do or a
 * lesson ("engage with customers in a more empathetic way, enhancing their
 * experience", 29 Oct 2026). His posted reels end on advice ("So add one
 * question to every client check-in") or a lesson ("Making it profitable is").
 */
const GENERAL_BENEFIT =
  /\b(enhanc\w*|in a more \w+ way|better (customer |user )?experiences?|more (engaging|genuine|meaningful|personal)|seamless\w*|elevat\w*)\b/i;
/** A hypothetical example opening, counted across the voiceover. */
const HYPOTHETICAL_LINE = /\b(imagine|let['’]?s say|suppose|picture this)\b/gi;
/** A last line that is the reel's sign-off rather than its point. */
const SIGN_OFF = /follow for daily|see you tomorrow|\bcomment \W*[A-Z]{2,}/i;

const LENGTH_GUIDANCE = `LENGTH: ${REEL_WORDS.min}–${REEL_WORDS.max} spoken words from the hook to the closing insight, as the team's brief says;
the fixed intro and the lane's closing line are said on top and not counted. Aim for about ${REEL_AIM_WORDS}: your own
counts have run 10 to 20 words high, so count word by word. Reach the length through the story told in
order (what they wanted, what they did, the surprising detail), never through specs, extra numbers,
filler questions or a hypothetical business. A headline-only source gives a shorter honest script,
with what is unknown written as "[verify: …]" notes for the team.`;

const WORKFLOW_GUIDANCE = `AI TOOL WORKFLOW: in this lane the EXAMPLE IS THE WORKFLOW, SHOWN. Set up the example in one
line ("Let's say you run a small bakery."), then show 2–4 steps the viewer does, each its OWN short
paragraph that STARTS with the action verb: "Open…", "Type…", "Upload…", "Then click…". Each step
paragraph is its own shotType "Screen recording" shot. Describing what the tool does ("you can
input details and it does the rest") is NOT a step. Where the source does not say exactly where a
control is or what it is called, keep the step and mark the unknown part for the recording team,
e.g. "Open the tool [VERIFY: where it sits in the app]." Never invent menus as if
confirmed. The steps count toward the ${REEL_WORDS.min}–${REEL_WORDS.max} words; keep each one short.
The LAST line is this lane's CTA, its own shot: "Comment KEYWORD and I'll send you the full
step-by-step guide.", with ONE keyword in capitals from this reel's tool or task. The team sends the
guide to every commenter, so this promise is confirmed. A stock sign-off is wrong here.`;

function reviewUser(
  idea: RawIdea,
  sources: SourceItem[],
  feedback: { previous: ReviewResult; problems: string[] } | null,
  lessons = "",
): string {
  const lane = typeof idea.contentLane === "string" ? idea.contentLane : null;
  return [
    INSTAGRAM_REVIEW_PROMPT,
    sourceBlock(idea, sources),
    lessons,
    LENGTH_GUIDANCE,
    lane && isAiToolWorkflowLane(lane) ? WORKFLOW_GUIDANCE : "",
    // The team's call to action for this lane — the "when a call to action is
    // requested" case in his ENDING section.
    // The flow the team's sheet gives this lane (lib/script-families.ts), so
    // the rewrite follows it, not only the writer.
    lane ? `THIS LANE, from the team's reel brief: ${reelLaneNote(lane)}` : "",
    ctaRule(lane),
    // Frontier AI developments: a brand, real or clearly hypothetical, and the
    // marketing angle — kept through the rewrite, not only asked of the writer.
    brandRule(lane),
    `Draft:\n${JSON.stringify(draftFor(idea), null, 2)}`,
    feedback
      ? `YOUR PREVIOUS REWRITE broke these hard rules, counted by code, not estimated:\n${feedback.problems
          .map((problem) => `- ${problem}`)
          .join(
            "\n",
          )}\nFix every one, keep what was good, and return the full corrected script.\n` +
        `Previous rewrite:\n${JSON.stringify(
          {
            plan: feedback.previous.plan,
            script: feedback.previous.script,
            shots: feedback.previous.shots,
          },
          null,
          2,
        )}`
      : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}

type ReviewResult = z.infer<typeof reviewResult>;

/**
 * Words actually SPOKEN. Bracketed notes such as "[VERIFY: where to click]"
 * are instructions for the team, never said aloud, so they are not counted:
 * counting them let an 86-word script pass as 99.
 */
const words = (text: string) =>
  text
    .replace(/\[[^\]]*\]/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;

const spokenWords = (review: ReviewResult) =>
  words(review.shots.map((shot) => shot.voiceover).join(" "));

/** The script's own words, as the brief counts them: no fixed intro, no closing line. */
const bodyWords = (review: ReviewResult, lane: string | null, title = "") =>
  scriptWords(
    review.shots.map((shot) => shot.voiceover),
    lane,
    title,
  );

/** How much a problem counts when choosing between review rounds. */
function weightOf(problem: string): number {
  if (isLengthProblem(problem) || /the script uses “|formula|opener/.test(problem)) return 3;
  if (
    /hook ".*" (opens on|never names)|takeaway|specific researched facts|workflow|hypothetical examples|turn line/.test(
      problem,
    )
  ) {
    return 2;
  }
  return 1;
}

/** Whether one review round beats another: lower weighted problems, then nearer the aim. */
function betterRound(
  a: { review: ReviewResult; problems: string[] },
  b: { review: ReviewResult; problems: string[] },
  lane: string | null = null,
): boolean {
  const score = (round: typeof a) => round.problems.reduce((sum, p) => sum + weightOf(p), 0);
  if (score(a) !== score(b)) return score(a) < score(b);
  const off = (round: typeof a) => Math.abs(bodyWords(round.review, lane) - REEL_AIM_WORDS);
  return off(a) <= off(b);
}

/** Specific facts a script should carry from its research, not general ones. */
const SPECIFIC_FACTS = new Set<FactCategory>(["who", "where", "figure", "how", "result"]);
/**
 * Specific researched facts a reel must use, when the research has that many.
 * One since the team's brief (11 Nov 2026): one idea, only the facts that serve
 * its lesson. At two, this check pushed facts BACK in that the brief leaves
 * out: in the live test it offered Levi's the yeti's name ("Gus") and its
 * quarterly revenue, and Levi's took Gus.
 */
const MIN_FACTS_USED = 1;

/** The multi-outlet research behind a draft, when its story was researched. */
function researchFor(idea: RawIdea, sources: SourceItem[]): StoryResearch | undefined {
  const id = typeof idea.source?.sourceId === "string" ? idea.source.sourceId : null;
  return id ? sources.find((item) => item.id === id)?.research : undefined;
}

/**
 * The hard rules a rewrite can be held to in code. Judgement rules — voice,
 * one idea, a good example — are left to the model; these are counted.
 */
function problemsOf(
  review: ReviewResult,
  lane: string | null,
  subject: string,
  rules: LearnedRules = NO_RULES,
  research?: StoryResearch,
  /** The loop's blocks (lib/loop.ts): a hook opening one of these ways is discarded later. */
  blocked: BlockedPattern[] = [],
): string[] {
  const problems: string[] = [];
  const count = bodyWords(review, lane, subject);
  const spoken = review.shots.map((shot) => shot.voiceover).join("\n");

  // Every reel closes on its insight before the sign-off, as the team's brief
  // asks ("Sometimes, … It's about …"): an example followed straight by the
  // CTA leaves the viewer without one.
  const lines = review.shots
    .map((shot) => shot.voiceover.trim())
    .filter((line) => line && !isFixedIntro(line));
  const point = SIGN_OFF.test(lines.at(-1) ?? "") ? lines.at(-2) : lines.at(-1);
  if (
    point &&
    !STILL_THE_EXAMPLE.test(point) &&
    !HYPOTHETICAL_OPENER.test(point) &&
    GENERAL_BENEFIT.test(point)
  ) {
    problems.push(
      `the closing insight names a general benefit ("${point.slice(0, 80)}"); end on one balanced, ` +
        `specific insight from this story, as the brief's examples do ("Sometimes, a rebrand isn't ` +
        `about showing how different you are. It's about reminding people why they loved you.")`,
    );
  }
  // The turn comes before the insight, never as the last thing said (live
  // test, 11 Nov 2026: NVIDIA ended on "And there's a lesson here for
  // businesses." with no lesson after it).
  if (point && TURN_LINE.test(point)) {
    problems.push(
      `the reel ends on the turn line ("${point.slice(0, 80)}") with no insight after it; the turn comes first, then one closing insight`,
    );
  }
  if (point && SET_APART.test(point)) {
    problems.push(
      `the closing insight is the generic "set … apart" ending ("${point.slice(0, 80)}"); say what THIS story teaches, as the brief's examples do`,
    );
  }
  if (point && (STILL_THE_EXAMPLE.test(point) || HYPOTHETICAL_OPENER.test(point))) {
    problems.push(
      `the line before the sign-off is not the closing insight ("${point.slice(0, 80)}"); after ` +
        `"And there's a lesson here for businesses.", end on one balanced insight ("Sometimes, … ` +
        `It's about …"). An example is not an insight`,
    );
  }

  // The team's brief (reel-brief.ts), held in code where it can be counted:
  // the real story is the example, so at most one "Imagine…", the turn line
  // before the insight, and at most one number that is not a year. A
  // workflow reel sets up one scene and shows steps, so the turn line is not
  // asked of it.
  const hypotheticals = spoken.match(HYPOTHETICAL_LINE) ?? [];
  if (hypotheticals.length > 1) {
    problems.push(
      `the script uses ${hypotheticals.length} hypothetical examples ("Imagine…", "Let's say…"); the brief uses the story's own example, so keep at most one`,
    );
  }
  if (!(lane && isAiToolWorkflowLane(lane)) && !TURN_LINE.test(spoken)) {
    problems.push(
      `the script has no turn before the closing insight; add "And there's a lesson here for businesses." (or "And there's a marketing lesson here.") on its own line, as the brief's flow asks`,
    );
  }
  const numbers = extraNumbers(spoken);
  if (numbers.length > 1) {
    problems.push(
      `the script uses ${numbers.length} numbers (${numbers.slice(0, 5).join(", ")}); the brief allows at most one besides a year, the one that makes the story clearer. Say the rest in words, or leave them out`,
    );
  }
  // The plan's own leave-out list, held against what is said and shown.
  const shown = [spoken, ...review.shots.map((shot) => shot.onScreenText)].join("\n");
  const leftIn = leftInDespitePlan(review.plan, shown);
  if (leftIn.length) {
    problems.push(
      `the script still says what your plan leaves out: ${leftIn.map((item) => `"${item}"`).join("; ")}. Take it out of the voiceover and the on-screen text`,
    );
  }
  const unattributed = attributionIssue(spoken, lane);
  if (unattributed) problems.push(`the script has ${unattributed}`);

  // A word or formula his voice rules out (voice-check.ts), sent back to be
  // fixed instead of only flagged on the idea afterwards.
  const probe = {
    hook: review.hook,
    altHooks: review.altHooks,
    shots: review.shots,
    caption: review.caption,
    title: subject,
    angle: "",
  } as unknown as ContentIdea;
  for (const flag of voiceFlags(probe)) {
    if (/^uses “|formula|opener|Meet…/.test(flag) && !/emoji/.test(flag)) {
      problems.push(`the script ${flag}; rewrite that line in plain words`);
    }
  }

  // The research is only worth doing if the script carries it. Fewer than
  // MIN_FACTS_USED specific facts (a figure, a name, a place, how it works,
  // the result) and the rewrite goes back with the unused ones listed.
  if (research) {
    const specific = research.facts.filter((fact) => SPECIFIC_FACTS.has(fact.category));
    const used = specific.filter((fact) => factUsed(fact, spoken));
    const needed = Math.min(MIN_FACTS_USED, specific.length);
    if (used.length < needed) {
      // Never offered: a figure (the brief allows one number), or anything
      // the plan leaves out.
      const unused = specific
        .filter(
          (fact) =>
            !used.includes(fact) &&
            !fact.conflict &&
            fact.category !== "figure" &&
            !leftInDespitePlan(review.plan, fact.text).length,
        )
        .slice(0, 6);
      problems.push(
        `the script uses only ${used.length} of the specific researched facts; it needs at least ${needed} that serve its one lesson. ` +
          `Work in the strongest of these, in plain words, in place of general statements (never more than one number): ` +
          unused.map((fact) => `"${fact.text}"`).join("; "),
      );
    }
  }
  // The shots are what the editor cuts from, so they are what is counted. A
  // script whose words did not all make it into the shots is a lost paragraph.
  // Compared without the fixed intro and the closing line: code adds either
  // when the shots leave it out, so a script that has them and shots that do
  // not are not a lost paragraph (11 Nov 2026, every test round flagged that
  // 10-word gap, the closing line).
  const scripted = scriptWords(review.script.split(/\n\s*\n/), lane, subject);
  if (scripted - count > 8) {
    problems.push(
      `the script has ${scripted} words but the shots' voiceover only ${count}; ` +
        `every paragraph of the script must be one shot's voiceover, word for word`,
    );
  }
  // The team's 80-115 (lib/reel-length.ts), from the hook to the insight: the
  // fixed intro and the closing line are on top.
  if (count < REEL_WORDS.min) {
    problems.push(
      `${count} spoken words by exact count, without the fixed intro and the closing line${review.spokenWordCount && review.spokenWordCount !== count ? `, not ${review.spokenWordCount} as you counted` : ""}; ` +
        `it needs ${REEL_WORDS.min}–${REEL_WORDS.max}, never more than ${REEL_WORDS.max}: ` +
        `add about ${REEL_AIM_WORDS - count} words of the story itself, told in order`,
    );
  }
  if (count > REEL_WORDS_LIMIT)
    problems.push(
      `${count} spoken words, without the fixed intro and the closing line; the maximum is ${REEL_WORDS.max}`,
    );
  // The line the hook leads into, past the fixed intro: it may name the
  // subject when the hook is a curiosity question (lib/hook-check.ts).
  const nextLine = lines[1]?.split(/(?<=[.?!])\s+/)[0] ?? "";
  const summary = newsSummaryHook(review.hook);
  if (summary) problems.push(summary);
  for (const hook of [review.hook, ...review.altHooks]) {
    const issue = hookIssue(hook, subject, {
      allowHypothetical: Boolean(rules.allowHypotheticalHooks),
      nextLine,
    });
    if (issue) problems.push(issue);
    // A kind of hook that has kept losing on filmed reels is not written again.
    const lost = rules.blockedHookTypes.find((rule) => rule.type === hookTypeOf(hook));
    if (lost) {
      problems.push(
        `the hook "${hook}" is a ${HOOK_TYPE_LABEL[lost.type].toLowerCase()} opening, which lost on ${lost.reels} filmed reels (median ${lost.medianRatio.toFixed(2)}x typical views); use a different kind of opening`,
      );
    }
    // The same kind of block from every measured script (2 Dec 2026), which
    // the final check discards on: caught here, the rewrite can still fix it.
    const opening = blockedOpening(hook, blocked);
    if (opening) problems.push(`"${hook}": ${blockedOpeningReason(opening)}`);
  }
  const said = [review.hook, ...review.altHooks, ...review.shots.map((shot) => shot.voiceover)];
  if (said.some((line) => line.includes("!"))) {
    problems.push(
      "an exclamation mark in a hook or the voiceover; say it calmly, end on a full stop",
    );
  }
  const onScreen = review.shots.filter((shot) => shot.onScreenText.trim()).length;
  if (onScreen > 3) {
    problems.push(`${onScreen} shots have on-screen text; at most three may, the rest empty`);
  }
  if (review.durationSeconds > REEL_MAX_SECONDS) {
    problems.push(`the duration is over ${REEL_MAX_SECONDS} seconds`);
  }
  if (lane && isAiToolWorkflowLane(lane)) {
    const asIdea = {
      format: "reel",
      contentLane: lane,
      production: { durationSeconds: review.durationSeconds },
      shots: review.shots,
    } as unknown as ContentIdea;
    // Restated with the fix spelled out: the check's own wording ("show at
    // least two actions") was not enough for the model to act on.
    for (const issue of toolWorkflowIssues("instagram", asIdea)) {
      problems.push(
        /actions/.test(issue)
          ? "the workflow is described, not shown: the Example must contain 2–4 separate step " +
              "paragraphs that each START with the action verb (Open…, Type…, Then click…), " +
              'each its own shot with shotType "Screen recording"'
          : issue,
      );
    }
    const cta = workflowCtaIssue(review.shots.at(-1)?.voiceover ?? "", subject);
    if (cta) problems.push(cta);
  }
  return problems;
}

/** The alternative hooks that pass every check a hook is held to on its own. */
function usableAltHooks(review: ReviewResult, title: string): string[] {
  return review.altHooks.filter((hook) => {
    if (newsSummaryHook(hook)) return false;
    const probe = {
      format: "reel",
      title,
      angle: "",
      hook,
      altHooks: [],
      shots: [],
      caption: "",
      hashtags: [],
    } as unknown as ContentIdea;
    return !voiceFlags(probe).some((flag) => /^uses “|formula|opener/.test(flag));
  });
}

/** Adds two costs together. usd stays null if either side has no published rate. */
export function addCosts(a: GenerationCost | undefined, b: GenerationCost | undefined) {
  if (!a) return b;
  if (!b) return a;
  return {
    promptTokens: a.promptTokens + b.promptTokens,
    completionTokens: a.completionTokens + b.completionTokens,
    totalTokens: a.totalTokens + b.totalTokens,
    usd: a.usd != null && b.usd != null ? a.usd + b.usd : null,
    model: a.model === b.model ? a.model : `${a.model} + ${b.model} review`,
  } satisfies GenerationCost;
}

/**
 * Reviews every Instagram reel draft in a strategist reply, in place of the
 * draft, before the reply is checked and saved.
 *
 * Returns the reply in the same shape it came in, so finalizeIdeas and every
 * check after it run unchanged on the reviewed script. Carousels and LinkedIn
 * are passed through: his prompt is written for spoken reels.
 */
/** A review round needs about this long; with less left before the deadline it is skipped. */
const REVIEW_ROUND_MIN_MS = 45_000;

export async function reviewDrafts(
  platform: PlatformId,
  data: unknown,
  sources: SourceItem[],
  /** What filmed reels taught, so the rewrite does not undo a lesson. */
  lessons = "",
  /** Rules learned from filmed reels, enforced in the checks below. */
  rules: LearnedRules = NO_RULES,
  /**
   * When the whole request must be done (epoch ms). A round that cannot
   * finish before it is not started, and the draft or the best round so far
   * is kept: a reviewed script is better, but an unreviewed one is better
   * than none.
   */
  deadline?: number,
  /** His posted reels, for how he sounds: the same ones the writer was given. */
  toneReferences: ToneReference[] = [],
  /** The loop's blocks, so a blocked opening is rewritten rather than discarded later. */
  blocked: BlockedPattern[] = [],
): Promise<{ data: unknown; cost: GenerationCost | undefined; reviewed: number; failed: number }> {
  const ideas = (data as { ideas?: unknown })?.ideas;
  if (platform !== "instagram" || !reviewEnabled() || !Array.isArray(ideas)) {
    return { data, cost: undefined, reviewed: 0, failed: 0 };
  }

  let cost: GenerationCost | undefined;
  let reviewed = 0;
  let failed = 0;

  const next = await Promise.all(
    (ideas as RawIdea[]).map(async (idea) => {
      if (idea?.format !== "reel" || !Array.isArray(idea["shots"])) return idea;
      const lane = typeof idea.contentLane === "string" ? idea.contentLane : null;
      try {
        // Up to two rounds. The model cannot be trusted to count its own
        // words (it reported 75 for a 61-word script), so the CODE counts, and
        // a reply that misses a hard rule goes back once with the exact
        // problems listed. The reply with the fewest problems is kept.
        let best: { review: ReviewResult; problems: string[] } | null = null;
        let feedback: { previous: ReviewResult; problems: string[] } | null = null;
        for (let round = 0; round < MAX_REVIEW_ROUNDS; round += 1) {
          if (round >= REVIEW_ROUNDS && !best?.problems.some(isLengthProblem)) break;
          if (deadline && deadline - Date.now() < REVIEW_ROUND_MIN_MS) break;
          const result = await completeJson<unknown>({
            system: [reviewSystem(lane), toneReferencesBlock(toneReferences)]
              .filter(Boolean)
              .join("\n\n"),
            user: reviewUser(idea, sources, feedback, lessons),
            schemaName: "reel_review",
            schema: reviewSchema as unknown as Record<string, unknown>,
            model: reviewModel(),
            temperature: 0.6,
            effort: "medium",
            timeoutMs: 180_000,
            ...(deadline ? { deadline } : {}),
          });
          if (result.usage) cost = addCosts(cost, costOf(result.usage, result.model));
          const parsed = reviewResult.safeParse(result.data);
          if (!parsed.success) {
            console.warn(`[ai:review] invalid review reply:`, parsed.error.message);
            continue;
          }
          const problems = problemsOf(
            parsed.data,
            lane,
            `${String(idea["title"] ?? "")} ${String(idea["angle"] ?? "")}`,
            rules,
            researchFor(idea, sources),
            blocked,
          );
          console.info(
            `[ai:review] "${String(idea["title"])}" round ${round + 1}: ` +
              `${bodyWords(parsed.data, lane)} script words (reply said ${parsed.data.spokenWordCount})` +
              (problems.length ? `; ${problems.join("; ")}` : "; meets the hard rules"),
          );
          // The best round by what matters, not by a plain count: a round
          // that was too short or used a banned word lost to one that merely
          // had a weaker ending only when counted equally (29 Oct 2026, a
          // 93-word round kept over a 105-word one). Ties go to the round
          // closer to the aim.
          const candidate = { review: parsed.data, problems };
          if (!best || betterRound(candidate, best, lane)) best = candidate;
          if (!problems.length) break;
          feedback = { previous: parsed.data, problems };
        }
        if (!best) {
          failed += 1;
          return idea;
        }
        const review = best.review;
        reviewed += 1;
        const notes = [
          // The plan behind the script, for the team: what it is meant to teach.
          `The one lesson: ${review.plan.oneLesson}`,
          ...review.changeNotes.slice(0, 3).map((note) => `Review: ${note}`),
          ...review.needsVerification.map((claim) => `Verify before filming: ${claim}`),
        ];
        return {
          ...idea,
          hook: review.hook,
          // An alternative hook that breaks a rule is dropped rather than
          // shown: the model rarely fixes one (live test: "Can AI redefine
          // cybersecurity?" survived three rounds of being sent back).
          altHooks: usableAltHooks(review, String(idea["title"] ?? "")).slice(0, 2),
          shots: review.shots,
          caption: review.caption,
          hashtags: review.hashtags,
          production: {
            ...(idea.production ?? {}),
            // From the counted words at a relaxed pace, not the reply's figure,
            // which put 97 words at 30 seconds. Never under what the words need,
            // never past the team's limit (lib/reel-length.ts).
            durationSeconds: Math.min(
              REEL_MAX_SECONDS,
              Math.max(
                review.durationSeconds,
                Math.round(
                  (spokenWords(review) +
                    (review.shots.some((shot) => isFixedIntro(shot.voiceover))
                      ? 0
                      : words(FIXED_INTRO))) /
                    WORDS_PER_SECOND,
                ),
              ),
            ),
            editorNotes: [
              ...(Array.isArray(idea.production?.["editorNotes"])
                ? (idea.production["editorNotes"] as string[])
                : []),
              ...notes,
            ],
          },
        };
      } catch (error) {
        failed += 1;
        console.warn(`[ai:review] review failed, keeping the draft:`, error);
        return idea;
      }
    }),
  );

  return { data: { ...(data as object), ideas: next }, cost, reviewed, failed };
}
