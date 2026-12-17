import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { Database } from "../../../supabase/database.types";
import type { TechnologyInfo } from "../../generate/state";
import type { ExistingSection } from "../state";

// What an edit run needs to know about the guide it extends.
//
//   loadEditTarget(db, "<guide id>")
//     -> { technology: { id, name, slug, officialUrl, docsUrl, version }, existing: [{ key, title }, ...] }
//     |  null   no such guide, one you cannot see, or one with no content or no docs address
//
// `db` is the signed-in person's client, so Row Level Security decides what they can see: the
// shared guide and their own copy, never someone else's.

export const EDIT_INSTRUCTION_MIN = 3;
export const EDIT_INSTRUCTION_MAX = 500;

/** The body of POST /api/guides/<id>/edit. */
export const EditInstruction = z.object({
  instruction: z
    .string()
    .trim()
    .min(EDIT_INSTRUCTION_MIN)
    .max(EDIT_INSTRUCTION_MAX),
});

export type EditTarget = {
  technology: TechnologyInfo;
  existing: ExistingSection[];
};

const Titles = z.array(z.object({ key: z.string(), title: z.string() }));

export async function loadEditTarget(
  db: SupabaseClient<Database>,
  guideId: string,
): Promise<EditTarget | null> {
  const { data: guide } = await db
    .from("guides")
    .select("technology_id, current_version_id")
    .eq("id", guideId)
    .maybeSingle();
  if (!guide?.current_version_id) return null;

  const [{ data: technology }, { data: version }] = await Promise.all([
    db
      .from("technologies")
      .select("id, name, slug, official_url, docs_url, latest_version")
      .eq("id", guide.technology_id)
      .maybeSingle(),
    db
      .from("guide_versions")
      .select("sections")
      .eq("id", guide.current_version_id)
      .maybeSingle(),
  ]);
  const sections = Titles.safeParse(version?.sections);
  const docsUrl = technology?.docs_url ?? technology?.official_url;
  if (!technology || !docsUrl || !sections.success) return null;

  return {
    technology: {
      id: technology.id,
      name: technology.name,
      slug: technology.slug,
      officialUrl: technology.official_url ?? docsUrl,
      docsUrl,
      version: technology.latest_version,
    },
    existing: sections.data.map(({ key, title }) => ({ key, title })),
  };
}
