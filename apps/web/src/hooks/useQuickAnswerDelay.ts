import * as Schema from "effect/Schema";
import { readLocalStorageValue, useLocalStorage } from "./useLocalStorage";

const KEY = "t3code.quickAnswerDelay";
export const QUICK_ANSWER_DELAYS = [0, 3, 5] as const;
const Delay = Schema.Literals(QUICK_ANSWER_DELAYS);
export const DEFAULT_QUICK_ANSWER_DELAY = 3;

export function useQuickAnswerDelay() {
  return useLocalStorage(KEY, DEFAULT_QUICK_ANSWER_DELAY, Delay);
}

export function readQuickAnswerDelay() {
  return readLocalStorageValue(KEY, DEFAULT_QUICK_ANSWER_DELAY, Delay);
}
