import type { SaveStatus } from "./saveQueue";

type State = SaveStatus["state"];

/**
 * Whether leaving the builder now would lose something: a change that has not reached the server, or a value
 * that cannot be saved as typed. A deleted checkout has nothing left to lose.
 */
export const unsavedOnLeave = (state: State): boolean => state !== "saved" && state !== "gone";
