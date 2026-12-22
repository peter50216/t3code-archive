import type { OrchestrationV2ThreadShell } from "@t3tools/contracts";

export function standaloneThreadTitle(
  thread: Pick<OrchestrationV2ThreadShell, "title" | "projectChat">,
  projectTitle: string | null | undefined,
): string {
  const name = projectTitle?.trim();
  if (!thread.projectChat || !name || thread.title.includes(name)) return thread.title;
  return `${name} · ${thread.title}`;
}

export function projectChatBreadcrumb(title: string, projectTitle: string): string {
  const prefix = `${projectTitle.trim()} · `;
  return title.startsWith(prefix) ? title.slice(prefix.length) || title : title;
}
