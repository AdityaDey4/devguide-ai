import { interrupt } from "@langchain/langgraph";
import { z } from "zod";
import {
  combineUpdates,
  enterStep,
  GENERATE_LIMITS,
  pauseClock,
  resumeClock,
} from "../../shared/budget";
import type { GenerateDeps } from "../../generate/deps";
import type { EditStateType, EditUpdate, Proposal } from "../state";

// The agent has written the section; now a person decides. Two nodes, for the same reason as
// askUser / applyChoice in the generation graph (a resumed node starts again from its first line,
// so stopping the clock must not share a node with interrupt):
//
//   propose        builds the proposal from the written section, tells the UI, stops the clock.
//   awaitDecision  waits (interrupt) for { decision: "accept" | "reject" }, restarts the clock.
//
// Saving the accepted section is the next task's node; for now the graph ends here with the
// decision in the state.

export const Decision = z.object({ decision: z.enum(["accept", "reject"]) });

export async function propose(
  state: EditStateType,
  deps: GenerateDeps,
): Promise<EditUpdate> {
  const step = enterStep(state.budget, GENERATE_LIMITS);
  const section = state.outline[0];
  const draft = section && state.sections[section.key];
  if (!section || !draft) throw new Error("propose needs a written section");

  const proposal: Proposal = {
    key: section.key,
    title: section.title,
    markdown: draft.markdown,
    citations: draft.citations,
    needsReview: draft.status === "needs_review",
  };
  await deps.events(state.runId).emit({ type: "proposal", ...proposal });
  return { proposal, budget: combineUpdates(step, pauseClock(state.budget)) };
}

export function awaitDecision(): EditUpdate {
  // Nothing may happen before interrupt(): this line runs again on resume.
  const answer = Decision.parse(interrupt({ type: "review_proposal" }));
  return { decision: answer.decision, budget: resumeClock() };
}
