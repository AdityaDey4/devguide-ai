import { addSection } from "../../guide/edit/addSection";
import { createServiceClient } from "../../supabase/service";
import { realDeps as generateDeps } from "../generate/realDeps";
import type { EditDeps } from "./deps";

export const realEditDeps: EditDeps = {
  ...generateDeps,
  addSection: (input) => addSection(createServiceClient(), input),
};
