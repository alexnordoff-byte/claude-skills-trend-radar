#!/usr/bin/env node
// Builds index.html from the catalog, latest metric snapshots and history.
// No network. GitHub Actions fetches the data before running this builder.

const fs = require("fs");

const skills = JSON.parse(fs.readFileSync("data/skills.json", "utf8"));
const stars = JSON.parse(fs.readFileSync("data/stars.json", "utf8"));
const video = JSON.parse(fs.readFileSync("data/video-installs.json", "utf8"));
const history = JSON.parse(fs.readFileSync("data/history.json", "utf8"));

const today = new Date().toISOString().slice(0, 10);
// Only snapshots in the current schema (items carry `unit`) are comparable.
// Pre-October snapshots ranked by claudemarketplaces installs and cannot be
// diffed against star counts — ignore them rather than print a nonsense delta.
const prev = history.filter((s) => s.week !== today && s.items.every((i) => i.unit)).pop() || null;
const prevById = prev ? Object.fromEntries(prev.items.map((i) => [i.id, i])) : {};

const RU_MONTH = ["января","февраля","марта","апреля","мая","июня",
                  "июля","августа","сентября","октября","ноября","декабря"];
function ruDate(iso) {
  const d = new Date(iso + "T00:00:00Z");
  return `${d.getUTCDate()} ${RU_MONTH[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}
const nbsp = (n) => n.toLocaleString("ru-RU").replace(/ /g, "&nbsp;").replace(/ /g, "&nbsp;");
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// ---- assemble rows -------------------------------------------------------
const rows = [];
// Table order: dev, video, then the newer lanes. Sort each lane by its own metric.
const LANES = {
  dev: "разработка",
  video: "видео",
  bots: "боты",
  slides: "презентации",
  creative: "креатив",
};
const unavailableSources = new Map();
const incompleteLanes = new Set();
const previouslyIncompleteLanes = new Set(prev?.items.filter((item) => item.value === null).map((item) => item.lane));
for (const lane of Object.keys(LANES)) {
  const isVideo = lane === "video";
  const part = skills[lane].map((skill) => {
    const id = `${skill.repo}/${skill.name}`;
    const key = isVideo ? id : skill.repo;
    const value = (isVideo ? video.installs : stars.repos)[key];
    const item = {
      ...skill, id, lane, value,
      unit: isVideo ? "installs" : "stars",
      source: isVideo ? video.source : undefined,
    };
    if (Number.isSafeInteger(value) && value >= 0) return item;

    const provider = isVideo ? "Skills.sh" : "GitHub";
    const reason = (isVideo ? video : stars).unavailable?.[key] ?? "нет данных";
    unavailableSources.set(`${provider} · ${key}`, reason);
    incompleteLanes.add(lane);
    return { ...item, value: null, reason };
  });
  // All valid counts (including zero) precede unavailable rows.
  rows.push(...part.sort((a, b) => (b.value ?? -1) - (a.value ?? -1)));
}

// ---- movement vs previous snapshot --------------------------------------
let rank = 0;
for (const r of rows) {
  // Unavailable rows still occupy a table slot. They do not take a rank
  // or shift the starting number of a subsequent lane.
  rank++;
  r.rank = r.value === null ? null : rank;
  r.move = { label: "—", cls: "" };
  if (r.value === null) continue;

  const was = prevById[r.id] ?? prevById[r.previousId];
  if (!was) { r.move = { label: "НОВОЕ", cls: "" }; continue; }
  if (!Number.isSafeInteger(was.value) || was.unit !== r.unit || was.source !== r.source) continue;

  r.delta = r.value - was.value;
  if (incompleteLanes.has(r.lane) || previouslyIncompleteLanes.has(r.lane)) continue;
  if (was.rank === r.rank) r.move = { label: "=", cls: "same" };
  else if (was.rank > r.rank) r.move = { label: `↑${was.rank - r.rank}`, cls: "up" };
  else r.move = { label: `↓${r.rank - was.rank}`, cls: "down" };
}

// ---- freshness ----------------------------------------------------------
const warnings = [...unavailableSources].map(([source, reason]) =>
  `Источник недоступен · ${source} (${reason}).`
);
if (stars.fetchedAt !== today) {
  warnings.push(`Живые данные по звёздам не обновлялись с ${ruDate(stars.fetchedAt)} — показаны прошлые числа.`);
}
if (video.fetchedAt !== today) {
  warnings.push(`Данные по установкам видео не обновлялись с ${ruDate(video.fetchedAt)} — показаны прошлые числа.`);
}

const count = (lane) => String(rows.filter((r) => r.lane === lane).length);

// ---- render -------------------------------------------------------------
const row = (r) => `          <tr>
            <td class="rank${r.rank !== null && r.rank <= 3 ? " top" : ""}">${r.rank === null ? "—" : String(r.rank).padStart(2, "0")}</td>
            <td class="skill"><a href="https://github.com/${r.repo}">${esc(r.name)}</a><span class="repo">${esc(r.repo)}</span></td>
            <td class="desc">${esc(r.desc)}</td>
            <td><span class="chip ${r.lane}">${LANES[r.lane]}</span></td>
            <td class="num val">${r.value === null ? `—<span class="unit">${esc(r.reason)}</span>` : `${nbsp(r.value)}<span class="unit">${r.unit === "stars" ? "звёзд" : "установок"}</span>`}${
              r.delta ? `<span class="delta${r.delta > 0 ? " pos" : ""}">${r.delta > 0 ? "+" : ""}${nbsp(r.delta)} за неделю</span>` : ""
            }</td>
            <td><span class="badge ${r.move.cls}">${r.move.label}</span></td>
            <td><button class="copy" data-cmd="npx skills add https://github.com/${r.repo} --skill ${r.name}">копировать</button></td>
          </tr>`;

const html = fs.readFileSync("template.html", "utf8")
  .replace("{{DATE}}", ruDate(today))
  .replace("{{ROWS}}", rows.map(row).join("\n\n"))
  .replace("{{TOTAL}}", String(rows.length))
  .replace("{{DEV}}", count("dev"))
  .replace("{{VIDEO}}", count("video"))
  .replace("{{VIDEO_DATE}}", ruDate(video.fetchedAt))
  .replace("{{BOTS}}", count("bots"))
  .replace("{{SLIDES}}", count("slides"))
  .replace("{{CREATIVE}}", count("creative"))
  .replace("{{WARNINGS}}", () => warnings.map((w) => `    <p class="warn">${esc(w)}</p>`).join("\n"));

fs.writeFileSync("index.html", html);

// ---- append snapshot ----------------------------------------------------
const snapshot = { week: today, items: rows.map((r) => ({ id: r.id, name: r.name, repo: r.repo, lane: r.lane, value: r.value, unit: r.unit, source: r.source, rank: r.rank })) };
const kept = history.filter((s) => s.week !== today);
kept.push(snapshot);
while (kept.length > 8) kept.shift();
fs.writeFileSync("data/history.json", JSON.stringify(kept, null, 1) + "\n");

console.log(`built index.html — ${rows.length} rows (${Object.keys(LANES).map((l) => `${count(l)} ${l}`).join(", ")}), week ${today}`);
console.log(`history: ${kept.map((s) => s.week).join(", ")}`);
warnings.forEach((w) => console.log("warning: " + w));
