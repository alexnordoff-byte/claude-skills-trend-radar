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
function starLane(lane) {
  const part = [];
  for (const s of skills[lane]) {
    const value = stars.repos[s.repo];
    if (value === undefined) continue; // no live number this week — skip, never guess
    part.push({ id: `${s.repo}/${s.name}`, ...s, lane, value, unit: "stars" });
  }
  rows.push(...part.sort((a, b) => b.value - a.value));
}
starLane("dev");
const videoRows = skills.video.map((s) => {
  const id = `${s.repo}/${s.name}`;
  const value = video.installs[id];
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`Missing or invalid Skills.sh install count for ${id}`);
  }
  return { ...s, id, lane: "video", value, unit: "installs", source: video.source };
});
rows.push(...videoRows.sort((a, b) => b.value - a.value));
for (const lane of ["bots", "slides", "creative"]) starLane(lane);

// ---- movement vs previous snapshot --------------------------------------
let rank = 0;
for (const r of rows) {
  r.rank = ++rank;
  const was = prevById[r.id] ?? prevById[r.previousId];
  if (!was) { r.move = { label: "НОВОЕ", cls: "" }; continue; }
  if (was.unit !== r.unit || was.source !== r.source) {
    r.move = { label: "—", cls: "" };
    continue;
  }
  const d = r.value - was.value;
  r.delta = d;
  if (was.rank === r.rank) r.move = { label: "=", cls: "same" };
  else if (was.rank > r.rank) r.move = { label: `↑${was.rank - r.rank}`, cls: "up" };
  else r.move = { label: `↓${r.rank - was.rank}`, cls: "down" };
}

// ---- freshness ----------------------------------------------------------
const warnings = [];
if (stars.fetchedAt !== today) {
  warnings.push(`Живые данные по звёздам не обновлялись с ${ruDate(stars.fetchedAt)} — показаны прошлые числа.`);
}
if (video.fetchedAt !== today) {
  warnings.push(`Данные по установкам видео не обновлялись с ${ruDate(video.fetchedAt)} — показаны прошлые числа.`);
}

const count = (lane) => String(rows.filter((r) => r.lane === lane).length);

// ---- render -------------------------------------------------------------
const row = (r) => `          <tr>
            <td class="rank${r.rank <= 3 ? " top" : ""}">${String(r.rank).padStart(2, "0")}</td>
            <td class="skill"><a href="https://github.com/${r.repo}">${esc(r.name)}</a><span class="repo">${esc(r.repo)}</span></td>
            <td class="desc">${esc(r.desc)}</td>
            <td><span class="chip ${r.lane}">${LANES[r.lane]}</span></td>
            <td class="num val">${nbsp(r.value)}<span class="unit">${r.unit === "stars" ? "звёзд" : "установок"}</span>${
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
  .replace("{{WARNINGS}}", warnings.map((w) => `    <p class="warn">${w}</p>`).join("\n"));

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
