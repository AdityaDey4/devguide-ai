import { Command } from "@langchain/langgraph";
import { createServiceClient } from "../../../supabase/service";
import { describeFailure } from "../../generate/run/failure";
import { SupabaseRunStore } from "../../generate/run/store";
import type { RunStore } from "../../generate/run/types";
import { realEditDeps as graphDeps } from "../realDeps";
import type { GenerateDeps } from "../../generate/deps";
import { getCheckpointer, runConfig } from "../../shared/checkpointer";
import { flushTraces, traceConfig } from "../../shared/tracing";
import { buildEditGraph } from "../graph";
import type { EditStateType } from "../state";
import type { EditTarget } from "./target";

// Runs an agent edit (M10): "add a section on streaming".
//
//   const runId = await createEditRun(userId, technologyId);              // a row the page can watch
//   after(() => executeEdit(runId, { instruction, guideId, ...target }))  // research + write
//     -> the run ends up "waiting_user" with a `proposal` event
//   after(() => resumeEdit(runId, "accept" | "reject"))                    // the person decided
//     -> "completed"
//
// Like the generation runner, every ending is a value, never an exception: a failure becomes a
// `failed` event and a failed run with a readable reason.

export type EditInput = EditTarget & {
  instruction: string;
  guideId: string;
  userId: string;
};

export type EditOutcome =
  | { status: "waiting_user"; runId: string }
  | {
      status: "completed";
      runId: string;
      decision: "accept" | "reject" | null;
      /** Set when the accepted section was saved. */
      versionNo: number | null;
    }
  | { status: "failed"; runId: string; reason: string };

type EditGraph = ReturnType<typeof buildEditGraph>;

export type EditRunDeps = {
  store: Pick<
    RunStore,
    "markRunning" | "markWaiting" | "markCompleted" | "markFailed"
  >;
  graph: EditGraph;
  events: GenerateDeps["events"];
};

/** Records a new edit run (status "queued") for the technology and returns its id. */
export async function createEditRun(
  userId: string,
  technologyId: string,
  db = createServiceClient(),
): Promise<string> {
  const { data, error } = await db
    .from("runs")
    .insert({
      type: "edit",
      status: "queued",
      user_id: userId,
      technology_id: technologyId,
    })
    .select("id")
    .single();
  if (error) throw new Error(`Could not create the run: ${error.message}`);
  return data.id;
}

export function executeEdit(
  runId: string,
  input: EditInput,
  deps?: EditRunDeps,
): Promise<EditOutcome> {
  return drive(
    runId,
    {
      runId,
      instruction: input.instruction,
      targetGuideId: input.guideId,
      userId: input.userId,
      technology: input.technology,
      existing: input.existing,
    },
    deps,
  );
}

/** Gives the person's answer to the waiting proposal. */
export function resumeEdit(
  runId: string,
  decision: "accept" | "reject",
  deps?: EditRunDeps,
): Promise<EditOutcome> {
  return drive(runId, new Command({ resume: { decision } }), deps);
}

async function drive(
  runId: string,
  input: unknown,
  given?: EditRunDeps,
): Promise<EditOutcome> {
  let deps: EditRunDeps;
  try {
    deps = given ?? (await realEditDeps());
  } catch (error) {
    return fail(runId, error, undefined);
  }

  const config = { ...runConfig(runId), ...traceConfig("edit", { runId }) };
  try {
    await deps.store.markRunning(runId);
    const updates = await deps.graph.stream(input as never, {
      ...config,
      streamMode: "updates",
    });
    for await (const update of updates) void update; // the nodes emit the progress events

    const snapshot = await deps.graph.getState(runConfig(runId));
    const values = snapshot.values as EditStateType;
    const budget = values.budget ?? null;
    if (snapshot.tasks.some((task) => task.interrupts.length > 0)) {
      await deps.store.markWaiting(runId, budget);
      await flushTraces();
      return { status: "waiting_user", runId };
    }
    await deps.store.markCompleted(runId, budget);
    await flushTraces();
    return {
      status: "completed",
      runId,
      decision: values.decision,
      versionNo: values.savedVersionNo,
    };
  } catch (error) {
    return fail(runId, error, deps);
  }
}

async function fail(
  runId: string,
  error: unknown,
  deps: EditRunDeps | undefined,
): Promise<EditOutcome> {
  const reason = describeFailure(error);
  const store = deps?.store ?? new SupabaseRunStore(createServiceClient());
  try {
    await (deps?.events ?? graphDeps.events)(runId).emit({
      type: "failed",
      reason,
    });
    await store.markFailed(runId, reason, null);
  } catch (bookkeeping) {
    console.error("edit run bookkeeping failed:", describeFailure(bookkeeping));
  }
  return { status: "failed", runId, reason };
}

async function realEditDeps(): Promise<EditRunDeps> {
  return {
    store: new SupabaseRunStore(createServiceClient()),
    graph: buildEditGraph(await getCheckpointer(), graphDeps),
    events: graphDeps.events,
  };
}
