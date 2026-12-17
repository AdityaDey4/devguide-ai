import { describe, expect, it, vi } from "vitest";
import { onAgentRequest, requestAgent } from "@/lib/guide/agentRequest";

describe("requestAgent / onAgentRequest", () => {
  it("hands the text to the listener", () => {
    const target = new EventTarget();
    const handler = vi.fn();
    onAgentRequest(handler, target);

    requestAgent("How do I stream a response?", target);

    expect(handler).toHaveBeenCalledExactlyOnceWith(
      "How do I stream a response?",
    );
  });

  it("stops listening after the returned function is called", () => {
    const target = new EventTarget();
    const handler = vi.fn();
    const stop = onAgentRequest(handler, target);
    stop();

    requestAgent("anything", target);

    expect(handler).not.toHaveBeenCalled();
  });

  it("ignores an event whose detail is not text", () => {
    const target = new EventTarget();
    const handler = vi.fn();
    onAgentRequest(handler, target);

    target.dispatchEvent(
      new CustomEvent("devguide:ask-agent", { detail: { not: "text" } }),
    );

    expect(handler).not.toHaveBeenCalled();
  });
});
