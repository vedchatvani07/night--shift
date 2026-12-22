import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export async function runCmd(cmd, args, { cwd, env } = {}) {
  try {
    const running = execFileAsync(cmd, args, {
      cwd,
      env: env ?? process.env,
      windowsHide: true, timeout: 1200000,
      maxBuffer: 10 * 1024 * 1024
    });
    running.child.stdin?.end(); const { stdout, stderr } = await running; return { stdout: stdout.trim(), stderr: stderr.trim() };
  } catch (err) {
    const msg = `${err.message}\n${err.stderr ?? ""}`.trim();
    const wrapped = new Error(`Command failed (${cmd} ${args.join(" ")}): ${msg}`);
    wrapped.code = err.code;
    throw wrapped;
  }
}

export async function pullMain(targetRepo) {
  await runCmd("git", ["checkout", "main"], { cwd: targetRepo });
  await runCmd("git", ["pull", "origin", "main"], { cwd: targetRepo });
}

export async function createOrCheckoutBranch(targetRepo, branchName) {
  try {
    await runCmd("git", ["checkout", "-b", branchName], { cwd: targetRepo });
  } catch {
    await runCmd("git", ["checkout", branchName], { cwd: targetRepo });
  }
}

export async function hasChanges(targetRepo) {
  const { stdout } = await runCmd("git", ["status", "--porcelain"], { cwd: targetRepo });
  return stdout.length > 0;
}

export async function commitAndPush(targetRepo, branchName, message) {
  await runCmd("git", ["add", "-A"], { cwd: targetRepo });
  await runCmd("git", ["commit", "-m", message], { cwd: targetRepo });
  await runCmd("git", ["push", "-u", "origin", branchName], { cwd: targetRepo });
}

export async function findExistingPr(targetRepo, branchName) {
  const { stdout } = await runCmd("gh", ["pr", "list", "--head", branchName, "--json", "number,url"], { cwd: targetRepo });
  const list = JSON.parse(stdout || "[]");
  return list.length > 0 ? { prNumber: list[0].number, prUrl: list[0].url } : null;
}

export async function openPr(targetRepo, { title, body, branchName }) {
  const existing = await findExistingPr(targetRepo, branchName);
  if (existing) return existing;

  const { stdout } = await runCmd(
    "gh",
    ["pr", "create", "--title", title, "--body", body, "--head", branchName, "--base", "main"],
    { cwd: targetRepo }
  );
  const prUrl = stdout.split(/\r?\n/).find((l) => l.startsWith("http")) ?? stdout;
  const match = /\/pull\/(\d+)/.exec(prUrl);
  return { prNumber: match ? Number(match[1]) : null, prUrl };
}

export async function runTests(targetRepo, testCommand = "npm test") {
  const parts = testCommand.split(/\s+/);
  const cmd = parts[0] === "npm" && process.platform === "win32" ? "npm.cmd" : parts[0];
  if (process.platform === "win32") await runCmd("cmd.exe", ["/d", "/c", testCommand], { cwd: targetRepo }); else await runCmd(cmd, parts.slice(1), { cwd: targetRepo });
  return true;
}

export async function mergePr(targetRepo, prNumber) {
  await runCmd("gh", ["pr", "merge", String(prNumber), "--squash", "--delete-branch"], { cwd: targetRepo });
}
