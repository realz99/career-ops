"use client";

import { useEffect, useState } from "react";
import {
  Check,
  Terminal,
  Loader2,
  CircleDashed,
  ExternalLink,
} from "lucide-react";
import { cn } from "@/lib/cn";
import { CadenceSettings } from "@/components/followups/cadence-settings";
import { ModelPicker } from "@/components/model-picker";
import { TemplatesSection } from "@/components/templates/templates-section";
import { persistCliId, readSavedCliId } from "@/lib/saved-cli";
import { keepIfInstalled, pickDefaultInstalled } from "@/lib/cli-pick.mjs";
import { CONFIG_KEY as STORAGE_KEY, writeConfig } from "@/lib/config-events.mjs";

type Cli = {
  id: string;
  name: string;
  run: string;
  url: string;
  installed: boolean;
  path: string | null;
  /** The on/off switch. Absent in a response from an older server → on. */
  enabled?: boolean;
};

type Mode = "cli" | "key" | "manual";

const TOGGLE_FAILED = "Could not change that switch.";

const PROVIDERS = [
  { id: "anthropic", label: "Anthropic (Claude)" },
  { id: "openai", label: "OpenAI" },
  { id: "google", label: "Google (Gemini)" },
  { id: "openrouter", label: "OpenRouter" },
] as const;


