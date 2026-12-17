import { MemorySaver } from "@langchain/langgraph";
import { describe, expect, it } from "vitest";
import { buildEditGraph } from "@/lib/agents/edit/graph";
import {
  executeEdit,
  resumeEdit,
  type EditRunDeps,
} from "@/lib/agents/edit/run";
import { EditInstruction } from "@/lib/agents/edit/run/target";
import type { EditDeps } from "@/lib/agents/edit/deps";
import type { AddSectionInput } from "@/lib/guide/edit/addSection";
import { emptyProgress, foldEvents } from "@/lib/guide/progress";
import { fakeDeps } from "../../../../helpers/generateFakes";

// The edit runner: it drives the graph and keeps the run record in step (queued -> running ->
// waiting_user -> completed, or failed with a reason).

const technology = {
  id: "tech-1",
  name: "Zod",
  slug: "zod",
  officialUrl: "https://zod.dev/",
  docsUrl: "https://zod.dev/",
  version: null,
};
const input = {
  guideId: "guide-1",
  userId: "user-1",
  instruction: "add a section on streaming",
  technology,
  existing: [{ key: "what-it-is", title: "What it is" }],
};

function setup(plan: object) {
  const fake = fakeDeps();
  const added: AddSectionInput[] = [];
  const deps: EditDeps = {
    ...fake.deps,
    ask: async () => plan as never,
    addSection: async (input) => {
      added.push(input);
      return {
        ok: true,
        guideId: "copy-1",
        versionId: "v-3",
        versionNo: 3,
        key: input.section.key,
      };
    },
  };
  const calls: string[] = [];
  const run: EditRunDeps = {
    store: {
      markRunning: async () => void calls.push("running"),
      markWaiting: async () => void calls.push("waiting"),
      markCompleted: async () => void calls.push("completed"),
      markFailed: async (_id, reason) => void calls.push(`failed: ${reason}`),
    },
    graph: buildEditGraph(new MemorySaver(), deps),
    events: deps.events,
  };
  return { run, calls, added, events: fake.events };
}

const addPlan = {
  outcome: "add",
  reason: "",
  title: "Streaming",
  goal: "Show streaming.",
  pageUrls: ["https://zod.dev/api"],
  codeHeavy: false,
};

describe("edit runner", () => {
  it("stops waiting with a proposal, then completes with the decision", async () => {
    const { run, calls, events } = setup(addPlan);

    expect(await executeEdit("run-1", input, run)).toEqual({
      status: "waiting_user",
      runId: "run-1",
    });
    expect(events.map((e) => e.type)).toContain("proposal");

    expect(await resumeEdit("run-1", "reject", run)).toEqual({
      status: "completed",
      runId: "run-1",
      decision: "reject",
      versionNo: null,
    });
    expect(calls).toEqual(["running", "waiting", "running", "completed"]);
  });

  it("ends as failed with a readable reason when the request is not an addition", async () => {
    const { run, calls, events } = setup({
      ...addPlan,
      outcome: "unsupported",
      reason: "That changes a section.",
    });
    const outcome = await executeEdit("run-2", input, run);
    expect(outcome.status).toBe("failed");
    expect(calls.at(-1)).toMatch(/^failed: I can only add new sections/);
    expect(events.at(-1)).toMatchObject({ type: "failed" });
  });
});

describe("the instruction", () => {
  it("is trimmed and must be 3 to 500 characters", () => {
    expect(EditInstruction.parse({ instruction: "  add streaming  " })).toEqual(
      {
        instruction: "add streaming",
      },
    );
    expect(EditInstruction.safeParse({ instruction: "ab" }).success).toBe(
      false,
    );
    expect(
      EditInstruction.safeParse({ instruction: "x".repeat(501) }).success,
    ).toBe(false);
  });
});

describe("the proposal in the progress view", () => {
  it("is read from the proposal event", () => {
    const progress = foldEvents(emptyProgress, [
      {
        id: 7,
        type: "proposal",
        payload: {
          key: "streaming",
          title: "Streaming",
          markdown: "Stream it [1].",
          citations: [
            { n: 1, url: "https://zod.dev/api", title: "API" },
            { n: "x" },
          ],
          needsReview: true,
        },
      },
    ]);
    expect(progress.proposal).toEqual({
      key: "streaming",
      title: "Streaming",
      markdown: "Stream it [1].",
      citations: [{ n: 1, url: "https://zod.dev/api", title: "API" }],
      needsReview: true,
    });
    expect(progress.lastId).toBe(7);
  });
});
