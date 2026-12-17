import { GenerateError } from "../../generate/errors";
import type { EditDeps } from "../deps";
import type { EditStateType, EditUpdate } from "../state";

// The person accepted the proposal: the section becomes part of their guide as a new version
// (M8 versions, their own copy on the first change) and is made searchable for the chat (M6).
//
//   proposal { key: "streaming", ... }  ->  { savedVersionNo: 3 }  and a "completed" event
//
// Runs only after "accept" (the graph sends a rejection straight to the end).

export async function saveSection(
  state: EditStateType,
  deps: EditDeps,
): Promise<EditUpdate> {
  const { proposal, targetGuideId, userId } = state;
  if (!proposal || !targetGuideId || !userId) {
    throw new Error("saveSection needs a proposal, a guide and a person");
  }

  const saved = await deps.addSection({
    guideId: targetGuideId,
    userId,
    section: {
      key: proposal.key,
      title: proposal.title,
      markdown: proposal.markdown,
      citations: proposal.citations,
      needs_review: proposal.needsReview,
    },
  });
  if (!saved.ok) throw new GenerateError(saved.error, "cannot_edit");

  await deps.events(state.runId).emit({
    type: "completed",
    guideId: saved.guideId,
    versionId: saved.versionId,
  });
  return {
    guideId: saved.guideId,
    versionId: saved.versionId,
    savedVersionNo: saved.versionNo,
  };
}
