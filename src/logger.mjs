import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

export class Logger {
  constructor({ runsDir = "runs", filename } = {}) {
    this.runsDir = runsDir;
    mkdirSync(this.runsDir, { recursive: true });
    const dateStr = new Date().toISOString().slice(0, 10);
    this.logFile = join(this.runsDir, filename ?? `night-shift-${dateStr}.log`);
  }

  log(level, message, meta = undefined) {
    const ts = new Date().toISOString();
    const metaStr = meta !== undefined ? ` ${JSON.stringify(meta)}` : "";
    const line = `[${ts}] [${level}] ${message}${metaStr}`;
    appendFileSync(this.logFile, `${line}\n`, "utf8");
    console.log(line);
    return line;
  }

  info(message, meta) {
    return this.log("INFO", message, meta);
  }

  warn(message, meta) {
    return this.log("WARN", message, meta);
  }

  error(message, meta) {
    return this.log("ERROR", message, meta);
  }
}
