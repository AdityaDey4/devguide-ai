import { after } from "next/server";
import { z } from "zod";
import { resumeEdit } from "@/lib/agents/edit/run";
import { Decision } from "@/lib/agents/edit/nodes/propose";
import { claimWaitingRun } from "@/lib/agents/generate/run/answer";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";

// POST /api/runs/<id>/decision  { "decision": "accept" | "reject" }   (M10)
//
// The person's answer to the section the agent proposed. Only the person who asked for the edit
// can answer, and only once: the first answer takes the run out of "waiting_user".
//
//   202 { ok: true }   the run carries on (after the response)
//   400 / 401 / 404 / 409 / 413 / 415 { error }

export const maxDuration = 300;

const Id = z.uuid();
const fail = (error: string, status: number) =>
  Response.json({ error }, { status });

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const runId = Id.safeParse((await context.params).id);
  if (!runId.success) return fail("Not a run id", 400);
  if (!request.headers.get("content-type")?.startsWith("application/json")) {
    return fail("Send the request as application/json", 415);
  }

  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) return fail("Sign in first", 401);

  const text = await request.text();
  if (text.length > 200) return fail("Request too large", 413);
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return fail("Send JSON", 400);
  }
  const body = Decision.safeParse(json);
  if (!body.success)
    return fail('Send {"decision": "accept"} or "reject"', 400);

  // Row Level Security shows an edit run only to the person who started it.
  const { data: run } = await supabase
    .from("runs")
    .select("type, status")
    .eq("id", runId.data)
    .maybeSingle();
  if (!run || run.type !== "edit") return fail("Run not found", 404);
  if (run.status !== "waiting_user") {
    return fail("This edit is not waiting for an answer", 409);
  }

  if (!(await claimWaitingRun(createServiceClient(), runId.data))) {
    return fail("This edit is not waiting for an answer", 409);
  }
  after(() => resumeEdit(runId.data, body.data.decision));
  return Response.json({ ok: true }, { status: 202 });
}
