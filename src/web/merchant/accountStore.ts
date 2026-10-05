import { useEffect, useSyncExternalStore } from "react";
import { BuilderLocalOnly, merchantApi, type Account } from "./api";

/*
  The account as the server last described it, shared by every merchant page: which modes can take payments and
  what keys are saved. One copy, so keys changed in the API keys dialog show everywhere at once.
  undefined: not asked yet. null: asked, and no answer came. "local-only": the builder is not served to this device.
*/
export type AccountState = Account | null | undefined | "local-only";

let state: AccountState;
const listeners = new Set<() => void>();

export function setAccount(next: AccountState) {
  state = next;
  for (const listener of listeners) listener();
}

let asking: Promise<void> | null = null;

/**
  Asks the server again. An answer already held stays if this one fails. Callers that ask at the same moment
  share one request: on a hosted server a first visit's request is what makes the workspace, and two would make two.
*/
export function refreshAccount(): Promise<void> {
  asking ??= ask().finally(() => { asking = null; });
  return asking;
}

function ask(): Promise<void> {
  return merchantApi.getAccount().then(
    setAccount,
    (error) => {
      if (error instanceof BuilderLocalOnly) setAccount("local-only");
      else if (state === undefined) setAccount(null);
    },
  );
}

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

export function useAccountState(): AccountState {
  const current = useSyncExternalStore(subscribe, () => state);
  useEffect(() => { if (state === undefined) void refreshAccount(); }, []);
  return current;
}

/** The account when there is one to read, and undefined otherwise. */
export function useAccount(): Account | undefined {
  const current = useAccountState();
  return current && current !== "local-only" ? current : undefined;
}

/** Whether the account can take a payment in either mode. */
export const hasKeys = (account: Account) => account.modes.test || account.modes.live;
