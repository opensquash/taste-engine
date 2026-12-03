import type { TasteStore } from "../ledger/store.ts";
import { renderStimulusSvg, type StimulusPair } from "../rorschach/stimuli.ts";
import type { TasteCardV1 } from "../schema/types.ts";
import { escapeHtml } from "../security/sanitize.ts";
import { TOKENS } from "../web/tokens.css.ts";

function baseCss(): string {
  return `
:root {
  --bg: ${TOKENS.bgBase};
  --surface: ${TOKENS.bgSurface};
  --border: ${TOKENS.border};
  --border-strong: #666666;
  --text: #E5E5E5;
  --text-muted: #9E9E9E;
  --accent: ${TOKENS.accent};
  --on-accent: #0F0F0F;
  --yes: #9CE02C;
  --no: #EF4444;
  --maybe: #F59E0B;
  --mono: ${TOKENS.fontMono};
  --sans: ${TOKENS.fontSans};
}
*, *::before, *::after { box-sizing: border-box; margin: 0; }
html, body { min-height: 100%; background: var(--bg); color: var(--text); font: 13px/1.5 var(--sans); }
header { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; padding: 10px 16px; border-bottom: 1px solid var(--border); font: 12px/1.3 var(--mono); }
.mark { width: 8px; height: 8px; background: var(--accent); display: inline-block; }
nav { display: flex; gap: 6px; margin-left: auto; flex-wrap: wrap; }
a.tab, button, select, input, textarea {
  font: 12px/1.3 var(--mono); color: var(--text); background: var(--surface);
  border: 1px solid var(--border-strong); border-radius: 2px; padding: 5px 10px; text-decoration: none; cursor: pointer;
}
a.tab.active, button.primary { background: var(--accent); color: var(--on-accent); border-color: var(--accent); }
main { padding: 16px; max-width: 1120px; margin: 0 auto; display: grid; gap: 14px; }
.panel { background: var(--surface); border: 1px solid var(--border); border-radius: 2px; padding: 14px; display: grid; gap: 10px; }
.pair-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 14px; }
.plate { background: var(--bg); border: 2px solid var(--border); border-radius: 2px; padding: 12px; display: grid; gap: 8px; }
.plate svg { width: 100%; height: auto; display: block; border: 1px solid var(--border); }
.row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.muted { color: var(--text-muted); font: 11px/1.4 var(--mono); }
pre { background: var(--bg); border: 1px solid var(--border); padding: 12px; overflow: auto; font: 11px/1.45 var(--mono); white-space: pre-wrap; }
.board-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 12px; }
.entry { background: var(--surface); border: 1px solid var(--border); border-left: 4px solid var(--border-strong); padding: 10px 12px; display: grid; gap: 6px; }
.entry.y { border-left-color: var(--yes); }
.entry.n { border-left-color: var(--no); }
.entry.m { border-left-color: var(--maybe); }
.tag { display: inline-block; font: 10px/1.2 var(--mono); padding: 2px 5px; border: 1px solid var(--border); color: var(--text-muted); margin-right: 4px; }
`;
}

