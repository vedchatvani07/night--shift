import "dotenv/config";
import { Logger } from "./logger.mjs";
import { StateStore } from "./state.mjs";
import { runNightShift, DEFAULT_SHIFT_DURATION_MS, DEFAULT_ISSUE_INTERVAL_MS } from "./runner.mjs";
import { ChatCompletionsCompatibleProvider } from "@future-agi/omega-core";

function loadConfig() {
  const sonarToken = process.env.SONAR_TOKEN;
  if (!sonarToken) {
    throw new Error("Missing SONAR_TOKEN in .env");
  }
  
  // OpenRouter model configuration
  const openRouterApiKey = process.env.OPENROUTER_API_KEY;
  const openRouterModel = process.env.OPENROUTER_MODEL ?? "nvidia/nemotron-3-ultra-550b-a55b:free";
  const openRouterBaseUrl = process.env.OPENROUTER_BASE_URL ?? "https://openrouter.ai/api/v1";

  let modelProvider = null;
  if (openRouterApiKey) {
    modelProvider = new ChatCompletionsCompatibleProvider({
      baseUrl: openRouterBaseUrl,
      apiKey: openRouterApiKey,
      model: openRouterModel
    });
  }

  return {
    sonarToken,
    sonarProjectKey: process.env.SONAR_PROJECT_KEY ?? "vedchatvani07_night-shift-target",
    sonarUrl: process.env.SONAR_URL ?? "https://sonarcloud.io",
    targetRepo: process.env.TARGET_REPO ?? "C:\\Users\\VED\\night-shift-target",
    githubRepo: process.env.GITHUB_REPO ?? "vedchatvani07/night-shift-target",
    testCommand: process.env.TEST_COMMAND ?? "npm test",
    shiftDurationMs: Number(process.env.SHIFT_DURATION_MS ?? DEFAULT_SHIFT_DURATION_MS),
    issueIntervalMs: Number(process.env.ISSUE_INTERVAL_MS ?? DEFAULT_ISSUE_INTERVAL_MS),
    modelProvider
  };
}

const config = loadConfig();
const logger = new Logger({ runsDir: "runs" });
const stateStore = new StateStore();

await runNightShift({
  config,
  stateStore,
  logger,
  shiftDurationMs: config.shiftDurationMs,
  issueIntervalMs: config.issueIntervalMs
});
