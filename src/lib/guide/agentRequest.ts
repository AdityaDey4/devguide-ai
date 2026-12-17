// A way for the chat to ask the "Ask the agent to add a section" box to open with a question
// already typed in (M10: "Research and add to guide" on an answer the chat could not find).
//
//   requestAgent("How do I stream a response?")        chat side: a "not covered" answer's button
//   const stop = onAgentRequest((instruction) => ...)   box side: open with that text; stop() to leave
//
// The chat panel and the box sit side by side on the page and share no parent that is a client
// component, so a small browser event joins them. Client only.

export const AGENT_REQUEST_EVENT = "devguide:ask-agent";

export function requestAgent(
  instruction: string,
  target: EventTarget = window,
): void {
  target.dispatchEvent(
    new CustomEvent<string>(AGENT_REQUEST_EVENT, { detail: instruction }),
  );
}

/** Calls `handler` with the text of each request. Returns the function that stops listening. */
export function onAgentRequest(
  handler: (instruction: string) => void,
  target: EventTarget = window,
): () => void {
  const listener = (event: Event) => {
    const detail = (event as CustomEvent<unknown>).detail;
    if (typeof detail === "string") handler(detail);
  };
  target.addEventListener(AGENT_REQUEST_EVENT, listener);
  return () => target.removeEventListener(AGENT_REQUEST_EVENT, listener);
}
