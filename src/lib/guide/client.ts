// Saving an edit from the browser: used by the guide's edit screen.
//
//   const result = await saveGuideEdit(guideId, [{ key: "installation", markdown: "..." }], "Fixed a typo");
//   result -> { ok: true }
//          |  { ok: false, error: "Nothing was changed" }
//
// Only the sections that changed are sent. Browser only: no server code in here.

export type SectionEdit = { key: string; markdown: string };
export type SaveResult = { ok: true } | { ok: false; error: string };

export async function saveGuideEdit(
  guideId: string,
  sections: SectionEdit[],
  note: string,
): Promise<SaveResult> {
  try {
    const response = await fetch(`/api/guides/${guideId}/versions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(note.trim() ? { sections, note } : { sections }),
    });
    if (response.ok) return { ok: true };

    // The route's own messages are written for people ("Nothing was changed") for these codes.
    const body: unknown = await response.json().catch(() => null);
    const message =
      body && typeof body === "object" && "error" in body
        ? String(body.error)
        : null;
    if (response.status === 401) {
      return { ok: false, error: "Sign in again to save your changes." };
    }
    if ((response.status === 400 || response.status === 409) && message) {
      return { ok: false, error: message };
    }
    return { ok: false, error: "Could not save. Please try again." };
  } catch {
    return {
      ok: false,
      error: "Could not reach the server. Check your connection.",
    };
  }
}

// Restoring an older version of the person's own copy: used by the version screen.
//
//   await restoreGuideVersion(guideId, 1) -> { ok: true } | { ok: false, error: "That is already the current version" }
//
// The restore becomes a new version; nothing is deleted. Browser only.
export async function restoreGuideVersion(
  guideId: string,
  versionNo: number,
): Promise<SaveResult> {
  try {
    const response = await fetch(`/api/guides/${guideId}/restore`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ versionNo }),
    });
    if (response.ok) return { ok: true };

    const body: unknown = await response.json().catch(() => null);
    const message =
      body && typeof body === "object" && "error" in body
        ? String(body.error)
        : null;
    if (response.status === 401) {
      return { ok: false, error: "Sign in again to restore." };
    }
    if ((response.status === 400 || response.status === 404) && message) {
      return { ok: false, error: message };
    }
    return { ok: false, error: "Could not restore. Please try again." };
  } catch {
    return {
      ok: false,
      error: "Could not reach the server. Check your connection.",
    };
  }
}

// Asking the agent to add a section, and answering its proposal (M10). Browser only.
//
//   await askAgent(guideId, "add a section on streaming")
//     -> { ok: true, runId }  |  { ok: false, error, runId? }   (runId: one is already running)
//   await decideProposal(runId, "accept") -> { ok: true } | { ok: false, error }

async function errorOf(
  response: Response,
): Promise<{ error: string; runId?: string }> {
  const body: unknown = await response.json().catch(() => null);
  const record =
    body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const runId = typeof record.runId === "string" ? record.runId : undefined;
  if (response.status === 401) {
    return { error: "Sign in again to continue." };
  }
  if (
    [400, 404, 409].includes(response.status) &&
    typeof record.error === "string"
  ) {
    return { error: record.error, runId };
  }
  return { error: "Something went wrong. Please try again." };
}

const NO_SERVER = "Could not reach the server. Check your connection.";

export async function askAgent(
  guideId: string,
  instruction: string,
): Promise<
  { ok: true; runId: string } | { ok: false; error: string; runId?: string }
> {
  try {
    const response = await fetch(`/api/guides/${guideId}/edit`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ instruction }),
    });
    if (response.ok) {
      const body: unknown = await response.json().catch(() => null);
      const runId =
        body && typeof body === "object" && "runId" in body
          ? String(body.runId)
          : "";
      return runId ? { ok: true, runId } : { ok: false, error: NO_SERVER };
    }
    return { ok: false, ...(await errorOf(response)) };
  } catch {
    return { ok: false, error: NO_SERVER };
  }
}

export async function decideProposal(
  runId: string,
  decision: "accept" | "reject",
): Promise<SaveResult> {
  try {
    const response = await fetch(`/api/runs/${runId}/decision`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ decision }),
    });
    if (response.ok) return { ok: true };
    return { ok: false, error: (await errorOf(response)).error };
  } catch {
    return { ok: false, error: NO_SERVER };
  }
}
