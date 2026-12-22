# Night Shift

Autonomous Node.js agent team built on `@future-agi/omega-core`, `@future-agi/omega-sdk`, and `@future-agi/omega-memory` (following Omega cookbook examples 39, 41, and 52).

## Agents

1. **Scout**: Reads open issues from the SonarQube Cloud API.
2. **Fixer**: Pulls `main`, verifies the issue is still open, fixes only that issue on a new branch using `tirion --prompt` in `C:\Users\VED\night-shift-target`, and opens a pull request with `gh`.
3. **Verifier**: Runs tests and waits for the SonarQube Cloud PR quality gate, merging only if both pass.
4. **Reporter**: Writes an honest morning report (`runs/morning-report-YYYY-MM-DD.md`) with **Fixed**, **Failed**, and **Needs Me** sections.

## Setup

1. Copy `.env.example` to `.env` and fill in `SONAR_TOKEN`:
   ```powershell
   Copy-Item .env.example .env
   ```
2. (Optional) Add your OpenRouter API key to `.env` to use a specific model:
   ```
   OPENROUTER_API_KEY=your_openrouter_key
   OPENROUTER_MODEL=nvidia/nemotron-3-ultra-550b-a55b:free
   OPENROUTER_BASE_URL=https://openrouter.ai/api/v1
   ```
   Without this, the system uses Omega's built-in echo model (no API key needed).
3. Install dependencies:
   ```powershell
   npm.cmd install
   ```
4. Run tests:
   ```powershell
   npm.cmd test
   ```
5. Start the 7-hour night shift (one issue every 20 minutes):
   ```powershell
   npm.cmd start
   ```

## Durability & Rate Limits

- Every step and Omega workflow checkpoint is saved atomically to `state/night-shift-state.json` so a restart resumes without repeating finished work or opening duplicate PRs.
- On rate-limit, quota, or billing errors, state is saved, `"limit reached, waiting"` is logged to `runs/`, and the same step is retried after 2, 5, 15, then every 30 minutes without counting as a failed fix.
