import { describe, expect, it } from "vitest";
import { freeKey, insert } from "@/lib/guide/edit/addSection";

// Where an accepted agent section goes in the guide (M10).

const section = (key: string) => ({
  key,
  title: key,
  markdown: `${key} [1]`,
  citations: [{ n: 1, url: "https://zod.dev/", title: "Zod" }],
  needs_review: false,
});

describe("adding an agent section", () => {
  it("goes before the closing Next steps section", () => {
    const guide = ["what-it-is", "gotchas", "next-steps"].map(section);
    expect(insert(guide, section("streaming")).map((s) => s.key)).toEqual([
      "what-it-is",
      "gotchas",
      "streaming",
      "next-steps",
    ]);
  });

  it("goes at the end when there is no Next steps section", () => {
    const guide = ["what-it-is", "gotchas"].map(section);
    expect(insert(guide, section("streaming")).at(-1)?.key).toBe("streaming");
  });

  it("gets a free key if the guide gained the same one meanwhile", () => {
    const guide = ["streaming", "streaming-2"].map(section);
    expect(freeKey("streaming", guide)).toBe("streaming-3");
    expect(freeKey("routing", guide)).toBe("routing");
  });
});
