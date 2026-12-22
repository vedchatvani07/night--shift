import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { StateStore } from "../src/state.mjs";
import { Logger } from "../src/logger.mjs";
import { withRateLimitRetry } from "../src/rate-limit.mjs";
import { runIssueWorkflow, writeMorningReport } from "../src/agents.mjs";
import { runTick } from "../src/runner.mjs";

function makeTempDir() {
  return mkdtempSync(join(tmpdir(), "night-shift-test-"));
}

test("rate-limit / quota / billing error saves state, logs 'limit reached, waiting', backs off 2,5,15,30,30m, and retries same step", async () => {
  const dir = makeTempDir();
  try {
    const logger = new Logger({ runsDir: join(dir, "runs"), filename: "test.log" });
    let savedCount = 0;
    const sleeps = [];
    let attempts = 0;

    const result = await withRateLimitRetry(
      async () => {
        attempts += 1;
        if (attempts <= 5) {
          const err = new Error(attempts === 5 ? "billing quota exceeded" : "HTTP 429 rate limit");
          if (attempts < 5) err.status = 429;
          throw err;
        }
        return "ok";
      },
      {
        saveState: () => {
          savedCount += 1;
        },
        logger,
        sleep: async (ms) => {
          sleeps.push(ms / 60000);
        }
      }
    );

    assert.equal(result, "ok");
    assert.equal(attempts, 6);
    assert.equal(savedCount, 5);
    assert.deepEqual(sleeps, [2, 5, 15, 30, 30]);

    const logText = readFileSync(logger.logFile, "utf8");
    assert.match(logText, /limit reached, waiting/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("restart resumes from saved checkpoint without repeating finished work or opening a duplicate PR", async () => {
  const dir = makeTempDir();
  try {
    const stateFile = join(dir, "state.json");
    const logger = new Logger({ runsDir: join(dir, "runs"), filename: "resume.log" });
    const stateStore = new StateStore(stateFile);
    let state = stateStore.load();

    const calls = { prepare: 0, apply: 0, openPr: 0, tests: 0, merge: 0 };

    const deps = {
      sonar: {
        isIssueStillOpen: async () => true,
        waitForPrQualityGate: async () => ({ passed: true, status: "OK" })
      },
      gh: {
        pullMain: async () => {
          calls.prepare += 1;
        },
        createOrCheckoutBranch: async () => {},
        hasChanges: async () => true,
        commitAndPush: async () => {},
        openPr: async () => {
          calls.openPr += 1;
          return { prNumber: 42, prUrl: "https://github.com/vedchatvani07/night-shift-target/pull/42" };
        },
        runTests: async () => {
          calls.tests += 1;
          return true;
        },
        mergePr: async () => {
          calls.merge += 1;
        }
      },
      tirionRunner: async () => {
        calls.apply += 1;
      }
    };

    const config = {
      sonarUrl: "https://sonarcloud.io",
      sonarToken: "test-token",
      sonarProjectKey: "vedchatvani07_night-shift-target",
      targetRepo: dir,
      testCommand: "npm test"
    };
    const issue = { key: "AX-101", message: "Fix unused var", component: "src/app.js", line: 10 };

    // First run: let it run completely to get the checkpoint structure
    await runIssueWorkflow({ issue, config, stateStore, state, logger, sleep: async () => {}, deps });
    assert.equal(calls.prepare, 1);
    assert.equal(calls.apply, 1);
    assert.equal(calls.openPr, 1);
    assert.equal(calls.merge, 1);
    assert.equal(stateStore.load().issues["AX-101"].status, "fixed");

    // Get the actual saved checkpoint from the first run
    state = stateStore.load();
    const savedCheckpoint = state.checkpoints["AX-101"];
    assert.ok(savedCheckpoint, "Checkpoint should be saved after first run");
    
    // Now create a MID-WORKFLOW checkpoint (after fixer_pr, before verifier_check)
    // by modifying the saved checkpoint to simulate a crash before verifier_check
    const midWorkflowCheckpoint = { ...savedCheckpoint };
    midWorkflowCheckpoint.superstep = 3; // after fixer_pr
    midWorkflowCheckpoint.completedNodeIds = ["input", "fixer_prepare", "fixer_apply", "fixer_pr"];
    midWorkflowCheckpoint.scheduledNodeIds = ["input", "fixer_prepare", "fixer_apply", "fixer_pr"];
    midWorkflowCheckpoint.matchedEdgeIds = savedCheckpoint.matchedEdgeIds.filter(e => 
      !e.startsWith("verifier_check") && !e.startsWith("final")
    );
    midWorkflowCheckpoint.nextNodeIds = ["verifier_check"];
    midWorkflowCheckpoint.state = {
      ...savedCheckpoint.state,
      nodes: {
        input: {},
        fixer_prepare: savedCheckpoint.state.nodes.fixer_prepare,
        fixer_apply: savedCheckpoint.state.nodes.fixer_apply,
        fixer_pr: savedCheckpoint.state.nodes.fixer_pr
      },
      steps: savedCheckpoint.state.steps.filter(s => 
        ["input", "fixer_prepare", "fixer_apply", "fixer_pr"].includes(s.nodeId)
      )
    };
    
    stateStore.saveCheckpoint(state, "AX-101", midWorkflowCheckpoint);
    state.issues["AX-101"].status = "in_progress";
    stateStore.save(state);

    calls.prepare = 0;
    calls.apply = 0;
    calls.openPr = 0;
    calls.tests = 0;
    calls.merge = 0;

    // Resume from the mid-workflow checkpoint
    await runIssueWorkflow({ issue, config, stateStore, state, logger, sleep: async () => {}, deps });
    
    // On resume, only verifier_check should run (prepare, apply, pr should NOT run again)
    assert.equal(calls.prepare, 0, "prepare should not run again after resume");
    assert.equal(calls.apply, 0, "apply should not run again after resume");
    assert.equal(calls.openPr, 0, "openPr should not run again after resume");
    assert.equal(calls.tests, 1, "tests should run on resume");
    assert.equal(calls.merge, 1, "merge should run on resume");
    assert.equal(stateStore.load().issues["AX-101"].status, "fixed");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("empty queue logs and morning report lists fixed, failed, and needs_me", async () => {
  const dir = makeTempDir();
  try {
    const stateStore = new StateStore(join(dir, "state.json"));
    const logger = new Logger({ runsDir: join(dir, "runs"), filename: "empty.log" });
    const state = stateStore.load();

    const tickResult = await runTick({
      config: { sonarUrl: "https://sonarcloud.io", sonarToken: "t", sonarProjectKey: "k", targetRepo: dir },
      stateStore,
      state,
      logger,
      sleep: async () => {},
      deps: { sonar: { fetchOpenIssues: async () => [] } }
    });
    assert.equal(tickResult.action, "empty");

    stateStore.updateIssue(state, "ISS-1", { status: "fixed", prUrl: "https://github.com/org/repo/pull/1" });
    stateStore.updateIssue(state, "ISS-2", { status: "failed", lastError: "Tests failed" });
    stateStore.updateIssue(state, "ISS-3", { status: "needs_me", lastError: "Quality gate ERROR" });

    const reportPath = writeMorningReport({ state, runsDir: join(dir, "runs"), logger });
    const report = readFileSync(reportPath, "utf8");
    assert.match(report, /## Fixed \(1\)/);
    assert.match(report, /ISS-1/);
    assert.match(report, /## Failed \(1\)/);
    assert.match(report, /ISS-2/);
    assert.match(report, /## Needs Me \(1\)/);
    assert.match(report, /ISS-3/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