export function renderStudioQuietRoomHtml(
  projectId: string,
  projects: readonly { readonly id: string; readonly name: string }[],
  initialPair: StimulusPair,
  tasteMdPreview: string,
): string {
  const projOptions = projects
    .map(
      (p) =>
        `<option value="${escapeHtml(p.id)}"${p.id === projectId ? " selected" : ""}>${escapeHtml(p.name)}</option>`,
    )
    .join("");
  const svgA = renderStimulusSvg(initialPair.stimulusA);
  const svgB = renderStimulusSvg(initialPair.stimulusB);

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>taste-engine · quiet room</title>
<style>${baseCss()}</style>
</head>
<body>
<header>
  <span class="mark" aria-hidden="true"></span>
  <strong>taste-engine</strong>
  <span class="muted">quiet room &amp; rorschach studio</span>
  <select id="project" aria-label="Project">${projOptions}</select>
  <nav>
    <a class="tab active" href="/?project=${encodeURIComponent(projectId)}">quiet room</a>
    <a class="tab" href="/board?project=${encodeURIComponent(projectId)}">board</a>
    <a class="tab" href="/snapshots?project=${encodeURIComponent(projectId)}">snapshots</a>
  </nav>
</header>
<main>
  <section class="panel" id="rorschach-lab">
    <div class="row">
      <strong>Rorschach Pairwise Calibration</strong>
      <span class="muted" id="dim-label">dimension: ${escapeHtml(initialPair.dimension)}</span>
      <span class="muted" id="status" role="status"></span>
    </div>
    <div class="pair-grid">
      <figure class="plate" id="plate-a">
        <div id="svg-a">${svgA}</div>
        <figcaption class="row">
          <strong id="label-a">${escapeHtml(initialPair.stimulusA.label)}</strong>
          <button type="button" class="primary" id="pick-a">prefer A [1]</button>
        </figcaption>
      </figure>
      <figure class="plate" id="plate-b">
        <div id="svg-b">${svgB}</div>
        <figcaption class="row">
          <strong id="label-b">${escapeHtml(initialPair.stimulusB.label)}</strong>
          <button type="button" class="primary" id="pick-b">prefer B [2]</button>
        </figcaption>
      </figure>
    </div>
    <div class="row">
      <button type="button" id="reject-both">reject both (anti-taste) [x]</button>
      <button type="button" id="skip-pair">skip [s]</button>
      <button type="button" id="compile-btn">compile snapshot</button>
      <span class="muted">Keys: 1=A · 2=B · x=reject both · s=skip · y/n/m=specimen verdict</span>
    </div>
  </section>

  <section class="panel" id="quiet-room-drop">
    <strong>Quiet Room Specimen Queue &amp; Drop Surface</strong>
    <div class="row">
      <input id="drop-title" type="text" placeholder="title (optional)" aria-label="Specimen title">
      <input id="drop-input" type="text" placeholder="paste public URL or text quote" aria-label="URL or text" style="flex:1 1 260px">
      <button type="button" id="drop-btn">+ queue item</button>
    </div>
    <div class="row">
      <span id="specimen-meta" class="muted">load specimen from queue to react with y / n / m</span>
      <button type="button" data-verdict="y">yes [y]</button>
      <button type="button" data-verdict="n">no [n]</button>
      <button type="button" data-verdict="m">maybe [m]</button>
    </div>
    <textarea id="specimen-note" rows="2" placeholder="musing — immutable human note (optional)" aria-label="Reaction note"></textarea>
  </section>

  <section class="panel" id="worldview-card">
    <strong>Opt-In Ratified Worldview (Private-Full Only)</strong>
    <p class="muted">Worldview is never inferred passively and is omitted from public-card &amp; scoped lenses by default.</p>
    <div class="row">
      <input id="wv-posture" type="text" placeholder="epistemic posture" aria-label="Epistemic posture" style="flex:1">
      <input id="wv-redline" type="text" placeholder="rhetorical red line" aria-label="Rhetorical red line" style="flex:1">
      <button type="button" id="wv-save">ratify worldview</button>
    </div>
  </section>

  <section class="panel">
    <strong>Live TASTE.md Preview</strong>
    <pre id="taste-md">${escapeHtml(tasteMdPreview || "No compiled snapshot yet. Click 'compile snapshot'.")}</pre>
  </section>
</main>
<script>
const $ = (id) => document.getElementById(id);
let currentPair = ${JSON.stringify(initialPair)};
let shownAt = Date.now();
let currentSpecimen = null;
let specimenShownAt = Date.now();
const proj = () => $("project").value;

async function postJson(url, body) {
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error || String(r.status));
  return j;
}

