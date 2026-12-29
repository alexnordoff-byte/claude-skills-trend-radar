#!/usr/bin/env node
const fs = require("fs");

const { video } = JSON.parse(fs.readFileSync("data/skills.json", "utf8"));

async function fetchInstalls({ repo, name }) {
  const id = `${repo}/${name}`;
  const url = new URL("https://skills.sh/api/search");
  url.search = new URLSearchParams({ q: name, owner: repo.split("/")[0], limit: "30" });
  const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(`${id}: Skills.sh returned HTTP ${response.status}`);

  const { skills } = await response.json();
  const match = skills?.find((skill) => skill.id === id && skill.source === repo);
  if (!Number.isSafeInteger(match?.installs) || match.installs < 0) {
    throw new Error(`${id}: no valid Skills.sh install count`);
  }

  return [id, match.installs];
}

async function main() {
  // The CLI search can return near matches. Write a snapshot only after every
  // tracked repository/skill pair has an exact, validated result.
  const entries = await Promise.all(video.map(fetchInstalls));
  const snapshot = {
    fetchedAt: new Date().toISOString().slice(0, 10),
    source: "skills.sh",
    installs: Object.fromEntries(entries),
  };
  fs.writeFileSync("data/video-installs.json", JSON.stringify(snapshot, null, 1) + "\n");
  console.log(`wrote data/video-installs.json — ${entries.length} skills, ${snapshot.fetchedAt}`);
  for (const [id, installs] of entries) console.log(`  ${id}: ${installs}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
