import type { SaveStatus } from "./saveQueue";

type State = SaveStatus["state"];

/**
 * Whether leaving the builder now would lose something: a change that has not reached the server, or a value
 * that cannot be saved as typed. A deleted checkout has nothing left to lose.
 */
export const unsavedOnLeave = (state: State): boolean => state !== "saved" && state !== "gone";

/**
 * Why the link cannot be handed out right now, in words for the merchant, or null when it can. The link is
 * only offered when what is on screen has been saved: otherwise it would open the checkout as it was before.
 */
export function linkProblem(state: State): string | null {
  switch (state) {
    case "saved":
      return null;
    case "invalid":
      return "Fix the highlighted fields first. The link will open the checkout as it was last saved until you do.";
    case "gone":
      return "This checkout was deleted, so its link no longer works.";
    case "offline":
      return "Your latest changes haven't saved because the connection dropped. The link will be ready once they have.";
    case "error":
    case "saving":
    case "unsaved":
      return "Your latest changes haven't saved yet. The link will be ready once they have.";
  }
}

/** The parts of the builder a value can be edited in: the name in the top bar, or one of the editor's sections. */
export type Place = "name" | "charge" | "fields" | "content" | "branding" | "payment" | "after";

const PLACES: Record<string, Place> = {
  name: "name", charge: "charge", fields: "fields", content: "content", branding: "branding",
  customer: "payment", surcharge: "payment", wallets: "payment", redirects: "after", receipt: "after", manage: "after",
};

/** Where the field behind a validation error is edited, from the error's path: "charge.items.0.name" is in "charge". */
export const placeOfError = (path: string): Place => PLACES[path.split(".")[0]!] ?? "charge";
