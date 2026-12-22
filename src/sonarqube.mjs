export async function fetchOpenIssues({ baseUrl = "https://sonarcloud.io", token, projectKey, fetchImpl = fetch }) {
  const url = `${baseUrl.replace(/\/$/, "")}/api/issues/search?componentKeys=${encodeURIComponent(projectKey)}&resolved=false&ps=50`;
  const res = await fetchImpl(url, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/json"
    }
  });
  if (!res.ok) {
    const err = new Error(`SonarQube API error ${res.status}: ${await res.text()}`);
    err.status = res.status;
    throw err;
  }
  const data = await res.json();
  return data.issues ?? [];
}

export async function isIssueStillOpen({ baseUrl = "https://sonarcloud.io", token, issueKey, fetchImpl = fetch }) {
  const url = `${baseUrl.replace(/\/$/, "")}/api/issues/search?issues=${encodeURIComponent(issueKey)}&resolved=false`;
  const res = await fetchImpl(url, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/json"
    }
  });
  if (!res.ok) {
    const err = new Error(`SonarQube API error ${res.status}: ${await res.text()}`);
    err.status = res.status;
    throw err;
  }
  const data = await res.json();
  return (data.issues ?? []).length > 0;
}

export async function waitForPrQualityGate({
  baseUrl = "https://sonarcloud.io",
  token,
  projectKey,
  prNumber,
  pollIntervalMs = 15000,
  timeoutMs = 10 * 60 * 1000,
  fetchImpl = fetch,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms))
}) {
  const deadline = Date.now() + timeoutMs;
  const url = `${baseUrl.replace(/\/$/, "")}/api/qualitygates/project_status?projectKey=${encodeURIComponent(projectKey)}&pullRequest=${encodeURIComponent(prNumber)}`;

  while (Date.now() < deadline) {
    const res = await fetchImpl(url, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json"
      }
    });
    if (res.status === 429 || res.status === 402) {
      const err = new Error(`SonarQube rate limit ${res.status}`);
      err.status = res.status;
      throw err;
    }
    if (res.ok) {
      const data = await res.json();
      const status = data.projectStatus?.status;
      if (status === "OK") {
        return { passed: true, status, conditions: data.projectStatus?.conditions ?? [] };
      }
      if (status === "ERROR" || status === "WARN") {
        return { passed: false, status, conditions: data.projectStatus?.conditions ?? [] };
      }
    }
    await sleep(pollIntervalMs);
  }
  return { passed: false, status: "TIMEOUT", conditions: [] };
}