export function ConfigForm() {
  const [mode, setMode] = useState<Mode>("cli");
  const [clis, setClis] = useState<Cli[] | null>(null);
  const [cliId, setCliId] = useState<string>("");
  const [togglingCli, setTogglingCli] = useState<string | null>(null);
  const [toggleError, setToggleError] = useState<string | null>(null);
  const [provider, setProvider] = useState("anthropic");
  const [apiKey, setApiKey] = useState("");
  const [logos, setLogos] = useState(true);
  const [saved, setSaved] = useState(false);

  // Load saved prefs
  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const v = JSON.parse(raw);
        // key/manual are not wired yet (nothing reads them) → never restore into
        // those dead panels; only the Installed-CLI path is functional.
        if (v.mode === "cli") setMode("cli");
        if (v.cliId) setCliId(v.cliId);
        if (v.provider) setProvider(v.provider);
        if (typeof v.logos === "boolean") setLogos(v.logos);
      }
    } catch {
      /* ignore */
    }
  }, []);

  // Detect installed CLIs
  useEffect(() => {
    fetch("/api/clis")
      .then((r) => r.json())
      .then((d) => {
        const list: Cli[] = d.clis ?? [];
        setClis(list);
        setCliId((prev) => {
          // A restored id whose CLI is no longer installed must not stick: it
          // would stay selected and save() would write it straight back, so
          // "open Config and click Save config" could never clear it (#4012).
          if (keepIfInstalled(prev, list)) return prev;
          return pickDefaultInstalled(list, typeof d.remembered === "string" ? d.remembered : null) ?? "";
        });
      })
      .catch(() => setClis([]));
  }, []);

  // Persist the highlighted CLI when Config was never saved. Highlight-only
  // looks configured while jobs still read empty localStorage, so whatever is
  // rendered as selected must be written, at ANY installed count. The write
  // lives here and not in the setCliId updater: React runs updaters during
  // render, and the config-changed event it fires makes AssistantConsole set
  // state mid-render.
  useEffect(() => {
    if (clis && cliId && !readSavedCliId()) persistCliId(cliId);
  }, [clis, cliId]);

  // Flip one engine's switch. The server is the source of truth: it returns the
  // refreshed list, so the row renders what was stored rather than what the
  // click hoped for. Disabling the selected engine moves the selection to the
  // next usable one and persists it — a selected-but-off engine would look
  // configured while every run refused it.
  async function handleToggleCli(c: Cli, enabled: boolean) {
    if (togglingCli) return;
    setToggleError(null);
    setTogglingCli(c.id);
    try {
      const res = await fetch("/api/clis", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: c.id, enabled }),
      });
      const data = (await res.json().catch(() => null)) as
        | { clis?: Cli[]; remembered?: unknown; error?: unknown }
        | null;
      if (!res.ok) {
        throw new Error(typeof data?.error === "string" ? data.error : TOGGLE_FAILED);
      }
      if (!Array.isArray(data?.clis)) throw new Error("Could not read the engine list back.");
      setClis(data.clis);
      if (!enabled && cliId === c.id) {
        // Prefer the remembered engine (CAREER_OPS_CLI) over list order: the
        // fallback must not quietly move a Chat On Steroids setup onto whichever
        // engine happens to be installed first.
        const remembered = typeof data.remembered === "string" ? data.remembered : null;
        const fallback = pickDefaultInstalled(data.clis, remembered) ?? "";
        if (fallback) {
          setCliId(fallback);
          persistCliId(fallback);
        }
      }
    } catch (e) {
      setToggleError(e instanceof Error ? e.message : TOGGLE_FAILED);
    } finally {
      setTogglingCli(null);
    }
  }

  function save() {
    // The API key is deliberately NOT persisted: nothing reads it yet (the
    // key/manual panel is unwired) and a secret must never sit in clear-text
    // localStorage. Keys belong in the user's own CLI/provider config.
    writeConfig(localStorage, window, { mode, cliId, provider, logos });
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  }

  const installed = clis?.filter((c) => c.installed) ?? [];

  return (
    <div className="mx-auto max-w-2xl px-6 py-10">
      <h1 className="font-display text-2xl tracking-tight text-landing">Config</h1>
      <p className="mt-1 text-sm text-muted">
        Run career-ops on your own AI, right on your computer. Your CV and data never leave your machine.
      </p>

      {/* Engine mode */}
      <label className="mt-8 mb-2 block text-xs font-semibold uppercase tracking-[0.18em] text-muted">
        AI Engine
      </label>
      <div>
        <ModeCard
          active={mode === "cli"}
          onClick={() => setMode("cli")}
          icon={Terminal}
          title="Use an AI tool you have"
          hint="Recommended"
        />
      </div>

      <div className="mt-6">
        {mode === "cli" && (
          <div>
            <p className="mb-1 text-sm text-muted">
              career-ops uses an AI tool you already have — signed in, your own usage, nothing to paste.
            </p>
            <p className="mb-3 text-xs text-faint">Works with OpenCode, Gemini CLI, Chat On Steroids and more — free ones work great. Switch an engine off to keep it out of runs in this dashboard; Claude Code and Codex start off.</p>
            {clis === null ? (
              <div className="flex items-center gap-2 text-sm text-muted">
                <Loader2 className="size-4 animate-spin" /> Checking what&apos;s on your computer…
              </div>
            ) : installed.length === 0 ? (
              <div className="rounded-xl border border-dashed border-border bg-surface/30 p-4 text-sm text-muted">
                No AI tool yet? Free options like <span className="text-foreground">OpenCode</span> with Qwen or GLM work great.{" "}
                <a href="https://career-ops.org/docs/free-ai-engine" target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-brand-text hover:underline">
                  Get one free <ExternalLink className="size-3" />
                </a>
              </div>
            ) : (
              <div className="space-y-2">
                {clis.map((c) => {
                  const selected = c.id === cliId;
                  const enabled = c.enabled !== false;
                  const rowClassName = cn(
                    "flex items-center gap-2 rounded-xl border px-4 py-3 text-sm transition-colors",
                    selected
                      ? "border-brand/50 bg-brand-soft"
                      : c.installed && enabled
                        ? "border-border bg-surface/50"
                        : "border-border/60 bg-surface/20",
                  );
                  // role="switch": the row's other control selects the engine,
                  // this one decides whether it may run at all. An engine that
                  // is not installed cannot be switched on (the row offers
                  // Install instead), so its knob stays off and disabled rather
                  // than claiming availability a run would not get.
                  const toggle = (
                    <button
                      type="button"
                      role="switch"
                      aria-checked={c.installed && enabled}
                      aria-label={`${c.name} engine`}
                      title={
                        !c.installed
                          ? `Install ${c.name} to use it.`
                          : enabled
                            ? "On — career-ops may run on it. Click to switch off."
                            : "Off — kept out of runs. Click to switch on."
                      }
                      disabled={!c.installed || togglingCli === c.id}
                      onClick={() => handleToggleCli(c, !enabled)}
                      className={cn(
                        "relative ml-1 inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors",
                        "before:absolute before:-inset-x-1.5 before:-inset-y-3 before:content-['']",
                        c.installed && enabled ? "border-brand/60 bg-brand/80" : "border-border bg-surface",
                        c.installed ? "cursor-pointer" : "cursor-not-allowed opacity-60",
                        togglingCli === c.id && "cursor-wait opacity-50",
                      )}
                    >
                      <span
                        className={cn(
                          "pointer-events-none block size-3.5 rounded-full transition-transform",
                          c.installed && enabled
                            ? "translate-x-[18px] bg-white shadow-sm"
                            : "translate-x-[3px] bg-muted/70",
                        )}
                      />
                    </button>
                  );

                  if (c.installed) {
                    return (
                      <div key={c.id} className={rowClassName}>
                        <button
                          type="button"
                          onClick={() => setCliId(c.id)}
                          disabled={!enabled}
                          aria-pressed={selected}
                          className={cn(
                            "flex min-w-0 flex-1 items-center gap-3 text-left",
                            enabled ? "cursor-pointer" : "cursor-not-allowed",
                          )}
                        >
                          <Check className={cn("size-4 shrink-0", enabled ? "text-emerald-400" : "text-faint")} />
                          <span className="flex min-w-0 flex-1 items-center gap-2">
                            <span
                              className={cn(
                                "font-medium",
                                selected ? "text-foreground" : enabled ? "" : "text-muted",
                              )}
                            >
                              {c.name}
                            </span>
                            <span className="font-mono text-xs text-faint">{c.run}</span>
                          </span>
                          <span className="hidden max-w-[40%] shrink-0 truncate text-xs text-faint sm:block">
                            {c.path}
                          </span>
                        </button>
                        {toggle}
                      </div>
                    );
                  }

                  return (
                    <div key={c.id} className={rowClassName}>
                      <CircleDashed className="size-4 shrink-0 text-faint" />
                      <button
                        type="button"
                        disabled
                        className="flex flex-1 items-center gap-2 text-left max-sm:min-h-[44px] cursor-default"
                      >
                        <span className="font-medium text-muted">
                          {c.name}
                        </span>
                        <span className="font-mono text-xs text-faint">{c.run}</span>
                      </button>
                      <a
                        href={c.url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex shrink-0 items-center justify-center gap-1 text-xs text-brand-text hover:underline max-sm:min-h-[44px]"
                      >
                        Install <ExternalLink className="size-3" />
                      </a>
                      {toggle}
                    </div>
                  );
                })}
                {toggleError && (
                  <p role="alert" className="text-xs text-red-700 dark:text-red-400">
                    {toggleError}
                  </p>
                )}
                {installed.length > 0 && installed.every((c) => c.enabled === false) && (
                  <p className="rounded-xl border border-dashed border-border bg-surface/30 p-4 text-xs text-muted">
                    Every installed engine is switched off — career-ops needs one on. Flip a switch above to
                    start running.
                  </p>
                )}
                {installed.length === 0 && (
                  <p className="rounded-xl border border-dashed border-border bg-surface/30 p-4 text-xs text-muted">
                    No supported CLI found on your PATH. Install one (e.g. OpenCode, Gemini CLI, Qwen CLI) to get started.
                  </p>
                )}
                <p className="mt-2 text-[11px] leading-relaxed text-faint">
                  Other CLIs work for the core flows with reduced features.
                </p>
                {cliId && <ModelPicker key={cliId} cliId={cliId} cliName={clis.find((c) => c.id === cliId)?.name ?? cliId} />}
              </div>
            )}
          </div>
        )}

        {mode === "key" && (
          <div className="space-y-5">
            <div>
              <label className="mb-2 block text-xs font-semibold uppercase tracking-[0.18em] text-muted">
                Provider
              </label>
              <div className="grid gap-2 sm:grid-cols-2">
                {PROVIDERS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setProvider(p.id)}
                    className={cn(
                      "rounded-xl border px-4 py-2.5 text-left text-sm transition-colors",
                      provider === p.id
                        ? "border-brand/50 bg-brand-soft text-foreground"
                        : "border-border bg-surface/50 text-muted hover:bg-surface-hover hover:text-foreground",
                    )}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold uppercase tracking-[0.18em] text-muted">
                Paste an AI key
              </label>
              <p className="mb-2 text-xs text-faint">Bring a key from OpenAI, Anthropic, and others.</p>
              <input
                type="password"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder="sk-…"
                autoComplete="off"
                className="w-full rounded-xl border border-border bg-surface/60 px-4 py-2.5 font-mono text-sm outline-none transition-colors placeholder:text-faint focus:border-brand/50"
              />
              <p className="mt-2 text-xs text-faint">
                Stored only in this browser — never sent anywhere but your chosen provider.
              </p>
            </div>
          </div>
        )}

        {mode === "manual" && (
          <div className="rounded-xl border border-dashed border-border bg-surface/30 p-4 text-sm text-muted">
            The easiest way in — no keys, nothing to set up. On the roadmap.
          </div>
        )}
      </div>

      {/* Appearance / privacy */}
      <label className="mt-8 mb-2 block text-xs font-semibold uppercase tracking-[0.18em] text-muted">
        Appearance
      </label>
      <button
        type="button"
        onClick={() => setLogos((v) => !v)}
        className="flex w-full items-center justify-between gap-4 rounded-xl border border-border bg-surface/50 px-4 py-3 text-left transition-colors hover:bg-surface-hover"
      >
        <span className="min-w-0">
          <span className="block text-sm font-medium text-foreground">Company logos</span>
          <span className="mt-0.5 block text-xs text-faint">
            Show each company&apos;s real logo. Fetched once through your local server and cached on
            disk — only the employer domain is sent to a third party. Off = colored monograms only.
          </span>
        </span>
        <span
          className={cn(
            "relative h-6 w-11 shrink-0 rounded-full transition-colors",
            logos ? "bg-brand" : "bg-surface-hover",
          )}
        >
          <span
            className={cn(
              "absolute top-0.5 size-5 rounded-full bg-white shadow transition-transform",
              logos ? "translate-x-[1.375rem]" : "translate-x-0.5",
            )}
          />
        </span>
      </button>

      <CadenceSettings />

      <TemplatesSection kind="cv" />

      <TemplatesSection kind="cover" />

      <div className="mt-8 flex items-center gap-3">
        <button
          type="button"
          onClick={save}
          className="inline-flex items-center justify-center gap-2 rounded-full bg-brand px-5 py-2 text-sm font-medium text-brand-foreground transition-colors hover:bg-brand-200 max-sm:min-h-[44px]"
        >
          {saved ? <Check className="size-4" /> : null}
          {saved ? "Saved" : "Save config"}
        </button>
        <span className="text-xs text-faint">Local-first · on our roadmap</span>
      </div>
    </div>
  );
}

function ModeCard({
  active,
  onClick,
  icon: Icon,
  title,
  hint,
  disabled,
}: {
  active: boolean;
  onClick: () => void;
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  hint: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={disabled ? undefined : onClick}
      disabled={disabled}
      className={cn(
        "flex flex-col gap-1.5 rounded-xl border px-4 py-3 text-left transition-colors",
        disabled
          ? "cursor-not-allowed border-border bg-surface/30 opacity-55"
          : active
            ? "border-brand/50 bg-brand-soft"
            : "border-border bg-surface/50 hover:bg-surface-hover",
      )}
    >
      <Icon className={cn("size-4", active && !disabled ? "text-brand-text" : "text-muted")} />
      <span className="text-sm font-medium text-foreground">{title}</span>
      <span className="text-xs text-faint">{hint}</span>
    </button>
  );
}
