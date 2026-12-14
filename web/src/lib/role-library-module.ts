import { pathToFileURL } from "node:url";
import { rootScript } from "@/lib/career-ops";

/**
 * The engine's role-library module, loaded from the checkout at runtime.
 *
 * Same reason as `coreModule()` in `cv-studio/server.ts`: the format and the
 * matcher are the engine's, and a web copy would be a second definition that
 * drifts. The path is resolved per request from `rootScript()`, which honours
 * `CAREER_OPS_CODE_ROOT` under a split data root.
 *
 * Shared by the CV Studio panel route and the settings route, so the shape a
 * task is validated against and the shape the panel ranks are one definition.
 */

export type LibraryRole = {
  key: string;
  library: string;
  authored: string;
  id: number;
  title: string;
  seniority: string;
  domain: string;
  situation?: string;
  task?: string;
  action?: string;
  result?: string;
  bullet: string;
  skills: string[];
  provenance: string;
};

export type LibraryMeta = {
  file: string;
  name: string;
  version: string;
  count: number;
  authored: string;
  notes: string[];
};

export type LoadedLibrary = {
  libraries: LibraryMeta[];
  roles: LibraryRole[];
  errors: string[];
};

export type RoleLibraryModule = {
  CANDIDATE_TASKS_FILE: string;
  loadLibraryDirectory: (dir: string) => LoadedLibrary;
  normalizeLibrary: (
    raw: unknown,
    meta?: { source?: string; imported?: string },
  ) => {
    library: null | {
      name: string;
      version: string;
      method: string;
      provenance: string;
      authored: string;
      notes: string[];
      source: string;
      imported: string;
      count: number;
      roles: LibraryRole[];
    };
    errors: string[];
  };
  rankRoles: (
    roles: Array<Record<string, unknown>>,
    options: { keywords?: string[]; limit?: number },
  ) => Array<{ role: LibraryRole; score: number; matched: string[] }>;
  coverageIdeas: (
    roles: Array<Record<string, unknown>>,
    missing: string[],
    options?: { limit?: number },
  ) => Array<{ keyword: string; matches: Array<{ role: LibraryRole }> }>;
};

export async function loadRoleLibraryModule(): Promise<RoleLibraryModule> {
  const file = rootScript("lib/role-library");
  return (await import(/* webpackIgnore: true */ pathToFileURL(file).href)) as RoleLibraryModule;
}
