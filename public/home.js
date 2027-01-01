/* Dafeild gallery home. All text from the server is set with textContent, never as HTML. */
(() => {
const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...kids.filter(Boolean));
  return node;
};
const KEYS = [["geminiKey", "Google Gemini"], ["openaiKey", "OpenAI"], ["runwayKey", "Runway"], ["falKey", "Fal.ai"], ["replicateKey", "Replicate"], ["hfToken", "Hugging Face token"], ["comfyUrl", "ComfyUI address"]];
const PAID = ["geminiKey", "openaiKey", "runwayKey", "falKey", "replicateKey"];
let data = { generations: [], timeline: [], soulIds: [], movies: [], models: [], cameraPresets: [], colorGradingLuts: [] };
// Tap one to fill the prompt
const IDEAS = [
  ["Neon detective", "A detective walks a rain-soaked neon alley at night", "dolly-in"],
  ["Sky garden", "A glass garden floating above golden clouds at sunrise", "crane-up"],
  ["Product shot", "A luxury watch floating in soft studio light, gears turning", "orbit-360"],
  ["Deep forest", "A fox crosses a snowy forest as fog rolls in", "fpv-drone"]
];
let camera = "dolly-in";
let mode = "scene";
let open = null; // scene in the player
const pending = []; // renders in progress
const apiKeys = () => JSON.parse(localStorage.getItem("dafeild_api_keys") || "{}");

function toast(message, kind = "info") {
  const t = el("div", { className: `toast ${kind}`, textContent: message });
  $("toasts").append(t);
  setTimeout(() => t.remove(), 7000);
}

