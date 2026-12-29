#!/usr/bin/env node
// Collects GitHub stars for the star-ranked lanes. Failed lookups are recorded
// separately so the published snapshot never treats a missing count as zero.

const fs = require("fs");

const token = process.env.GITHUB_TOKEN || "";
const headers = {
  accept: "application/vnd.github+json",
  "user-agent": "claude-skills-trend-radar",
  ...(token ? { authorization: `Bearer ${token}` } : {}),
};

const skills = JSON.parse(fs.readFileSync("data/skills.json", "utf8"));
const lanes = ["dev", "bots", "slides", "creative"];
const repos = [...new Set(lanes.flatMap((lane) => skills[lane].map((skill) => skill.repo)))];
const stars = new Map();
const unavailable = {};

async function fetchGitHub(url) {
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

function validCount(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

async function main() {
  const query = repos.map((repo) => `repo:${repo}`).join(" ");
  try {
    const result = await fetchGitHub(`https://api.github.com/search/repositories?per_page=100&q=${encodeURIComponent(query)}`);
    for (const item of result.items ?? []) {
      if (validCount(item.stargazers_count)) stars.set(item.full_name.toLowerCase(), item.stargazers_count);
    }
  } catch (error) {
    console.warn(`GitHub search: ${error.message}; checking repositories individually`);
  }

  const counts = {};
  for (const repo of repos) {
    try {
      const value = stars.get(repo.toLowerCase()) ??
        (await fetchGitHub(`https://api.github.com/repos/${repo}`)).stargazers_count;
      if (!validCount(value)) throw new Error("нет счётчика звёзд");
      counts[repo] = value;
    } catch (error) {
      unavailable[repo] = error.message;
      console.warn(`GitHub ${repo}: ${error.message}`);
    }
  }

  const snapshot = {
    fetchedAt: new Date().toISOString().slice(0, 10),
    source: token ? "github api (authenticated)" : "github api (anonymous)",
    repos: counts,
    ...(Object.keys(unavailable).length ? { unavailable } : {}),
  };
  fs.writeFileSync("data/stars.json", JSON.stringify(snapshot, null, 1) + "\n");
  console.log(`wrote data/stars.json — ${Object.keys(counts).length}/${repos.length} repos, ${snapshot.fetchedAt}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
