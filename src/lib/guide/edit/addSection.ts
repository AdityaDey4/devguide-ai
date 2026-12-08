import type { GuideSection } from "../../agents/generate/guide/saveGuide";
import type { ServiceClient } from "../../supabase/service";
import { Sections } from "../load";
import { addVersion } from "../versions";
import { createFork, findFork } from "./fork";
import { indexCopy, realIndexDeps, type IndexDeps } from "./indexCopy";

// Adds a section the agent wrote, after the person accepted it, as a new version (docs/05 M10).
//
//   addSection(db, { guideId, userId, section: { key: "streaming", title: "Streaming", ... } })
//     -> { ok: true, guideId: "<their copy>", versionId, versionNo: 3, key: "streaming" }
//     |  { ok: false, error: "There is no such guide" }
//
// The same rules as saving an edit by hand (saveEdit, M8): the shared guide is never changed, the
// first change makes the person's own copy (version 1 = the shared text), the section goes into
// the newest version of their copy, and the copy is then made searchable for the chat (M6). The
// new section goes before "Next steps and key links" when the guide has it (that one is meant to
// end the guide), otherwise at the end. If the guide gained a section with the same key while the
// person was deciding, the new one gets "-2", "-3"...
//
// Server only: `db` is the service-role client and the caller knows who the person is.

export type AddSectionInput = {
  guideId: string;
  userId: string;
  section: GuideSection;
};

export type AddSectionResult =
  | {
      ok: true;
      guideId: string;
      versionId: string;
      versionNo: number;
      key: string;
    }
  | { ok: false; error: string };

const COLUMNS = "id, technology_id, owner_id, status, current_version_id";
const LAST_SECTION = "next-steps";

export async function addSection(
  db: ServiceClient,
  input: AddSectionInput,
  deps: IndexDeps = realIndexDeps,
): Promise<AddSectionResult> {
  const { data: guide, error } = await db
    .from("guides")
    .select(COLUMNS)
    .eq("id", input.guideId)
    .maybeSingle();
  if (error) throw new Error(`Could not read the guide: ${error.message}`);
  if (!guide || (guide.owner_id !== null && guide.owner_id !== input.userId)) {
    return { ok: false, error: "There is no such guide" };
  }

  const mine =
    guide.owner_id === null
      ? await findFork(db, guide.technology_id, input.userId)
      : guide;
  const base = mine?.current_version_id ? mine : guide;
  const current = await sectionsOf(db, base.current_version_id);
  if (!current) return { ok: false, error: "This guide has no text to add to" };

  const section = {
    ...input.section,
    key: freeKey(input.section.key, current),
  };
  const sections = insert(current, section);

  const copyId = mine?.current_version_id
    ? mine.id
    : await createFork(db, guide, input.userId, current);
  const saved = await addVersion(db, {
    guideId: copyId,
    sections,
    authorType: "agent",
    authorId: null,
    changeNote: `Added “${section.title}” (asked of the agent)`.slice(0, 200),
  });
  await indexCopy(db, deps, guide.technology_id, copyId, sections);

  return { ok: true, guideId: copyId, ...saved, key: section.key };
}

/** The new section, placed before the closing "Next steps" section if there is one. */
export function insert(
  sections: GuideSection[],
  section: GuideSection,
): GuideSection[] {
  const last = sections.findIndex((s) => s.key === LAST_SECTION);
  if (last === -1) return [...sections, section];
  return [...sections.slice(0, last), section, ...sections.slice(last)];
}

export function freeKey(key: string, sections: GuideSection[]): string {
  const taken = new Set(sections.map((s) => s.key));
  let free = key;
  for (let n = 2; taken.has(free); n++) free = `${key}-${n}`;
  return free;
}

async function sectionsOf(db: ServiceClient, versionId: string | null) {
  if (!versionId) return null;
  const { data } = await db
    .from("guide_versions")
    .select("sections")
    .eq("id", versionId)
    .maybeSingle();
  const parsed = Sections.safeParse(data?.sections);
  return parsed.success ? parsed.data : null;
}
