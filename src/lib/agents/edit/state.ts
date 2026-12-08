import { Annotation } from "@langchain/langgraph";
import { GenerateState, type OutlineSection } from "../generate/state";

// What the edit graph remembers (docs/03-Architecture.md section 5.3). It is the generation
// state plus what an edit needs, so the generation nodes (discoverDocs, writeSection,
// checkSections, rewriteSection) run on it unchanged: the "outline" holds the ONE new section.

/** A section the guide already has: the planner must not repeat it. */
export type ExistingSection = { key: string; title: string };

/** The section the agent proposes, waiting for Accept or Reject. */
export type Proposal = {
  key: string;
  title: string;
  markdown: string;
  citations: { n: number; url: string; title: string }[];
  /** True when the checker still found problems after its rewrites (shown as a warning). */
  needsReview: boolean;
};

const latest = <T>(initial: () => T) =>
  Annotation<T>({ reducer: (_old, value) => value, default: initial });

export const EditState = Annotation.Root({
  ...GenerateState.spec,
  /** What the person asked for, e.g. "add a section on streaming". */
  instruction: latest<string>(() => ""),
  /** The person who asked for the edit: the section goes into their copy. */
  userId: latest<string | null>(() => null),
  /** The guide being edited. */
  targetGuideId: latest<string | null>(() => null),
  existing: latest<ExistingSection[]>(() => []),
  proposal: latest<Proposal | null>(() => null),
  /** The person's answer to the proposal. */
  decision: latest<"accept" | "reject" | null>(() => null),
  /** The version the accepted section was saved as. */
  savedVersionNo: latest<number | null>(() => null),
});

export type EditStateType = typeof EditState.State;
export type EditUpdate = typeof EditState.Update;
export type { OutlineSection };
