"use client";

import { CheckIcon, Loader2Icon, SparklesIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { onAgentRequest } from "@/lib/guide/agentRequest";
import { askAgent, decideProposal } from "@/lib/guide/client";
import { linkCitations } from "@/lib/guide/citations";
import { emptyProgress, foldEvents, type Progress } from "@/lib/guide/progress";
import { GuideMarkdown } from "./guide-markdown";

// "Ask the agent to add a section" (M10). A button opens a box; the instruction starts an edit run
// (POST /api/guides/<id>/edit); the run is watched like a generation (events every 2 seconds)
// until it stops with a proposal. The proposed section is shown in full, with its sources, and
// the person accepts or rejects it (POST /api/runs/<id>/decision). After Accept the run saves
// the section into the person's own copy as a new version; once it is done the page reloads its
// data, so the section appears in the guide (and the chat can use it).
//
// The chat can open the box with a question already typed in ("Research and add to guide" on an
// answer that was not found, see lib/guide/agentRequest.ts). The person still presses
// "Research and write", so a run is never started by one click on a chat answer.

const POLL_MS = 2000;
const MAX_LENGTH = 500;

const Answer = z.object({
  status: z.string(),
  error: z.string().nullable(),
  events: z.array(
    z.object({
      id: z.number(),
      type: z.string(),
      payload: z.record(z.string(), z.unknown()).nullable(),
    }),
  ),
});

type Phase =
  | { name: "closed" }
  | { name: "asking" }
  | { name: "run"; runId: string }
  | { name: "answered"; decision: "accept" | "reject" };

export function AgentEdit({ guideId }: { guideId: string }) {
  const [phase, setPhase] = useState<Phase>({ name: "closed" });
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const root = useRef<HTMLDivElement & HTMLElement>(null);
  const phaseRef = useRef(phase);
  useEffect(() => {
    phaseRef.current = phase;
  });

  // The chat asks for a section: open the box with its text, unless a run is under way.
  useEffect(
    () =>
      onAgentRequest((instruction) => {
        if (phaseRef.current.name !== "run") {
          setText(instruction.trim().slice(0, MAX_LENGTH));
          setError(null);
          setPhase({ name: "asking" });
        }
        root.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      }),
    [],
  );

  async function start(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    const result = await askAgent(guideId, text.trim());
    if (result.ok) {
      setPhase({ name: "run", runId: result.runId });
    } else if (result.runId) {
      setPhase({ name: "run", runId: result.runId }); // one is already running: follow it
    } else {
      setError(result.error);
    }
    setBusy(false);
  }

  function reset() {
    setPhase({ name: "closed" });
    setText("");
    setError(null);
  }

  if (phase.name === "closed") {
    return (
      <div ref={root} className="mb-8 print:hidden">
        <Button variant="outline" onClick={() => setPhase({ name: "asking" })}>
          <SparklesIcon aria-hidden /> Ask the agent to add a section
        </Button>
      </div>
    );
  }

  return (
    <section
      ref={root}
      aria-label="Ask the agent to add a section"
      className="mb-8 rounded-lg border p-4 print:hidden"
    >
      {phase.name === "asking" && (
        <form onSubmit={start}>
          <label htmlFor="agent-instruction" className="text-sm font-medium">
            What should the new section cover?
          </label>
          <textarea
            id="agent-instruction"
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={MAX_LENGTH}
            rows={2}
            autoFocus
            placeholder="For example: add a section on streaming"
            className="bg-background mt-2 w-full rounded-lg border px-3 py-2 text-sm"
          />
          <p className="text-muted-foreground mt-1 text-xs">
            The agent reads the official documentation, writes the section and
            shows it to you. Nothing changes until you accept it. For now it can
            only add new sections.
          </p>
          {error && (
            <p role="alert" className="text-destructive mt-2 text-sm">
              {error}
            </p>
          )}
          <div className="mt-3 flex gap-2">
            <Button type="submit" disabled={busy || text.trim().length < 3}>
              {busy ? "Starting…" : "Research and write"}
            </Button>
            <Button type="button" variant="ghost" onClick={reset}>
              Cancel
            </Button>
          </div>
        </form>
      )}

      {phase.name === "run" && (
        <EditRun
          runId={phase.runId}
          onAnswered={(decision) => setPhase({ name: "answered", decision })}
          onClose={reset}
        />
      )}

      {phase.name === "answered" && (
        <div role="status" className="text-sm">
          {phase.decision === "accept" ? (
            <p>
              Added to your copy of the guide as a new version. You can undo it
              from History.
            </p>
          ) : (
            <p>Rejected. The guide has not changed.</p>
          )}
          <Button className="mt-3" variant="outline" onClick={reset}>
            Done
          </Button>
        </div>
      )}
    </section>
  );
}

function EditRun({
  runId,
  onAnswered,
  onClose,
}: {
  runId: string;
  onAnswered: (decision: "accept" | "reject") => void;
  onClose: () => void;
}) {
  const router = useRouter();
  const [progress, setProgress] = useState<Progress>(emptyProgress);
  /** Accept was sent: the run is saving the section. */
  const [accepted, setAccepted] = useState(false);
  // The parent passes a new function on every render; polling must not restart because of it.
  const answered = useRef(onAnswered);
  useEffect(() => {
    answered.current = onAnswered;
  });
  const [status, setStatus] = useState("queued");
  const [failure, setFailure] = useState<string | null>(null);
  const [lost, setLost] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let seen = emptyProgress;

    async function poll() {
      try {
        const response = await fetch(
          `/api/runs/${runId}/events?after=${seen.lastId}`,
        );
        if (!response.ok) throw new Error(String(response.status));
        const answer = Answer.parse(await response.json());
        if (stopped) return;
        seen = foldEvents(seen, answer.events);
        setProgress(seen);
        setStatus(answer.status);
        setFailure(answer.error);
        setLost(false);
        if (answer.status === "failed") return;
        if (answer.status === "completed") {
          if (accepted) {
            router.refresh(); // the guide now has the section
            answered.current("accept");
          }
          return;
        }
        if (!accepted && answer.status === "waiting_user" && seen.proposal) {
          return; // the person decides; nothing more happens until then
        }
      } catch {
        if (!stopped) setLost(true);
      }
      if (!stopped) timer = setTimeout(poll, POLL_MS);
    }
    poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [runId, accepted, router]);

  async function decide(decision: "accept" | "reject") {
    setBusy(true);
    setError(null);
    const result = await decideProposal(runId, decision);
    if (result.ok) {
      if (decision === "accept")
        setAccepted(true); // wait for the save
      else onAnswered("reject");
      return;
    }
    setError(result.error);
    setBusy(false);
  }

  if (status === "failed") {
    return (
      <div role="alert" className="text-sm">
        <p className="font-medium">
          {accepted
            ? "The section could not be saved."
            : "The agent could not add the section."}
        </p>
        <p className="text-muted-foreground mt-1">
          {failure ?? "Something went wrong."}
        </p>
        <Button className="mt-3" variant="outline" onClick={onClose}>
          Close
        </Button>
      </div>
    );
  }

  if (accepted) {
    return (
      <p role="status" className="flex items-center gap-2 text-sm">
        <Loader2Icon aria-hidden className="size-4 animate-spin" />
        Adding “{progress.proposal?.title}” to your guide…
      </p>
    );
  }

  if (progress.proposal) {
    const { proposal } = progress;
    const { sections, sources } = linkCitations([
      {
        key: proposal.key,
        title: proposal.title,
        markdown: proposal.markdown,
        citations: proposal.citations,
        needs_review: proposal.needsReview,
      },
    ]);
    return (
      <div>
        <p className="text-sm font-medium">
          The agent proposes this new section. Nothing is saved until you
          accept.
        </p>
        <article className="mt-4 rounded-lg border p-4">
          <h2 className="text-xl font-semibold">{proposal.title}</h2>
          {proposal.needsReview && (
            <p
              role="note"
              className="mt-2 rounded border border-amber-500/50 bg-amber-500/10 px-3 py-1.5 text-sm"
            >
              Needs review: not every statement here could be checked against
              the sources.
            </p>
          )}
          <GuideMarkdown>
            {sections[0]?.markdown ?? proposal.markdown}
          </GuideMarkdown>
          {sources.length > 0 && (
            <ol className="mt-4 space-y-1 border-t pt-3 text-sm">
              {sources.map((source) => (
                <li key={source.n} className="flex gap-2">
                  <span className="text-muted-foreground w-6 shrink-0 text-right">
                    {source.n}.
                  </span>
                  <a
                    href={source.url}
                    target="_blank"
                    rel="noreferrer noopener"
                    className="text-primary break-words underline underline-offset-2"
                  >
                    {source.title || source.url}
                  </a>
                </li>
              ))}
            </ol>
          )}
        </article>
        {error && (
          <p role="alert" className="text-destructive mt-3 text-sm">
            {error}
          </p>
        )}
        <div className="mt-4 flex gap-2">
          <Button disabled={busy} onClick={() => decide("accept")}>
            Accept
          </Button>
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => decide("reject")}
          >
            Reject
          </Button>
        </div>
      </div>
    );
  }

  const section = progress.sections[0];
  const steps = [
    {
      done: progress.pages !== null,
      text:
        progress.pages !== null
          ? `Read the documentation list (${progress.pages} pages)`
          : "Looking at the documentation",
    },
    ...(section
      ? [
          {
            done: section.status === "done",
            text: `Writing “${section.title}”`,
          },
        ]
      : []),
    ...(progress.checking
      ? [{ done: false, text: "Checking it against the sources" }]
      : []),
  ];
  return (
    <div>
      <ol aria-live="polite" className="space-y-2">
        {steps.map((step) => (
          <li key={step.text} className="flex items-center gap-2 text-sm">
            {step.done ? (
              <CheckIcon aria-hidden className="text-primary size-4" />
            ) : (
              <Loader2Icon aria-hidden className="size-4 animate-spin" />
            )}
            <span>{step.text}</span>
          </li>
        ))}
      </ol>
      {lost && (
        <p role="status" className="text-muted-foreground mt-3 text-sm">
          Connection lost. Trying again…
        </p>
      )}
    </div>
  );
}
