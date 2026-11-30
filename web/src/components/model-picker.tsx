"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, RefreshCw } from "lucide-react";
import { hasModelSetting } from "@/lib/model-id.mjs";

type ModelsAnswer = {
  supported: boolean;
  source?: "live" | "built-in" | "codex-cache";
  models?: { id: string; name: string }[];
  liveError?: string;
  saved?: string | null;
  default?: { source: "env" | "tier" | "codex-config"; tier?: string; model: string | null; provider?: string | null };
  error?: string;
};

const CUSTOM = "__custom";
const FIELD =
  "w-full rounded-xl border border-border bg-surface/60 px-4 py-2.5 text-sm outline-none transition-colors focus:border-brand/50 disabled:cursor-not-allowed disabled:opacity-60";

function defaultLabel(d: ModelsAnswer["default"]): string {
  if (!d) return "Default";
  if (d.source === "env") return `Default (ANTHROPIC_MODEL → ${d.model})`;
  if (d.source === "tier") return `Default (spend tier: ${d.tier} → ${d.model})`;
  if (!d.model) return "Default (Codex's own)";
  return `Default (Codex config: ${d.model}${d.provider ? `, ${d.provider}` : ""})`;
}

/** The model Claude Code or Codex runs use. Saved on the server as soon as it is chosen. */
export function ModelPicker({ cliId, cliName }: { cliId: string; cliName: string }) {
  const supported = hasModelSetting(cliId);
  const [data, setData] = useState<ModelsAnswer | null>(null);
  const [error, setError] = useState("");
  const [customText, setCustomText] = useState<string | null>(null); // null = no custom field open
  const [busy, setBusy] = useState(false);
  const [justSaved, setJustSaved] = useState(false);

  const load = useCallback(async (refresh: boolean) => {
    setBusy(true);
    try {
      const r = await fetch(`/api/models?cli=${cliId}${refresh ? "&refresh=1" : ""}`);
      const answer = (await r.json()) as ModelsAnswer;
      if (!r.ok || !answer.supported) throw new Error(answer.error || "Could not load the models.");
      setData(answer);
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load the models.");
    } finally {
      setBusy(false);
    }
  }, [cliId]);

  useEffect(() => {
    if (supported) void load(false);
  }, [supported, load]);

  async function save(model: string | null) {
    setBusy(true);
    setJustSaved(false);
    try {
      const r = await fetch("/api/models", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cli: cliId, model }),
      });
      const answer = (await r.json()) as { saved?: string | null; error?: string };
      if (!r.ok) throw new Error(answer.error || "Could not save the model.");
      setData((d) => (d ? { ...d, saved: answer.saved ?? null } : d));
      setCustomText(null);
      setError("");
      setJustSaved(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save the model.");
    } finally {
      setBusy(false);
    }
  }

  const models = data?.models ?? [];
  const saved = data?.saved ?? null;

  return (
    <div className="pt-4">
      <div className="mb-2 flex items-center justify-between">
        <label htmlFor="claude-model" className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">
          Model
        </label>
        {supported && (
          <button
            type="button"
            onClick={() => void load(true)}
            disabled={busy}
            className="inline-flex items-center gap-1 text-xs text-brand-text hover:underline disabled:opacity-60 max-sm:min-h-[44px]"
          >
            <RefreshCw className="size-3" /> Refresh
          </button>
        )}
      </div>

      {!supported ? (
        <select id="claude-model" disabled className={FIELD}>
          <option>Uses {cliName}&apos;s own default model</option>
        </select>
      ) : (
        <select
          id="claude-model"
          className={FIELD}
          disabled={busy || !data}
          value={customText !== null ? CUSTOM : (saved ?? "")}
          onChange={(e) => {
            setJustSaved(false);
            if (e.target.value === CUSTOM) setCustomText(saved ?? "");
            else void save(e.target.value || null);
          }}
        >
          <option value="">
            {defaultLabel(data?.default)}
          </option>
          {models.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name === m.id ? m.id : `${m.name} (${m.id})`}
            </option>
          ))}
          {saved && !models.some((m) => m.id === saved) && <option value={saved}>{saved}</option>}
          <option value={CUSTOM}>Custom…</option>
        </select>
      )}

      {supported && customText !== null && (
        <form
          className="mt-2 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void save(customText.trim());
          }}
        >
          <input
            value={customText}
            onChange={(e) => setCustomText(e.target.value)}
            placeholder={cliId === "claude" ? "claude-…" : "model id"}
            aria-label="Custom model id"
            autoComplete="off"
            spellCheck={false}
            className={`${FIELD} font-mono`}
          />
          <button type="submit" disabled={busy || !customText.trim()} className="shrink-0 rounded-full bg-brand px-4 py-2 text-sm font-medium text-brand-foreground disabled:opacity-60">
            Use
          </button>
          <button type="button" onClick={() => setCustomText(null)} className="shrink-0 px-2 text-xs text-muted hover:underline">
            Cancel
          </button>
        </form>
      )}

      {error && (
        <p role="alert" className="mt-2 text-xs text-red-400">
          {error}
        </p>
      )}
      {supported && data && (
        <p className="mt-2 text-[11px] leading-relaxed text-faint" aria-live="polite">
          {justSaved && (
            <span className="mr-1 inline-flex items-center gap-0.5 text-emerald-400">
              <Check className="size-3" /> Saved.
            </span>
          )}
          {data.source === "live"
            ? `Model list: live from ${cliId === "claude" ? "Anthropic" : "OpenAI"}.`
            : data.source === "codex-cache"
              ? `Model list: from Codex's own list on this computer${data.liveError ? ` (couldn't poll live: ${data.liveError})` : ""}. AI search skips your Codex config.`
            : cliId === "codex"
              ? `Model list: built-in, from codex-cli 0.172.0 (29 Nov 2026), because Codex's own list wasn't found on this computer. Couldn't poll live${data.liveError ? ` (${data.liveError})` : ""}. Use Custom… for a model not shown. AI search skips your Codex config.`
            : `Model list: built-in. Couldn't poll live${data.liveError ? ` (${data.liveError})` : ""}, showing known models.`}
        </p>
      )}
    </div>
  );
}
