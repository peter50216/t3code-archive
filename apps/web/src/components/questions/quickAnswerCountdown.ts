import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { Atom, type AtomRegistry } from "effect/reactivity";
import { serverEnvironment } from "../../state/server";

export type QuickAnswerCountdown = {
  seconds: number;
  delay: number;
  deadline: number;
  cancel: () => void;
};

export const quickAnswerCountdown = Atom.family((_draftKey: string) =>
  Atom.make<QuickAnswerCountdown | null>(null),
);

export function startQuickAnswerCountdown(
  registry: AtomRegistry.AtomRegistry,
  key: string,
  request: {
    environmentId: EnvironmentId;
    threadId: ThreadId;
    requestId: string;
    revision: number | undefined;
  },
  delay: number,
  submit: () => void,
) {
  const atom = quickAnswerCountdown(key);
  registry.get(atom)?.cancel();
  // Keep the countdown and the server subscription alive when the user leaves the thread.
  const release = registry.mount(atom);
  const questions = serverEnvironment.questionsLive({
    environmentId: request.environmentId,
    input: {},
  });
  const deadline = Date.now() + delay * 1000;
  let timer: ReturnType<typeof setTimeout>;
  const cancel = () => {
    clearTimeout(timer);
    unsubscribe();
    registry.set(atom, null);
    release();
  };
  const stillOpen = () => {
    const result = registry.get(questions);
    return (
      result._tag !== "Success" ||
      result.value.questions.some(
        (item) =>
          item.threadId === request.threadId &&
          item.requestId === request.requestId &&
          item.revision === request.revision,
      )
    );
  };
  const unsubscribe = registry.subscribe(questions, () => {
    if (!stillOpen()) cancel();
  });
  const tick = () => {
    if (!stillOpen()) return cancel();
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      cancel();
      submit();
      return;
    }
    const seconds = Math.ceil(remaining / 1000);
    registry.set(atom, { seconds, delay, deadline, cancel });
    timer = setTimeout(tick, remaining - (seconds - 1) * 1000);
  };
  tick();
}