async function loadNextPair() {
  const r = await fetch("/api/rorschach/next?project=" + encodeURIComponent(proj()));
  const data = await r.json();
  currentPair = data.pair;
  $("dim-label").textContent = "dimension: " + currentPair.dimension;
  $("svg-a").innerHTML = data.svgA;
  $("svg-b").innerHTML = data.svgB;
  $("label-a").textContent = currentPair.stimulusA.label;
  $("label-b").textContent = currentPair.stimulusB.label;
  shownAt = Date.now();
}

async function submitChoice(choice) {
  try {
    const latencyMs = Math.max(0, Date.now() - shownAt);
    await postJson("/api/rorschach/trial", {
      project: proj(),
      stimulusA: currentPair.stimulusA,
      stimulusB: currentPair.stimulusB,
      choice,
      latencyMs,
    });
    $("status").textContent = "recorded " + choice + " (" + latencyMs + "ms)";
    await loadNextPair();
  } catch (e) {
    $("status").textContent = "error: " + e.message;
  }
}

async function loadSpecimen() {
  const r = await fetch("/api/feed?project=" + encodeURIComponent(proj()) + "&n=1");
  const items = await r.json();
  currentSpecimen = items[0] || null;
  specimenShownAt = Date.now();
  $("specimen-meta").textContent = currentSpecimen
    ? currentSpecimen.modality + " · " + (currentSpecimen.title || currentSpecimen.id)
    : "queue empty — drop a quote or public URL above";
}

$("pick-a").onclick = () => submitChoice("prefer_a");
$("pick-b").onclick = () => submitChoice("prefer_b");
$("reject-both").onclick = () => submitChoice("reject_both");
$("skip-pair").onclick = () => submitChoice("skip");
$("compile-btn").onclick = async () => {
  try {
    const res = await postJson("/api/compile", { project: proj() });
    $("taste-md").textContent = res.markdown;
    $("status").textContent = "compiled snapshot v" + res.version;
  } catch (e) {
    $("status").textContent = "compile error: " + e.message;
  }
};
$("drop-btn").onclick = async () => {
  const raw = $("drop-input").value.trim();
  if (!raw) return;
  const payload = /^https?:\\/\\//i.test(raw)
    ? { project: proj(), url: raw, title: $("drop-title").value.trim() || undefined }
    : { project: proj(), text: raw, title: $("drop-title").value.trim() || undefined };
  try {
    await postJson("/api/items", payload);
    $("drop-input").value = "";
    $("drop-title").value = "";
    $("status").textContent = "queued specimen";
    await loadSpecimen();
  } catch (e) {
    $("status").textContent = "drop error: " + e.message;
  }
};
document.querySelectorAll("[data-verdict]").forEach((btn) => {
  btn.onclick = async () => {
    if (!currentSpecimen) return;
    try {
      await postJson("/api/reactions", {
        project: proj(),
        item_id: currentSpecimen.id,
        verdict: btn.dataset.verdict,
        note: $("specimen-note").value.trim(),
        dwell_ms: Math.max(0, Date.now() - specimenShownAt),
      });
      $("specimen-note").value = "";
      $("status").textContent = "reaction saved";
      await loadSpecimen();
    } catch (e) {
      $("status").textContent = "reaction error: " + e.message;
    }
  };
});
$("wv-save").onclick = async () => {
  const posture = $("wv-posture").value.trim();
  const redline = $("wv-redline").value.trim();
  if (!posture && !redline) return;
  try {
    await postJson("/api/worldview", {
      schemaVersion: 1,
      sensitivity: "private-full",
      ratifiedByUser: true,
      ratifiedAt: new Date().toISOString(),
      epistemicPostures: posture ? [{ posture }] : [],
      traditionsAndAnchors: [],
      ethicalCommitments: [],
      rhetoricalRedLines: redline ? [{ pattern: redline }] : [],
      productiveTensions: [],
    });
    $("status").textContent = "worldview ratified (private-full)";
  } catch (e) {
    $("status").textContent = "worldview error: " + e.message;
  }
};
$("project").onchange = () => { location.href = "/?project=" + encodeURIComponent(proj()); };
addEventListener("keydown", (ev) => {
  if (ev.target && ev.target.matches && ev.target.matches("input, textarea, select")) return;
  const k = ev.key.toLowerCase();
  if (k === "1") submitChoice("prefer_a");
  else if (k === "2") submitChoice("prefer_b");
  else if (k === "x") submitChoice("reject_both");
  else if (k === "s") submitChoice("skip");
});
loadSpecimen().catch(() => {});
</script>
</body>
</html>`;
}

export function renderBoardHtml(store: TasteStore, projectId: string): string {
  const items = store.catalogue();
  const reactions = store.effectiveReactions(projectId);
  const card = store.readTasteCard(projectId);

  const cardsHtml = [...reactions]
    .reverse()
    .slice(0, 80)
    .map((r) => {
      const it = items.get(r.item_id);
      const cls = r.verdict === "y" || r.verdict === "n" || r.verdict === "m" ? ` ${r.verdict}` : "";
      const tagsHtml = r.tags.map((t) => `<span class="tag">${escapeHtml(t)}</span>`).join("");
      return `<article class="entry${cls}">
        <strong>${escapeHtml(it?.title ?? r.item_id)}</strong>
        <span class="muted">${escapeHtml(it?.signalDomain ?? "other")} · verdict=${escapeHtml(r.verdict ?? "note")}${r.dwell_ms != null ? ` · ${r.dwell_ms}ms` : ""}</span>
        ${r.note?.text ? `<p>${escapeHtml(r.note.text)}</p>` : ""}
        <div>${tagsHtml}</div>
      </article>`;
    })
    .join("");

  const summary = card
    ? `v${card.version} · ${card.kind} · ${card.claims.length} claims · ${card.proposals.length} ballot proposals`
    : "no compiled snapshot yet";

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>taste-engine · board</title>
<style>${baseCss()}</style>
</head>
<body>
<header>
  <span class="mark" aria-hidden="true"></span>
  <strong>taste-engine · board</strong>
  <span class="muted">${escapeHtml(projectId)} · ${escapeHtml(summary)}</span>
  <nav>
    <a class="tab" href="/?project=${encodeURIComponent(projectId)}">quiet room</a>
    <a class="tab active" href="/board?project=${encodeURIComponent(projectId)}">board</a>
    <a class="tab" href="/snapshots?project=${encodeURIComponent(projectId)}">snapshots</a>
  </nav>
</header>
<main>
  <div class="board-grid">${cardsHtml || `<p class="muted">No reactions recorded in ${escapeHtml(projectId)}.</p>`}</div>
</main>
</body>
</html>`;
}

