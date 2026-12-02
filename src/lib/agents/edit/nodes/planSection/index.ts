import {
  combineUpdates,
  enterStep,
  GENERATE_LIMITS,
} from "../../../shared/budget";
import type { GenerateDeps } from "../../../generate/deps";
import { GenerateError } from "../../../generate/errors";
import { MAX_PAGES_PER_SECTION } from "../../../generate/sections";
import type { OutlineSection } from "../../../generate/state";
import type { EditStateType, EditUpdate, ExistingSection } from "../../state";
import { buildMessages } from "./prompt";
import { SectionPlan, type SectionPlanType } from "./schema";

// Turns "add a section on streaming" into one planned section: a title, a goal and 1 to 4
// documentation pages. The result goes in `outline` (a list of one), which is what the
// generation's writer, checker and rewriter already read.
//
//   instruction "add a section on streaming" -> outline: [{ key: "streaming", title: "Streaming",
//                                               goal: "...", pageUrls: [...], codeHeavy: true }]
//
// The model's plan is a suggestion, like in planOutline: unknown pages are dropped (the first
// discovered page is the fallback), and the key is made unique among the guide's own sections.
// A request that is not an addition ends the run with a readable reason.

export async function planSection(
  state: EditStateType,
  deps: GenerateDeps,
): Promise<EditUpdate> {
  const { technology } = state;
  if (!technology || state.discoveredPages.length === 0) {
    throw new Error("planSection needs a technology and its pages");
  }
  const step = enterStep(state.budget, GENERATE_LIMITS);

  const plan = await deps.ask(
    "small",
    SectionPlan,
    buildMessages(
      technology.name,
      state.instruction,
      state.existing,
      state.discoveredPages,
    ),
  );
  const section = toSection(plan, state);

  await deps.events(state.runId).emit({
    type: "outline",
    sections: [{ key: section.key, title: section.title }],
  });
  return { outline: [section], budget: combineUpdates(step) };
}

function toSection(
  plan: SectionPlanType,
  state: EditStateType,
): OutlineSection {
  const title = plan.title.trim().slice(0, 80);
  if (plan.outcome !== "add" || title.length < 2) {
    throw new GenerateError(
      `I can only add new sections for now. ${plan.reason.trim() || "Try something like “add a section on streaming”."}`.slice(
        0,
        300,
      ),
      "cannot_edit",
    );
  }
  const known = new Set(state.discoveredPages.map((page) => page.url));
  const urls = [...new Set(plan.pageUrls)]
    .filter((url) => known.has(url))
    .slice(0, MAX_PAGES_PER_SECTION);

  return {
    key: uniqueKey(title, state.existing),
    title,
    goal: plan.goal.trim() || `Explain ${title} for a beginner.`,
    pageUrls: urls.length > 0 ? urls : [state.discoveredPages[0].url],
    codeHeavy: plan.codeHeavy,
  };
}

/** "Streaming responses" -> "streaming-responses"; "-2", "-3"... if the guide has that key. */
export function uniqueKey(title: string, existing: ExistingSection[]): string {
  const base =
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "new-section";
  const taken = new Set(existing.map((s) => s.key));
  let key = base;
  for (let n = 2; taken.has(key); n++) key = `${base}-${n}`;
  return key;
}
