import { AsyncLocalStorage } from "node:async_hooks";
export const requestWork = new AsyncLocalStorage();
export function markEmailQueued() {
  const work = requestWork.getStore();
  if (work) work.emailQueued = true;
}