export function renderSnapshotsHtml(
  projectId: string,
  versions: readonly number[],
  latestCard: TasteCardV1 | null,
  latestMarkdown: string | null,
): string {
  const versionList = versions
    .map((v) => `<span class="tag">v${v}</span>`)
    .join("");

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>taste-engine · snapshots</title>
<style>${baseCss()}</style>
</head>
<body>
<header>
  <span class="mark" aria-hidden="true"></span>
  <strong>taste-engine · snapshots</strong>
  <span class="muted">${escapeHtml(projectId)}</span>
  <nav>
    <a class="tab" href="/?project=${encodeURIComponent(projectId)}">quiet room</a>
    <a class="tab" href="/board?project=${encodeURIComponent(projectId)}">board</a>
    <a class="tab active" href="/snapshots?project=${encodeURIComponent(projectId)}">snapshots</a>
  </nav>
</header>
<main>
  <section class="panel">
    <strong>Versioned Snapshots (${versions.length})</strong>
    <div>${versionList || `<span class="muted">none compiled yet</span>`}</div>
    ${latestCard ? `<pre>${escapeHtml(JSON.stringify(latestCard, null, 2))}</pre>` : ""}
  </section>
  <section class="panel">
    <strong>Canonical TASTE.md</strong>
    <pre>${escapeHtml(latestMarkdown ?? "No snapshot markdown available.")}</pre>
  </section>
</main>
</body>
</html>`;
}
