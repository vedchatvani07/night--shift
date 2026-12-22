import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export function defaultState() {
  return {
    startedAt: new Date().toISOString(),
    lastRunAt: null,
    issues: {},
    checkpoints: {}
  };
}

export class StateStore {
  constructor(stateFile = join("state", "night-shift-state.json")) {
    this.stateFile = stateFile;
    mkdirSync(dirname(this.stateFile), { recursive: true });
  }

  load() {
    if (!existsSync(this.stateFile)) {
      return defaultState();
    }
    const raw = readFileSync(this.stateFile, "utf8");
    const parsed = JSON.parse(raw);
    return {
      ...defaultState(),
      ...parsed,
      issues: parsed.issues ?? {},
      checkpoints: parsed.checkpoints ?? {}
    };
  }

  save(state) {
    mkdirSync(dirname(this.stateFile), { recursive: true });
    const tmp = `${this.stateFile}.tmp`;
    writeFileSync(tmp, JSON.stringify(state, null, 2), "utf8");
    renameSync(tmp, this.stateFile);
  }

  updateIssue(state, issueKey, patch) {
    const existing = state.issues[issueKey] ?? {
      issueKey,
      status: "pending",
      currentStep: null,
      branch: null,
      prNumber: null,
      prUrl: null,
      lastError: null
    };
    state.issues[issueKey] = {
      ...existing,
      ...patch,
      updatedAt: new Date().toISOString()
    };
    this.save(state);
    return state.issues[issueKey];
  }

  saveCheckpoint(state, issueKey, checkpoint) {
    state.checkpoints[issueKey] = checkpoint;
    this.save(state);
  }

  clearCheckpoint(state, issueKey) {
    delete state.checkpoints[issueKey];
    this.save(state);
  }

  isIssueFinished(state, issueKey) {
    const rec = state.issues[issueKey];
    if (!rec) return false;
    return rec.status === "fixed" || rec.status === "failed" || rec.status === "needs_me";
  }
}
