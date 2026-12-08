import { after } from "next/server";
import { z } from "zod";
import { createEditRun, executeEdit } from "@/lib/agents/edit/run";
import { EditInstruction, loadEditTarget } from "@/lib/agents/edit/run/target";
import { createClient } from "@/lib/supabase/server";

// POST /api/guides/<id>/edit  { "instruction": "add a section on streaming" }   (SRS FR-EDIT, M10)
//
// Asks the agent to research and write ONE new section for the guide. Nothing is saved until the
// person accepts the proposal (POST /api/runs/<runId>/decision); then it goes into their own copy.
//
//   202 { runId }      the agent is working; watch GET /api/runs/<runId>/events
//   400 / 401 / 404 / 413 / 415 { error }
//   409 { error, runId }   the person already has an edit running for this technology
//
// Rate limits (20 agent edits a day, BR-3) come with M11.

export const maxDuration = 300;

const MAX_BODY_CHARS = 2_000;
const Id = z.uuid();
const ACTIVE = ["queued", "running", "waiting_user"];

const fail = (error: string, status: number, extra?: object) =>
  Response.json({ error, ...extra }, { status });

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const guideId = Id.safeParse((await context.params).id);
  if (!guideId.success) return fail("Not a guide id", 400);
  if (!request.headers.get("content-type")?.startsWith("application/json")) {
    return fail("Send the request as application/json", 415);
  }

  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  const user = data.user;
  if (!user) return fail("Sign in first", 401);

  const text = await request.text();
  if (text.length > MAX_BODY_CHARS) return fail("Request too large", 413);
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return fail("Send JSON", 400);
  }
  const body = EditInstruction.safeParse(json);
  if (!body.success) {
    return fail("Describe the section to add (3 to 500 characters)", 400);
  }

  // Row Level Security: only the shared guide and the person's own copy can be found.
  const target = await loadEditTarget(supabase, guideId.data);
  if (!target) return fail("There is no such guide", 404);

  const { data: active } = await supabase
    .from("runs")
    .select("id")
    .eq("type", "edit")
    .eq("user_id", user.id)
    .eq("technology_id", target.technology.id)
    .in("status", ACTIVE)
    .limit(1)
    .maybeSingle();
  if (active) {
    return fail("You already have an edit in progress for this guide", 409, {
      runId: active.id,
    });
  }

  const runId = await createEditRun(user.id, target.technology.id);
  after(() =>
    executeEdit(runId, {
      ...target,
      guideId: guideId.data,
      userId: user.id,
      instruction: body.data.instruction,
    }),
  );
  return Response.json({ runId }, { status: 202 });
}
