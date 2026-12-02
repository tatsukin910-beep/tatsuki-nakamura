import { existsSync, readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");
const ENV_PATH = path.join(ROOT_DIR, ".env");
const OUTPUT_PATH = path.join(ROOT_DIR, "src", "data", "orcid-works.json");

const ORCID_TOKEN_URL = "https://orcid.org/oauth/token";
const REQUEST_TIMEOUT_MS = 15000;

function loadDotEnv(filePath) {
  if (!existsSync(filePath)) return;

  const content = readFileSync(filePath, "utf8");
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;

    const normalized = line.startsWith("export ") ? line.slice(7).trim() : line;
    const eqIndex = normalized.indexOf("=");
    if (eqIndex <= 0) continue;

    const key = normalized.slice(0, eqIndex).trim();
    let value = normalized.slice(eqIndex + 1).trim();

    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    if (process.env[key] === undefined || process.env[key] === "") {
      process.env[key] = value;
    }
  }
}

async function fetchAccessToken(clientId, clientSecret) {
  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    grant_type: "client_credentials",
    scope: "/read-public",
  });

  const response = await fetch(ORCID_TOKEN_URL, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body,
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (!response.ok) {
    throw new Error(`ORCID OAuth token request failed (HTTP ${response.status}).`);
  }

  const data = await response.json();
  if (typeof data?.access_token !== "string" || !data.access_token) {
    throw new Error("ORCID OAuth response did not include a valid access token.");
  }

  return data.access_token;
}

async function fetchOrcidWorks(orcidId, accessToken) {
  const worksUrl = `https://pub.orcid.org/v3.0/${encodeURIComponent(orcidId)}/works`;

  const response = await fetch(worksUrl, {
    method: "GET",
    headers: {
      Accept: "application/vnd.orcid+json",
      Authorization: `Bearer ${accessToken}`,
    },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (!response.ok) {
    throw new Error(`ORCID works request failed (HTTP ${response.status}).`);
  }

  return response.json();
}

function normalizeWorks(rawData) {
  const groups = Array.isArray(rawData?.group) ? rawData.group : [];

  const items = groups
    .map((group) => {
      const summaries = Array.isArray(group?.["work-summary"])
        ? group["work-summary"]
        : [];
      const summary = summaries[0];
      if (!summary) return null;

      const title = summary?.title?.title?.value?.trim();
      if (!title) return null;

      const rawYear = summary?.["publication-date"]?.year?.value;
      const year =
        typeof rawYear === "string" && rawYear.trim() !== ""
          ? rawYear.trim()
          : "";

      const rawMonth = summary?.["publication-date"]?.month?.value;
      const month =
        typeof rawMonth === "string" && rawMonth.trim() !== ""
          ? rawMonth.trim()
          : "";

      const dateLabel = year
        ? month
          ? `${year}-${month.padStart(2, "0")}`
          : year
        : "Date n/a";
      const sortKey = year
        ? Number(`${year}${month ? month.padStart(2, "0") : "00"}`)
        : 0;

      const type =
        typeof summary?.type === "string" && summary.type.trim() !== ""
          ? summary.type.trim()
          : "other";

      const summaryExternalIds = Array.isArray(
        summary?.["external-ids"]?.["external-id"]
      )
        ? summary["external-ids"]["external-id"]
        : [];
      const groupExternalIds = Array.isArray(
        group?.["external-ids"]?.["external-id"]
      )
        ? group["external-ids"]["external-id"]
        : [];
      const externalIds = [...summaryExternalIds, ...groupExternalIds];

      const doiEntry = externalIds.find(
        (id) =>
          typeof id?.["external-id-type"] === "string" &&
          id["external-id-type"].toLowerCase() === "doi" &&
          typeof id?.["external-id-value"] === "string" &&
          id["external-id-value"].trim() !== ""
      );
      const doi = doiEntry ? doiEntry["external-id-value"].trim() : null;

      const summaryUrl =
        typeof summary?.url?.value === "string" && summary.url.value.trim() !== ""
          ? summary.url.value.trim()
          : null;
      const doiUrl =
        typeof doiEntry?.["external-id-url"]?.value === "string" &&
        doiEntry["external-id-url"].value.trim() !== ""
          ? doiEntry["external-id-url"].value.trim()
          : doi
            ? `https://doi.org/${doi}`
            : null;
      const fallbackExternalUrl =
        externalIds.find(
          (id) =>
            typeof id?.["external-id-url"]?.value === "string" &&
            id["external-id-url"].value.trim() !== ""
        )?.["external-id-url"]?.value?.trim() ?? null;

      const url = summaryUrl ?? doiUrl ?? fallbackExternalUrl;

      return {
        title,
        year,
        month,
        dateLabel,
        sortKey,
        type,
        doi,
        url,
      };
    })
    .filter((item) => item !== null)
    .sort((a, b) => b.sortKey - a.sortKey);

  return items;
}

async function main() {
  loadDotEnv(ENV_PATH);

  const clientId = process.env.ORCID_CLIENT_ID?.trim() ?? "";
  const clientSecret = process.env.ORCID_CLIENT_SECRET?.trim() ?? "";
  const orcidId = process.env.ORCID_ID?.trim() ?? "";

  const missing = [];
  if (!clientId) missing.push("ORCID_CLIENT_ID");
  if (!clientSecret) missing.push("ORCID_CLIENT_SECRET");
  if (!orcidId) missing.push("ORCID_ID");

  if (missing.length > 0) {
    console.error(
      `Missing required environment variable(s): ${missing.join(", ")}`
    );
    console.error("Set them in .env or the shell environment and retry.");
    process.exit(1);
  }

  const accessToken = await fetchAccessToken(clientId, clientSecret);
  const rawWorks = await fetchOrcidWorks(orcidId, accessToken);
  const works = normalizeWorks(rawWorks);

  const payload = {
    orcidId,
    syncedAt: new Date().toISOString(),
    count: works.length,
    works,
  };

  await mkdir(path.dirname(OUTPUT_PATH), { recursive: true });
  await writeFile(OUTPUT_PATH, `${JSON.stringify(payload, null, 2)}\n`, "utf8");

  console.log(`Synced ${works.length} ORCID work(s).`);
  for (const [index, work] of works.entries()) {
    console.log(`${index + 1}. ${work.title}`);
  }
}

main().catch((error) => {
  const message =
    error instanceof Error ? error.message : "Unexpected error during ORCID sync.";
  console.error(`Error: ${message}`);
  process.exit(1);
});
