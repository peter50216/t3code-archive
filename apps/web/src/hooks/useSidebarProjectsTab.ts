import * as Schema from "effect/Schema";
import { useLocalStorage, writeLocalStorageValue } from "./useLocalStorage";

const key = "sidebar-projects-tab";
const defaultProjects = true;

export function useSidebarProjectsTab() {
  return useLocalStorage(key, defaultProjects, Schema.Boolean);
}

export function rememberDashboardTab() {
  writeLocalStorageValue(key, true, defaultProjects, Schema.Boolean);
}
