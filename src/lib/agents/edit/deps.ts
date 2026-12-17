import type { GenerateDeps } from "../generate/deps";
import type {
  AddSectionInput,
  AddSectionResult,
} from "../../guide/edit/addSection";

/** What the edit graph needs: the generation's deps, plus saving the accepted section. */
export type EditDeps = GenerateDeps & {
  addSection: (input: AddSectionInput) => Promise<AddSectionResult>;
};
