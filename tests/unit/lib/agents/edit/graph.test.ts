import { Command, MemorySaver } from "@langchain/langgraph";
import { describe, expect, it } from "vitest";
import { buildEditGraph } from "@/lib/agents/edit/graph";
import { uniqueKey } from "@/lib/agents/edit/nodes/planSection";
import { SectionPlan } from "@/lib/agents/edit/nodes/planSection/schema";
import type { GenerateDeps } from "@/lib/agents/generate/deps";
import { fakeDeps, ZOD_PAGES } from "../../../../helpers/generateFakes";

// The edit graph (M10): instruction -> plan one section -> write it -> check -> propose, then
// wait. Fake model, web and database; in-memory checkpointer.

const config = { configurable: { thread_id: "edit-1" } };
const technology = {
  id: "tech-1",
  name: "Zod",
  slug: "zod",
  officialUrl: "https://zod.dev/",
  docsUrl: "https://zod.dev/",
  version: null,
};
const start = {
  runId: "edit-1",
  instruction: "add a section on streaming",
  targetGuideId: "guide-1",
  technology,
  existing: [{ key: "what-it-is", title: "What it is" }],
};

const plan = (over: Partial<ReturnType<typeof SectionPlan.parse>> = {}) => ({
  outcome: "add" as const,
  reason: "",
  title: "Streaming",
  goal: "Show how to stream results.",
  pageUrls: ["https://zod.dev/api", "https://made.up/page"],
  codeHeavy: true,
  ...over,
});

function build(answer: ReturnType<typeof plan>) {
  const fake = fakeDeps();
  const deps: GenerateDeps = {
    ...fake.deps,
    ask: async () => answer as never,
  };
  return { ...fake, graph: buildEditGraph(new MemorySaver(), deps) };
}

describe("edit graph", () => {
  it("writes one new section and stops with a proposal", async () => {
    const { graph, events, fetched } = build(plan());

    await graph.invoke(start, config);
    const waiting = await graph.getState(config);

    expect(waiting.next).toEqual(["awaitDecision"]);
    expect(waiting.values.proposal).toMatchObject({
      key: "streaming",
      title: "Streaming",
      needsReview: false,
    });
    expect(waiting.values.proposal.markdown).toContain("[1]");
    expect(waiting.values.proposal.citations.length).toBeGreaterThan(0);
    // only the real page was used, the made-up one was dropped
    expect(fetched).toEqual(["https://zod.dev/api"]);
    expect(events.map((e) => e.type)).toContain("proposal");
    expect(waiting.values.budget.runningSince).toBeNull(); // the clock waits too
  });

  it("only writes the new section, not the seven standard ones", async () => {
    const { graph } = build(plan());
    await graph.invoke(start, config);
    const state = await graph.getState(config);
    expect(Object.keys(state.values.sections)).toEqual(["streaming"]);
  });

  it("ends with the person's answer when they accept or reject", async () => {
    for (const decision of ["accept", "reject"] as const) {
      const { graph } = build(plan());
      const cfg = { configurable: { thread_id: `edit-${decision}` } };
      await graph.invoke(start, cfg);
      const final = await graph.invoke(
        new Command({ resume: { decision } }),
        cfg,
      );
      expect(final.decision).toBe(decision);
    }
  });

  it("refuses a request that is not an addition, with a readable reason", async () => {
    const { graph } = build(
      plan({
        outcome: "unsupported",
        reason: "That changes an existing section.",
      }),
    );
    await expect(graph.invoke(start, config)).rejects.toThrow(
      /only add new sections.*changes an existing section/,
    );
  });

  it("falls back to the first docs page when the model names none that exist", async () => {
    const { graph, fetched } = build(
      plan({ pageUrls: ["https://nope.dev/x"] }),
    );
    await graph.invoke(start, config);
    expect(fetched).toEqual([ZOD_PAGES[0].url]);
  });
});

describe("uniqueKey", () => {
  it("makes a key from the title", () => {
    expect(uniqueKey("Streaming responses!", [])).toBe("streaming-responses");
  });
  it("never repeats a key the guide already has", () => {
    const existing = [
      { key: "streaming", title: "Streaming" },
      { key: "streaming-2", title: "More streaming" },
    ];
    expect(uniqueKey("Streaming", existing)).toBe("streaming-3");
  });
});
