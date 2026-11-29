/**
 * spend-tier-model.mjs — honour `spend_tier` (config/profile.yml) for the AI
 * runs the web starts.
 *
 * `spend_tier` picks the model that evaluates offers (modes/_shared.md →
 * "Spend Tier (Model Routing)"), and batch/batch-runner.sh resolves it for every
 * headless batch worker. The web spawned its workers with no model at all, so
 * every dashboard run (Score, CV, Explore, assistant, CV ingest, apply) used the
 * CLI's own default — often the most expensive model — whatever tier the user
 * chose.
 *
 * Applied in spawnHeadlessCli(), the single spawn path for those routes, so one
 * resolution covers them all. Only Claude Code has a fixed tier table; for the
 * other CLIs the table names no concrete model, so they are left untouched.
 *
 * The model is carried by ANTHROPIC_MODEL, an environment variable the `claude`
 * CLI reads, so no argv (and none of the fencing claude-invocation.mjs asserts
 * on) changes. Precedence: the model saved on the Config page
 * (model-settings.mjs), then an exported ANTHROPIC_MODEL, then the tier.
 * An explicit choice wins over the tier, the same way `--model` does in
 * batch-runner.sh. The saved choice comes first because the page shows it as
 * the model in use; a settings file that cannot be read throws, like a broken
 * profile does. Batch runs started outside the web do not read the saved choice.
 *
 * Absent key or missing profile → `standard`; an unknown value → `standard`
 * as well (validate-profile reports it). That is the documented resolution in
 * _shared.md, and batch-runner.sh's read_spend_tier does the same
 * (tests/lib/spend-tier-parity.test.mjs runs it to keep the two in step). A
 * profile that cannot be read or parsed is NOT treated as absent: it throws
 * with the file path, so a typo cannot quietly change the model. Every web
 * caller of spawnHeadlessCli() already reports a spawn-time error as the run's
 * error.
 */
import fs from "node:fs";
import * as yaml from "js-yaml";
import { readSavedModel } from "./model-settings.mjs";
import { getProfilePath } from "./core/profile-path.mjs";

/** Tier → model. Keep in sync with modes/_shared.md and batch/batch-runner.sh (spend_tier_to_model). */
export const CLAUDE_TIER_MODELS = Object.freeze({
  economy: "claude-haiku-5-5",
  standard: "claude-sonnet-5-5",
  premium: "claude-opus-5-5",
});

/**
 * @param {string | null} profileText Raw config/profile.yml, or null when absent.
 * @returns {"economy" | "standard" | "premium"}
 * @throws {Error} When the profile is not valid YAML.
 */
export function spendTierFrom(profileText) {
  if (!profileText) return "standard";
  const parsed = yaml.load(profileText);
  const raw = parsed && typeof parsed === "object" ? /** @type {Record<string, unknown>} */ (parsed).spend_tier : undefined;
  const tier = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  return tier === "economy" || tier === "premium" ? tier : "standard";
}

/**
 * What a Claude run uses when no model is saved on the Config page.
 *
 * @param {string} root Data root.
 * @param {NodeJS.ProcessEnv} env
 * @returns {{ source: "env", model: string } | { source: "tier", tier: "economy" | "standard" | "premium", model: string }}
 * @throws {Error} When the profile exists but cannot be read or parsed.
 */
export function defaultClaudeModel(root, env) {
  const exported = env.ANTHROPIC_MODEL?.trim();
  if (exported) return { source: "env", model: exported };
  const file = getProfilePath(root, { env });
  /** @type {"economy" | "standard" | "premium"} */
  let tier;
  try {
    tier = spendTierFrom(fs.readFileSync(file, "utf8"));
  } catch (err) {
    if (/** @type {NodeJS.ErrnoException} */ (err)?.code !== "ENOENT") {
      const message = err instanceof Error ? err.message : "could not read the profile";
      throw new Error(`spend_tier: ${file}: ${message}`);
    }
    tier = "standard";
  }
  return { source: "tier", tier, model: CLAUDE_TIER_MODELS[tier] };
}

/**
 * Spawn options with the model applied for `cliId`: saved choice, then an
 * exported ANTHROPIC_MODEL, then the tier's model.
 *
 * Every web caller spawns Claude with `cwd: careerOpsRoot()`, so the settings
 * and the profile are read from there (the profile honours CAREER_OPS_PROFILE
 * through getProfilePath()).
 *
 * @template {{ cwd?: string | URL, env?: NodeJS.ProcessEnv }} T
 * @param {string} cliId
 * @param {T} options
 * @returns {T}
 * @throws {Error} When the settings or the profile exist but cannot be read or parsed.
 */
export function withSpendTierModel(cliId, options) {
  if (cliId !== "claude") return options;
  const env = options?.env ?? process.env;
  const root = typeof options?.cwd === "string" ? options.cwd : null;
  const saved = root ? readSavedModel(root, "claude") : null;
  if (saved) return { ...options, env: { ...env, ANTHROPIC_MODEL: saved } };
  if (env.ANTHROPIC_MODEL?.trim()) return options;
  if (!root) return options;
  return { ...options, env: { ...env, ANTHROPIC_MODEL: defaultClaudeModel(root, env).model } };
}
