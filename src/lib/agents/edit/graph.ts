import type { BaseCheckpointSaver } from "@langchain/langgraph";
import { END, START, StateGraph } from "@langchain/langgraph";
import { afterCheck, fanOutWriters } from "../generate/graph";
import { discoverDocs } from "../generate/nodes/discoverDocs";
import { checkSections } from "../generate/nodes/checkSections";
import { rewriteSection } from "../generate/nodes/rewriteSection";
import {
  RewriteInput,
  type RewriteInputType,
} from "../generate/nodes/rewriteSection/input";
import { writeSection } from "../generate/nodes/writeSection";
import {
  WriteInput,
  type WriteInputType,
} from "../generate/nodes/writeSection/input";
import { planSection } from "./nodes/planSection";
import { awaitDecision, propose } from "./nodes/propose";
import { saveSection } from "./nodes/saveSection";
import type { EditDeps } from "./deps";
import { EditState, type EditStateType } from "./state";

// The edit graph (docs/03-Architecture.md section 5.3): add ONE new section to a guide because
// the person asked for it. It reuses the generation nodes for the research and the writing.
//
//   START -> discoverDocs -> planSection -> writeSection (1) -> checkSections
//                                                  ^                 |
//                                    rewriteSection (<= 2 times) <---| failing
//                                                                    | ok, or out of rewrites
//                                                                    v
//                                     propose -> awaitDecision (waits for accept / reject)
//                                                        | accept               | reject
//                                                        v                      v
//                                                   saveSection -> END         END
//
// saveSection adds the section to the person's copy as a new version and re-indexes it.

export function buildEditGraph(
  checkpointer: BaseCheckpointSaver,
  deps: EditDeps,
) {
  return new StateGraph(EditState)
    .addNode("discoverDocs", (state) => discoverDocs(state, deps))
    .addNode("planSection", (state) => planSection(state, deps))
    .addNode(
      "writeSection",
      (input: WriteInputType) => writeSection(input, deps),
      { input: WriteInput },
    )
    .addNode("checkSections", (state) => checkSections(state, deps))
    .addNode(
      "rewriteSection",
      (input: RewriteInputType) => rewriteSection(input, deps),
      { input: RewriteInput },
    )
    .addNode("propose", (state) => propose(state, deps))
    .addNode("awaitDecision", () => awaitDecision())
    .addNode("saveSection", (state) => saveSection(state, deps))
    .addEdge(START, "discoverDocs")
    .addEdge("discoverDocs", "planSection")
    .addConditionalEdges("planSection", fanOutWriters, ["writeSection"])
    .addEdge("writeSection", "checkSections")
    .addConditionalEdges(
      "checkSections",
      (state) => {
        const next = afterCheck(state);
        return next === "assembleGuide" ? "propose" : next;
      },
      ["rewriteSection", "propose"],
    )
    .addEdge("rewriteSection", "checkSections")
    .addEdge("propose", "awaitDecision")
    .addConditionalEdges("awaitDecision", afterDecision, ["saveSection", END])
    .addEdge("saveSection", END)
    .compile({ checkpointer });
}

function afterDecision(state: EditStateType): "saveSection" | typeof END {
  return state.decision === "accept" ? "saveSection" : END;
}