async function api(url, body, method = body === undefined ? "GET" : "POST") {
  let res;
  try {
    res = await fetch(url, { method, headers: body === undefined ? {} : { "Content-Type": "application/json", Prefer: "respond-async" }, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch (_) {
    throw new Error("Cannot reach the studio server. Is it still running?");
  }
  // Renders run as background jobs, so a host's request time limit cannot cut them off
  if (res.status === 202) {
    const { jobId } = await res.json();
    for (let misses = 0; ; ) {
      await new Promise((r) => setTimeout(r, 2000));
      const poll = await fetch(`/api/jobs/${jobId}`).catch(() => null);
      const job = poll && (await poll.json().catch(() => null));
      if (!job || (!poll.ok && poll.status !== 404)) {
        if (++misses > 15) throw new Error("Lost contact with the studio. Reload to check your scenes.");
        continue;
      }
      if (job.error) throw new Error(job.error);
      misses = 0;
      if (!job.done) continue;
      if (job.status >= 400 || job.body.error) throw new Error(job.body.error || `Request failed (HTTP ${job.status})`);
      return job.body;
    }
  }
  const out = await res.json().catch(() => ({}));
  if (!res.ok || out.error) throw new Error(out.error || `Request failed (HTTP ${res.status})`);
  return out;
}

/** Runs a button's job once at a time and reports failures. */
async function busy(button, job) {
  const label = button.textContent;
  button.disabled = true;
  button.textContent = "Working…";
  try { await job(); } catch (err) { toast(err.message, "error"); }
  button.disabled = false;
  button.textContent = label;
}

async function refresh() {
  data = await api("/api/catalog");
  render();
  // The demo scenes render in the background on first launch
  clearTimeout(refresh.timer);
  if (data.generations.some((g) => !g.mp4Url)) refresh.timer = setTimeout(() => refresh().catch(() => {}), 5000);
}

function fillSelect(select, items, first) {
  const keep = select.value;
  select.replaceChildren(...(first ? [el("option", { value: "", textContent: first })] : []),
    ...items.map((i) => el("option", { value: i.id, textContent: i.name.split("(")[0].trim() })));
  if ([...select.options].some((o) => o.value === keep)) select.value = keep;
}

function sceneCard(clip) {
  const video = el("video", { muted: true, loop: true, playsInline: true, preload: "none", poster: clip.frameUrl || "" });
  if (clip.mp4Url) video.src = clip.mp4Url;
  const card = el("article", { className: "card", tabIndex: 0 }, video,
    el("button", { className: "tag", textContent: "Remix", onclick: (e) => { e.stopPropagation(); remix(clip); } }),
    el("div", { className: "caption" }, el("b", { textContent: clip.prompt }),
      el("small", { textContent: !clip.mp4Url ? "Rendering…" : clip.isPreview ? "Preview · not AI video" : clip.providerUsed || "" })));
  card.onmouseenter = () => video.src && video.play().catch(() => {});
  card.onmouseleave = () => video.pause();
  card.onclick = () => clip.mp4Url && show(clip);
  card.onkeydown = (e) => e.key === "Enter" && card.onclick();
  return card;
}

function render() {
  fillSelect($("character"), data.soulIds, "No character");
  fillSelect($("look"), data.colorGradingLuts);
  const firstLoad = !$("model").options.length;
  fillSelect($("model"), data.models);
  if (firstLoad) $("model").value = "google-gemini-omni-free";
  renderPresets();
  const waiting = pending.map((p) => el("article", { className: "card waiting" },
    el("div", { className: "caption" }, el("b", { textContent: p.prompt }), el("small", { className: "elapsed", textContent: "Rendering…" }))));
  const scenes = data.generations.map(sceneCard);
  $("grid").replaceChildren(...waiting, ...scenes);
  if (!waiting.length && !scenes.length) $("grid").append(el("p", { className: "muted", textContent: "Nothing yet. Describe a scene above." }));
  renderMovie();
  renderSouls();
  updateCost();
}

function renderPresets() {
  const poster = data.generations.find((g) => g.frameUrl)?.frameUrl;
  $("presets").replaceChildren(...data.cameraPresets.map((c) => {
    const { x = 0, y = 0, z = 0, rot = 0 } = c.vec || {};
    const art = el("span", { className: "art" });
    if (poster) art.style.backgroundImage = `url("${poster}")`;
    // A small looping illustration of the move, built from the preset's own vector
    art.animate?.([{ transform: "scale(1.5)" }, { transform: `scale(${1.5 + z * 0.25}) translate(${-x * 6}%, ${y * 6}%) rotate(${rot}deg)` }],
      { duration: 2200, iterations: Infinity, direction: "alternate", easing: "ease-in-out" });
    return el("button", { type: "button", className: `preset${c.id === camera ? " on" : ""}`, onclick: () => { camera = c.id; renderPresets(); } },
      el("span", { className: "frame" }, art), el("span", { textContent: c.name }));
  }));
}

function updateCost() {
  const model = data.models.find((m) => m.id === $("model").value);
  const keys = apiKeys();
  const paid = data.paidKeysOnServer || PAID.some((k) => keys[k]);
  $("cost").textContent = paid && model?.costPerClipUsd
    ? `About $${model.costPerClipUsd.toFixed(2)} per scene, billed by the provider`
    : paid ? "A provider key is set; the provider may charge" : "Free: free cloud GPU, or a preview if it is unavailable";
}

const readImage = (input) => new Promise((resolve, reject) => {
  const file = input.files[0];
  if (!file) return resolve(null);
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result);
  reader.onerror = () => reject(new Error("Could not read that image."));
  reader.readAsDataURL(file);
});

async function settings() {
  return {
    standalone: true,
    modelId: $("model").value,
    cameraStack: [camera],
    soulId: $("character").value || null,
    lutId: $("look").value,
    aspectRatio: $("aspect").value,
    durationSec: Number($("duration").value),
    renderQuality: $("quality").value,
    dialogueText: $("dialogue").value.trim(),
    voiceId: $("voice").value,
    keyframeDataUrl: await readImage($("photo")),
    endFrameDataUrl: await readImage($("endPhoto")),
    apiKeys: apiKeys()
  };
}

async function generate(prompt, options) {
  const job = { prompt, started: Date.now() };
  pending.push(job);
  render();
  const tick = setInterval(() => {
    const node = document.querySelectorAll(".waiting .elapsed")[pending.indexOf(job)];
    if (node) node.textContent = `Rendering… ${Math.round((Date.now() - job.started) / 1000)}s`;
  }, 1000);
  try {
    const out = await api("/api/generate", { ...options, prompt });
    if (out.clip.notice) toast(out.clip.notice, "warn");
    data.generations = out.generations;
    return out.clip;
  } finally {
    clearInterval(tick);
    pending.splice(pending.indexOf(job), 1);
    render();
  }
}

/** Script mode: one editable card per sentence, rendered in order into the movie. */
function planScript(text) {
  const lines = text.split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter((s) => s.length > 3).slice(0, 8);
  if (!lines.length) return toast("Write a few sentences first.", "warn");
  const box = $("sceneCards");
  const areas = lines.map((line, i) => el("label", { className: "scene-card" }, el("b", { textContent: `Scene ${i + 1}` }), el("textarea", { rows: 3, value: line })));
  const go = el("button", { type: "button", className: "primary", textContent: `Render ${lines.length} scenes` });
  go.onclick = () => busy(go, async () => {
    const options = await settings();
    // Dialogue and photos belong to single scenes, not to every card
    Object.assign(options, { dialogueText: "", keyframeDataUrl: null, endFrameDataUrl: null });
    for (const card of areas.filter((a) => a.isConnected && !a.dataset.done)) {
      const prompt = card.querySelector("textarea").value.trim();
      if (!prompt) continue;
      const clip = await generate(prompt, options);
      await api("/api/timeline", { action: "append", clipId: clip.id });
      card.dataset.done = "1";
    }
    box.hidden = true;
    await refresh();
    view("movie");
  });
  box.replaceChildren(el("p", { className: "muted", textContent: "Edit the plan, then render. Nothing is made until you press the button." }), el("div", { className: "scene-list" }, ...areas), go);
  box.hidden = false;
}

function remix(clip) {
  if ($("player").open) $("player").close();
  view("create");
  setMode("scene");
  $("prompt").value = clip.prompt;
  $("dialogue").value = clip.dialogueText || "";
  if (clip.dialogueText) panel("voiceToggle", "voiceRow", true);
  $("voice").value = clip.voiceId || "";
  camera = clip.cameraStack?.[0]?.id || camera;
  for (const [id, value] of [["model", clip.modelId], ["character", clip.soul?.id || ""], ["look", clip.lut?.id], ["aspect", clip.aspectRatio], ["quality", clip.renderQuality]]) {
    if ([...$(id).options].some((o) => o.value === value)) $(id).value = value;
  }
  renderPresets();
  updateCost();
  window.scrollTo({ top: 0, behavior: "smooth" });
  $("prompt").focus({ preventScroll: true });
}

function show(clip) {
  open = clip;
  $("playerVideo").src = `${clip.mp4Url}?v=${clip.surgicalRetakeHistory?.length || 0}`;
  $("playerTitle").textContent = clip.prompt;
  $("playerMeta").textContent = [clip.isPreview ? "Preview · not AI video" : clip.providerUsed, `${clip.durationSec}s`, clip.aspectRatio, clip.notice].filter(Boolean).join(" · ");
  $("download").href = clip.mp4Url;
  $("retakeTo").value = Math.min(3, clip.durationSec);
  if (!$("player").open) $("player").showModal();
  $("playerVideo").play().catch(() => {});
}

function download(url) {
  el("a", { href: url, download: "" }).click();
}

function renderMovie() {
  const entries = data.timeline;
  $("movieCount").textContent = entries.length ? `(${entries.length})` : "";
  const arrange = async () => {
    try {
      data.timeline = (await api("/api/timeline", { action: "arrange", items: data.timeline })).timeline;
    } catch (err) { toast(err.message, "error"); }
    renderMovie();
  };
  $("timeline").replaceChildren(...entries.map((entry, i) => {
    const clip = data.generations.find((g) => g.id === entry.clipId);
    const move = (by) => { const [item] = entries.splice(i, 1); entries.splice(i + by, 0, item); arrange(); };
    const trim = (key, value, label) => el("label", {}, label, el("input", { type: "number", min: 0, step: 0.5, value, onchange: (e) => { entry[key] = Number(e.target.value); arrange(); } }));
    const transition = el("select", { className: "pill", onchange: (e) => { entry.transition = e.target.value; arrange(); } },
      ...[["cut", "Cut"], ["cross-dissolve", "Dissolve"], ["whip-stitch", "Whip"]].map(([value, textContent]) => el("option", { value, textContent })));
    transition.value = entry.transition || "cut";
    return el("li", {},
      el("img", { src: clip?.frameUrl || "", alt: "" }),
      el("span", { className: "grow", textContent: entry.prompt }),
      trim("trimIn", entry.trimIn || 0, "From "), trim("trimOut", entry.trimOut || entry.durationSec, "To "), transition,
      el("button", { className: "pill", textContent: "↑", ariaLabel: "Move up", disabled: i === 0, onclick: () => move(-1) }),
      el("button", { className: "pill", textContent: "↓", ariaLabel: "Move down", disabled: i === entries.length - 1, onclick: () => move(1) }),
      el("button", { className: "pill", textContent: "Remove", onclick: async () => {
        try { await api("/api/timeline", { action: "remove", timelineId: entry.timelineId }); await refresh(); } catch (err) { toast(err.message, "error"); }
      } }));
  }));
  if (!entries.length) $("timeline").append(el("li", { className: "muted", textContent: "Open a scene and choose “Add to movie”." }));
  $("stitch").disabled = !entries.length;
  $("movies").replaceChildren(...(data.movies || []).map((m) => el("article", { className: "card" },
    el("video", { src: m.mp4Url, controls: true, preload: "metadata" }), el("div", { className: "caption static" }, el("b", { textContent: m.title }), el("a", { href: m.mp4Url, download: "", textContent: "Download" })))));
}

function renderSouls() {
  $("souls").replaceChildren(...data.soulIds.map((s) => el("article", { className: "soul" },
    s.photoUrl ? el("img", { src: s.photoUrl, alt: s.name }) : null,
    el("b", { textContent: s.name }), el("p", { textContent: s.appearancePrompt || s.role }),
    el("button", { className: "pill", textContent: "Delete", onclick: async () => {
      if (!confirm(`Delete ${s.name}?`)) return;
      try { await api(`/api/soul-id/${encodeURIComponent(s.id)}`, undefined, "DELETE"); await refresh(); } catch (err) { toast(err.message, "error"); }
    } }))));
}

function view(name) {
  for (const v of ["create", "movie", "characters"]) $(`view-${v}`).hidden = v !== name;
  document.querySelectorAll("[data-view]").forEach((b) => b.classList.toggle("on", b.dataset.view === name));
}

/** Opens or closes one of the prompt box's optional rows. */
function panel(button, row, open = $(row).hidden) {
  $(row).hidden = !open;
  $(button).setAttribute("aria-expanded", String(open));
  $(button).classList.toggle("on", open);
}

function setMode(next) {
  mode = next;
  document.querySelectorAll("[data-mode]").forEach((b) => b.classList.toggle("on", b.dataset.mode === next));
  $("prompt").placeholder = next === "scene" ? "What do you want to see?" : "Paste a short story. Each sentence becomes a scene (up to 8).";
  $("prompt").rows = next === "scene" ? 2 : 5;
  $("createBtn").textContent = next === "scene" ? "Create" : "Plan scenes";
  $("voiceToggle").hidden = next !== "scene";
  if (next !== "scene") panel("voiceToggle", "voiceRow", false);
  $("sceneCards").hidden = true;
}

function wire() {
  $("ideas").replaceChildren(...IDEAS.map(([name, prompt, move]) => el("button", { type: "button", className: "pill", textContent: name, onclick: () => {
    setMode("scene");
    $("prompt").value = prompt;
    camera = move;
    renderPresets();
    $("prompt").focus();
  } })));
  document.querySelectorAll("[data-view]").forEach((b) => (b.onclick = () => view(b.dataset.view)));
  document.querySelectorAll("[data-mode]").forEach((b) => (b.onclick = () => setMode(b.dataset.mode)));
  $("model").onchange = updateCost;
  $("voiceToggle").onclick = () => panel("voiceToggle", "voiceRow");
  $("moreToggle").onclick = () => panel("moreToggle", "more");
  for (const id of ["photo", "endPhoto", "soulPhoto"]) $(id).onchange = (e) => e.target.parentElement.classList.toggle("on", e.target.files.length > 0);
  // A photo of a person needs their permission
  $("soulPhoto").addEventListener("change", (e) => {
    $("consentRow").hidden = !e.target.files.length;
    $("consent").required = e.target.files.length > 0;
  });
  $("soulForm").addEventListener("reset", () => { $("consentRow").hidden = true; $("consent").required = false; });

  $("createForm").onsubmit = async (e) => {
    e.preventDefault();
    const prompt = $("prompt").value.trim();
    if (!prompt) return toast("Describe what you want to see.", "warn");
    if (mode === "script") return planScript(prompt);
    try {
      const options = await settings();
      $("prompt").value = "";
      await generate(prompt, options);
    } catch (err) {
      $("prompt").value ||= prompt;
      toast(err.message, "error");
    }
  };
  $("prompt").onkeydown = (e) => {
    if (e.key === "Enter" && !e.shiftKey && mode === "scene") { e.preventDefault(); $("createForm").requestSubmit(); }
  };
  $("hear").onclick = (e) => busy(e.target, async () => {
    const res = await fetch("/api/speak", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: $("dialogue").value, voiceId: $("voice").value, soulId: $("character").value, apiKeys: apiKeys() }) });
    if (!res.ok) throw new Error((await res.json()).error);
    await new Audio(URL.createObjectURL(await res.blob())).play();
  });

  document.querySelector("[data-close]").onclick = () => $("player").close();
  $("player").onclose = () => $("playerVideo").pause();
  $("remix").onclick = () => remix(open);
  $("addToMovie").onclick = (e) => busy(e.target, async () => {
    await api("/api/timeline", { action: "append", clipId: open.id });
    await refresh();
    toast("Added to your movie.");
  });
  $("vertical").onclick = (e) => busy(e.target, async () => download((await api("/api/export/vertical", { clipId: open.id })).mp4Url));
  $("remove").onclick = (e) => confirm("Delete this scene and its files?") && busy(e.target, async () => {
    await api(`/api/generations/${encodeURIComponent(open.id)}`, undefined, "DELETE");
    $("player").close();
    await refresh();
  });
  $("retakeForm").onsubmit = (e) => {
    e.preventDefault();
    busy(e.submitter, async () => {
      const id = open.id;
      await api("/api/movie/surgical-retake", { clipId: id, startSec: Number($("retakeFrom").value), endSec: Number($("retakeTo").value), retakeInstruction: $("retakeText").value, apiKeys: apiKeys() });
      await refresh();
      $("retakeText").value = "";
      const clip = data.generations.find((g) => g.id === id);
      if (clip && $("player").open && open.id === id) show(clip);
    });
  };

  $("stitch").onclick = (e) => busy(e.target, async () => { await api("/api/movie/stitch", {}); await refresh(); toast("Your movie is ready."); });
  $("trailer").onclick = (e) => busy(e.target, async () => download((await api("/api/export/trailer", {})).mp4Url));
  $("soulForm").onsubmit = (e) => {
    e.preventDefault();
    busy(e.submitter, async () => {
      await api("/api/soul-id", { name: $("soulName").value, appearancePrompt: $("soulLook").value, photoDataUrl: await readImage($("soulPhoto")) });
      e.target.reset();
      $("soulPhoto").parentElement.classList.remove("on");
      await refresh();
    });
  };
  $("settingsBtn").onclick = () => {
    const keys = apiKeys();
    $("keyFields").replaceChildren(...KEYS.map(([id, label]) => el("label", {}, label, el("input", { name: id, type: id === "comfyUrl" ? "url" : "password", value: keys[id] || "", autocomplete: "off" }))));
    $("settings").returnValue = "";
    $("settings").showModal();
  };
  $("settings").onclose = () => {
    if ($("settings").returnValue !== "save") return;
    const entries = [...new FormData($("keysForm"))].map(([k, v]) => [k, v.trim()]).filter(([, v]) => v);
    localStorage.setItem("dafeild_api_keys", JSON.stringify(Object.fromEntries(entries)));
    updateCost();
  };
}

window.dafeildAuth.then((signedIn) => {
  if (!signedIn) return;
  wire();
  refresh().catch((err) => toast(err.message, "error"));
});
})();
