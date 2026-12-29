#!/usr/bin/env node
const fs = require("fs");

const { video } = JSON.parse(fs.readFileSync("data/skills.json", "utf8"));

async function fetchInstalls({ repo, name }) {
  const id = `${repo}/${name}`;
  const url = new URL("https://skills.sh/api/search");
  url.search = new URLSearchParams({ q: name, owner: repo.split("/")[0], limit: "30" });
  const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);

  const { skills } = await response.json();
  const match = skills?.find((skill) => skill.id === id && skill.source === repo);
  if (!Number.isSafeInteger(match?.installs) || match.installs < 0) {
    throw new Error("нет счётчика установок");
  }

  return match.installs;
}

async function main() {
  const results = await Promise.allSettled(video.map(fetchInstalls));
  const installs = {};
  const unavailable = {};
  for (const [index, { repo, name }] of video.entries()) {
    const id = `${repo}/${name}`;
    const result = results[index];
    if (result.status === "fulfilled") {
      installs[id] = result.value;
    } else {
      unavailable[id] = result.reason.message;
      console.warn(`Skills.sh ${id}: ${result.reason.message}`);
    }
  }

  const snapshot = {
    fetchedAt: new Date().toISOString().slice(0, 10),
    source: "skills.sh",
    installs,
    ...(Object.keys(unavailable).length ? { unavailable } : {}),
  };
  fs.writeFileSync("data/video-installs.json", JSON.stringify(snapshot, null, 1) + "\n");
  console.log(`wrote data/video-installs.json — ${Object.keys(installs).length}/${video.length} skills, ${snapshot.fetchedAt}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
