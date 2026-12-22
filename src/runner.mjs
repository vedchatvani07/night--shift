import { fetchOpenIssues } from "./sonarqube.mjs";
import { withRateLimitRetry } from "./rate-limit.mjs";
import { runIssueWorkflow, writeMorningReport } from "./agents.mjs";

export const DEFAULT_SHIFT_DURATION_MS = 7 * 60 * 60 * 1000; // 7 hours
export const DEFAULT_ISSUE_INTERVAL_MS = 20 * 60 * 1000; // 20 minutes

export async function runTick({ config, stateStore, state, logger, sleep, deps = {} }) {
  const sonarFetch = deps.sonar?.fetchOpenIssues ?? fetchOpenIssues;

  state.lastRunAt = new Date().toISOString();
  stateStore.save(state);

  // 1. Resume any in-progress issue first
  const inProgress = Object.values(state.issues).find((i) => i.status === "in_progress");
  if (inProgress) {
    logger.info(`Resuming in-progress issue ${inProgress.issueKey}`);
    await runIssueWorkflow({
      issue: { key: inProgress.issueKey, message: inProgress.message ?? "", component: inProgress.component ?? "", line: inProgress.line ?? 0 },
      config,
      stateStore,
      state,
      logger,
      sleep,
      deps
    });
    return { action: "resumed", issueKey: inProgress.issueKey };
  }

  // 2. Scout: read open issues from SonarQube Cloud API
  logger.info("Scout: checking SonarQube Cloud for open issues");
  const issues = await withRateLimitRetry(
    () =>
      sonarFetch({
        baseUrl: config.sonarUrl,
        token: config.sonarToken,
        projectKey: config.sonarProjectKey
      }),
    { saveState: () => stateStore.save(state), logger, sleep }
  );

  const nextIssue = issues.find((issue) => !stateStore.isIssueFinished(state, issue.key));
  if (!nextIssue) {
    logger.info("Scout: queue is empty (no unfinished open issues). Waiting for next interval.");
    return { action: "empty" };
  }

  logger.info(`Scout: picked issue ${nextIssue.key}`, { component: nextIssue.component, line: nextIssue.line });
  await runIssueWorkflow({ issue: nextIssue, config, stateStore, state, logger, sleep, deps });
  return { action: "processed", issueKey: nextIssue.key };
}

export async function runNightShift({
  config,
  stateStore,
  logger,
  shiftDurationMs = DEFAULT_SHIFT_DURATION_MS,
  issueIntervalMs = DEFAULT_ISSUE_INTERVAL_MS,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  now = () => Date.now(),
  deps = {}
}) {
  const state = stateStore.load();
  const endTime = now() + shiftDurationMs;

  logger.info("Night Shift started", {
    targetRepo: config.targetRepo,
    sonarProjectKey: config.sonarProjectKey,
    shiftHours: shiftDurationMs / 3600000,
    intervalMinutes: issueIntervalMs / 60000
  });

  while (now() < endTime) {
    const tickStart = now();
    try {
      await runTick({ config, stateStore, state, logger, sleep, deps });
    } catch (err) {
      logger.error(`Unexpected error in tick: ${err.message}`);
    }

    const elapsed = now() - tickStart;
    const remainingShift = endTime - now();
    if (remainingShift <= 0) break;

    const waitMs = Math.min(Math.max(0, issueIntervalMs - elapsed), remainingShift);
    if (waitMs > 0) {
      logger.info(`Sleeping ${Math.round(waitMs / 1000)}s until next check`);
      await sleep(waitMs);
    }
  }

  const reportPath = writeMorningReport({ state, runsDir: logger.runsDir, logger });
  logger.info("Night Shift finished", { reportPath });
  return { state, reportPath };
}
