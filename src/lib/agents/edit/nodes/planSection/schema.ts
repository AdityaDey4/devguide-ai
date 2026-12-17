import { z } from "zod";

// The model's reading of the instruction. It either describes ONE new section or says the
// request is not an addition (for now the agent only adds sections, M10 "Not now").

export const SectionPlan = z.object({
  outcome: z.enum(["add", "unsupported"]),
  /** One short sentence: why it is unsupported. Empty when outcome is "add". */
  reason: z.string(),
  title: z.string(),
  /** What the section must answer; the writer is held to this. */
  goal: z.string(),
  pageUrls: z.array(z.string()),
  codeHeavy: z.boolean(),
});

export type SectionPlanType = z.infer<typeof SectionPlan>;
