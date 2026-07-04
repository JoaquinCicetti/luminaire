/* ============================================================
   LUMINAIRE — Tuya light console (frontend logic)
   Vanilla ES module. Talks to the backend over the API.md contract.
   ============================================================ */

// ---------------- App state ----------------
const state = {
  devices: [],
  groups: [],
  scenes: loadScenes(),
  tab: "dashboard",
  // Polling pauses while `busy` (dragging a slider or a modal is open) so
  // we never yank the UI out from under the user mid-interaction.
  busy: false,
  loaded: false,
};

const SCENES_KEY = "tuya-light.scenes";
const POLL_MS = 10000;
const DEBOUNCE_MS = 200;

// ---------------- Tiny DOM helpers ----------------
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])
  );

// ---------------- API layer ----------------
// Every call resolves to parsed JSON or throws an Error carrying the
// backend's {error} message plus a `.status` (503 => device offline).
async function api(path, opts = {}) {
  const res = await fetch(path, {
    headers: opts.body ? { "Content-Type": "application/json" } : undefined,
    ...opts,
  });
  let data = null;
  try {
    data = await res.json();
  } catch {
    /* some 204/empty responses */
  }
  if (!res.ok) {
    const err = new Error((data && data.error) || `Request failed (${res.status})`);
    err.status = res.status;
    throw err;
  }
  return data;
}

const jsonBody = (obj) => ({ method: "POST", body: JSON.stringify(obj) });

// ---------------- Colour math (hex <-> HSV) ----------------
// Native <input type="color"> speaks hex; the backend speaks HSV
// (h:0-360, s/v:0-100). These two functions bridge the gap.

function hexToHsv(hex) {
  hex = hex.replace("#", "");
  const r = parseInt(hex.slice(0, 2), 16) / 255;
  const g = parseInt(hex.slice(2, 4), 16) / 255;
  const b = parseInt(hex.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;

  let h = 0;
  if (d !== 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  const s = max === 0 ? 0 : d / max;
  const v = max;
  return { h: Math.round(h), s: Math.round(s * 100), v: Math.round(v * 100) };
}

function hsvToHex(h, s, v) {
  s /= 100;
  v /= 100;
  const c = v * s; // chroma
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = v - c;
  let r, g, b;
  if (h < 60) [r, g, b] = [c, x, 0];
  else if (h < 120) [r, g, b] = [x, c, 0];
  else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c];
  else if (h < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const to = (n) =>
    Math.round((n + m) * 255)
      .toString(16)
      .padStart(2, "0");
  return "#" + to(r) + to(g) + to(b);
}

// The colour that a card "emits". RGB devices glow their live colour;
// white devices glow along a warm->cool ramp based on temperature.
function glowColor(dev) {
  const st = dev.state;
  if (!dev.online || !st || !st.on) return "#3a3f4d";
  if (dev.type === "white") {
    const t = st.temperature ?? 50;
    return hsvToHex(t < 50 ? 35 : 210, 55, 90); // warm below mid, cool above
  }
  const c = st.color;
  if (c && c.s != null) return hsvToHex(c.h || 0, Math.max(c.s, 25), Math.max(c.v, 40));
  return "#ffcf70";
}

// ---------------- Debounce (keyed) ----------------
// Slider/colour inputs fire continuously; we coalesce per (device+control)
// so the backend sees at most one request every DEBOUNCE_MS.
const timers = new Map();
function debounced(key, fn) {
  clearTimeout(timers.get(key));
  timers.set(key, setTimeout(fn, DEBOUNCE_MS));
}

// ---------------- Toasts ----------------
function toast(msg, type = "info") {
  const el = document.createElement("div");
  el.className = `toast ${type}`;
  el.innerHTML = `<span>${esc(msg)}</span>`;
  $("#toasts").appendChild(el);
  setTimeout(() => {
    el.classList.add("is-leaving");
    setTimeout(() => el.remove(), 250);
  }, 3600);
}

// Wrap an async control action so offline (503) and errors surface uniformly.
async function guard(promise, okMsg) {
  try {
    const r = await promise;
    if (okMsg) toast(okMsg, "ok");
    return r;
  } catch (e) {
    toast(e.status === 503 ? "Device is offline" : e.message, "err");
    throw e;
  }
}

// ---------------- Data fetching ----------------
async function refreshDevices({ silent = false } = {}) {
  try {
    const { devices } = await api("/api/devices");
    state.devices = devices || [];
    state.loaded = true;
    updateOnlineCount();
    if (state.tab === "dashboard") renderDashboard();
    if (state.tab === "groups") renderGroups(); // member state may show
    if (state.tab === "settings") renderSettings();
  } catch (e) {
    if (!silent) toast(`Could not load devices: ${e.message}`, "err");
    state.loaded = true;
    if (state.tab === "dashboard") renderDashboard();
  }
}

async function refreshGroups() {
  try {
    const { groups } = await api("/api/groups");
    state.groups = groups || [];
    if (state.tab === "groups") renderGroups();
  } catch (e) {
    toast(`Could not load groups: ${e.message}`, "err");
  }
}

function updateOnlineCount() {
  const on = state.devices.filter((d) => d.online).length;
  $("#onlineCount").textContent = `${on}/${state.devices.length} online`;
}

// ---------------- Optimistic local patch ----------------
// Update our cached copy so the UI reflects a change instantly, then the
// server response (or next poll) reconciles it.
function patchDevice(id, patch) {
  const d = state.devices.find((x) => x.id === id);
  if (!d) return;
  d.state = { ...(d.state || {}), ...patch };
  if (state.tab === "dashboard") renderDashboard();
}
function applyServerDevice(dev) {
  const i = state.devices.findIndex((x) => x.id === dev.id);
  if (i >= 0) state.devices[i] = dev;
  updateOnlineCount();
}

/* ============================================================
   DASHBOARD
   ============================================================ */
function renderDashboard() {
  const grid = $("#deviceGrid");

  if (!state.loaded) {
    grid.innerHTML = Array.from({ length: 3 }, () => `<div class="skeleton"></div>`).join("");
    return;
  }
  if (state.devices.length === 0) {
    grid.innerHTML = emptyState(
      "◍",
      "No fixtures yet",
      "Add a device in Settings, or run Discover to find bulbs on your network.",
      `<button class="btn btn--primary" data-empty="discover">Run Discover</button>`
    );
    return;
  }

  grid.innerHTML = state.devices.map(deviceCard).join("");
}

function deviceCard(dev) {
  const st = dev.state || {};
  const on = !!st.on;
  const online = dev.online;
  const lit = online && on;
  const glow = glowColor(dev);
  const isRgb = dev.type === "rgb";
  const bright = st.brightness ?? 0;
  const temp = st.temperature ?? 50;
  const hex = isRgb && st.color ? hsvToHex(st.color.h || 0, st.color.s || 0, st.color.v || 0) : "#ffcf70";

  const needsKey = !dev.key;
  // Controls stay interactive even when a device is offline or keyless — the
  // command will just fail with a toast until a valid key is set.
  const disabled = "";

  return `
  <article class="card ${lit ? "is-lit" : ""} ${online ? "" : "is-offline"}"
           style="--glow:${glow}" data-id="${esc(dev.id)}">
    <div class="card__top">
      <div>
        <h3 class="card__name">${esc(dev.name)}</h3>
        <div class="card__meta">
          ${
            needsKey
              ? `<span class="dot is-nokey" title="No local key — staged only">Needs key</span>`
              : `<span class="dot ${online ? "is-online" : "is-offline"}">${online ? "Online" : "Offline"}</span>`
          }
          <span>${esc(dev.ip)}</span>
          <span class="badge">${esc(dev.type)}</span>
        </div>
      </div>
      <button class="power ${on ? "is-on" : ""}" data-action="power" ${disabled}
              aria-pressed="${on}" aria-label="Toggle power" title="Toggle power"></button>
    </div>

    <div class="controls">
      <div class="control">
        <div class="control__head"><span>Brightness</span><span class="control__val" data-val="brightness">${bright}%</span></div>
        <input type="range" class="slider slider--bright" min="0" max="100" value="${bright}"
               data-control="brightness" ${disabled} aria-label="Brightness">
      </div>

      <div class="control">
        <div class="control__head"><span>Warmth</span><span class="control__val" data-val="temperature">${temp}%</span></div>
        <input type="range" class="slider slider--temp" min="0" max="100" value="${temp}"
               data-control="temperature" ${disabled} aria-label="Colour temperature">
      </div>

      ${
        isRgb
          ? `<div class="control">
               <div class="control__head"><span>Colour</span><span class="color-hex" data-val="color">${hex.toUpperCase()}</span></div>
               <div class="color-row">
                 <span class="color-swatch" style="background:${hex}">
                   <input type="color" value="${hex}" data-control="color" ${disabled} aria-label="Pick colour">
                 </span>
                 <span class="control__val" style="opacity:.7">Tap to change hue</span>
               </div>
             </div>`
          : ""
      }
    </div>
  </article>`;
}

// ---- Dashboard interactions (event delegation) ----
function wireDashboard() {
  const grid = $("#deviceGrid");

  grid.addEventListener("click", (e) => {
    const empty = e.target.closest("[data-empty=discover]");
    if (empty) return openDiscover();

    const btn = e.target.closest('[data-action="power"]');
    if (!btn) return;
    const id = btn.closest(".card").dataset.id;
    const dev = state.devices.find((d) => d.id === id);
    const next = !(dev.state && dev.state.on);
    patchDevice(id, { on: next }); // optimistic
    guard(api(`/api/devices/${id}/power`, jsonBody({ on: next })))
      .then((r) => r && applyServerDevice(r.device))
      .catch(() => refreshDevices({ silent: true }));
  });

  // Live label updates + debounced sends for sliders.
  grid.addEventListener("input", (e) => {
    const input = e.target;
    const control = input.dataset.control;
    if (!control) return;
    const card = input.closest(".card");
    const id = card.dataset.id;

    if (control === "brightness" || control === "temperature") {
      const v = +input.value;
      $(`[data-val="${control}"]`, card).textContent = v + "%";
      debounced(`${id}:${control}`, () => {
        patchDevice(id, { [control]: v });
        guard(api(`/api/devices/${id}/${control}`, jsonBody({ [control]: v })))
          .then((r) => r && applyServerDevice(r.device))
          .catch(() => {});
      });
    }

    if (control === "color") {
      const hex = input.value;
      card.style.setProperty("--glow", hex);
      card.querySelector(".color-swatch").style.background = hex;
      $(`[data-val="color"]`, card).textContent = hex.toUpperCase();
      const { h, s, v } = hexToHsv(hex);
      debounced(`${id}:color`, () => {
        patchDevice(id, { color: { h, s, v }, on: true });
        guard(api(`/api/devices/${id}/color`, jsonBody({ h, s, v })))
          .then((r) => r && applyServerDevice(r.device))
          .catch(() => {});
      });
    }
  });

  // Pause polling while a slider is actively engaged.
  grid.addEventListener("pointerdown", (e) => {
    if (e.target.matches("input.slider")) setBusy(true);
  });
}

// Any pointer release ends the "busy" (drag) window globally.
window.addEventListener("pointerup", () => {
  if (!isModalOpen()) setBusy(false);
});

function setBusy(v) {
  state.busy = v;
  $("#pollPulse").classList.toggle("is-paused", v);
}

/* ============================================================
   GROUPS
   ============================================================ */
function renderGroups() {
  const grid = $("#groupGrid");
  if (state.groups.length === 0) {
    grid.innerHTML = emptyState(
      "⬡",
      "No groups yet",
      "Bundle several fixtures so one control drives them all.",
      `<button class="btn btn--primary" data-empty="new-group">Create a group</button>`
    );
    return;
  }
  grid.innerHTML = state.groups.map(groupCard).join("");
}

function groupCard(g) {
  const names = g.deviceIds
    .map((id) => state.devices.find((d) => d.id === id)?.name || id)
    .join(", ");
  return `
  <article class="card card--group" data-group="${esc(g.id)}">
    <div class="card__top">
      <div>
        <h3 class="card__name">${esc(g.name)}</h3>
        <div class="card__meta"><span>${g.deviceIds.length} fixture${g.deviceIds.length === 1 ? "" : "s"}</span></div>
      </div>
    </div>

    <p class="group__members">${esc(names) || "No fixtures assigned"}</p>

    <div class="controls">
      <div style="display:flex;gap:8px">
        <button class="btn" style="flex:1" data-gaction="on">All on</button>
        <button class="btn" style="flex:1" data-gaction="off">All off</button>
      </div>
      <div class="control">
        <div class="control__head"><span>Brightness</span><span class="control__val" data-gval="brightness">—</span></div>
        <input type="range" class="slider slider--bright" min="0" max="100" value="50" data-gcontrol="brightness">
      </div>
      <div class="control">
        <div class="control__head"><span>Warmth</span><span class="control__val" data-gval="temperature">—</span></div>
        <input type="range" class="slider slider--temp" min="0" max="100" value="50" data-gcontrol="temperature">
      </div>
      <div class="control">
        <div class="control__head"><span>Colour</span></div>
        <div class="color-row">
          <span class="color-swatch" style="background:#ffcf70">
            <input type="color" value="#ffcf70" data-gcontrol="color" aria-label="Group colour">
          </span>
          <span class="control__val" style="opacity:.7">Fan out to all</span>
        </div>
      </div>
      <div class="results" data-results></div>
    </div>

    <div class="card__footer">
      <button class="btn btn--ghost" data-gedit>Edit</button>
      <button class="btn btn--ghost btn--danger" data-gdelete>Delete</button>
    </div>
  </article>`;
}

// Send a fanned-out command and render the per-device results array.
async function sendGroupCommand(gid, action, payload, resultsEl) {
  try {
    const { results } = await api(`/api/groups/${gid}/command`, jsonBody({ action, payload }));
    if (resultsEl) {
      resultsEl.innerHTML = (results || [])
        .map((r) => {
          const name = state.devices.find((d) => d.id === r.id)?.name || r.id;
          return `<div class="result ${r.ok ? "ok" : "err"}"><span class="result__mark"></span>${esc(name)}${
            r.ok ? "" : " — " + esc(r.error || "failed")
          }</div>`;
        })
        .join("");
    }
    const failed = (results || []).filter((r) => !r.ok).length;
    if (failed) toast(`${failed} fixture(s) did not respond`, "err");
    refreshDevices({ silent: true });
  } catch (e) {
    toast(e.message, "err");
  }
}

function wireGroups() {
  const grid = $("#groupGrid");

  grid.addEventListener("click", (e) => {
    if (e.target.closest("[data-empty=new-group]")) return openGroupModal();

    const card = e.target.closest(".card--group");
    if (!card) return;
    const gid = card.dataset.group;
    const results = $("[data-results]", card);

    const ga = e.target.closest("[data-gaction]");
    if (ga) {
      const act = ga.dataset.gaction;
      if (act === "on" || act === "off")
        sendGroupCommand(gid, "power", { on: act === "on" }, results);
      return;
    }
    if (e.target.closest("[data-gedit]")) {
      const g = state.groups.find((x) => x.id === gid);
      return openGroupModal(g);
    }
    if (e.target.closest("[data-gdelete]")) {
      const g = state.groups.find((x) => x.id === gid);
      return confirmModal(`Delete group “${g.name}”?`, async () => {
        await guard(api(`/api/groups/${gid}`, { method: "DELETE" }), "Group deleted");
        refreshGroups();
      });
    }
  });

  grid.addEventListener("input", (e) => {
    const input = e.target;
    const ctl = input.dataset.gcontrol;
    if (!ctl) return;
    const card = input.closest(".card--group");
    const gid = card.dataset.group;
    const results = $("[data-results]", card);

    if (ctl === "brightness" || ctl === "temperature") {
      const v = +input.value;
      $(`[data-gval="${ctl}"]`, card).textContent = v + "%";
      debounced(`g${gid}:${ctl}`, () => sendGroupCommand(gid, ctl, { [ctl]: v }, results));
    }
    if (ctl === "color") {
      const hex = input.value;
      card.querySelector(".color-swatch").style.background = hex;
      const { h, s, v } = hexToHsv(hex);
      debounced(`g${gid}:color`, () => sendGroupCommand(gid, "color", { h, s, v }, results));
    }
  });

  grid.addEventListener("pointerdown", (e) => {
    if (e.target.matches("input.slider")) setBusy(true);
  });
}

/* ============================================================
   SETTINGS (device CRUD)
   ============================================================ */
function renderSettings() {
  const wrap = $("#settingsList");
  if (state.devices.length === 0) {
    wrap.innerHTML = `<div style="padding:0">${emptyState(
      "⚙",
      "No devices configured",
      "Add your first Tuya fixture — you'll need its ID and local key.",
      `<button class="btn btn--primary" data-empty="add-device">Add device</button>`
    )}</div>`;
    return;
  }
  wrap.innerHTML =
    `<div class="drow drow--head">
       <span>Name</span><span class="drow__hide">IP address</span>
       <span class="drow__hide">Version</span><span>Type</span><span></span>
     </div>` +
    state.devices
      .map(
        (d) => `
    <div class="drow" data-id="${esc(d.id)}">
      <div>
        <div class="drow__name">${esc(d.name)}</div>
        <div class="drow__sub">${esc(d.id)}</div>
      </div>
      <div class="drow__mono drow__hide">${esc(d.ip)}</div>
      <div class="drow__mono drow__hide">${esc(d.version)}</div>
      <div><span class="badge">${esc(d.type)}</span></div>
      <div class="drow__actions">
        <button class="icon-btn" data-edit>Edit</button>
        <button class="icon-btn danger" data-delete>Delete</button>
      </div>
    </div>`
      )
      .join("");
}

function wireSettings() {
  $("#settingsList").addEventListener("click", (e) => {
    if (e.target.closest("[data-empty=add-device]")) return openDeviceModal();
    const row = e.target.closest(".drow[data-id]");
    if (!row) return;
    const id = row.dataset.id;
    const dev = state.devices.find((d) => d.id === id);
    if (e.target.closest("[data-edit]")) return openDeviceModal(dev);
    if (e.target.closest("[data-delete]")) {
      return confirmModal(`Delete “${dev.name}”? This removes it from config.`, async () => {
        await guard(api(`/api/devices/${id}`, { method: "DELETE" }), "Device removed");
        refreshDevices();
        renderSettings();
      });
    }
  });
}

// Add/edit form. `dev` present => edit (id locked).
function openDeviceModal(dev = null) {
  const editing = !!dev;
  const d = dev || { id: "", name: "", ip: "", key: "", version: "3.3", type: "rgb" };
  openModal(`
    <h3>${editing ? "Edit device" : "Add device"}</h3>
    <p class="sub">${editing ? "Update this fixture's connection details." : "Enter the fixture's Tuya credentials."}</p>
    <form id="deviceForm">
      <div class="field--row">
        <div class="field">
          <label>Device ID</label>
          <input name="id" value="${esc(d.id)}" ${editing ? "readonly" : ""} placeholder="bf1234…" required>
        </div>
        <div class="field">
          <label>Name</label>
          <input name="name" value="${esc(d.name)}" placeholder="Living Room" required>
        </div>
      </div>
      <div class="field">
        <label>IP address</label>
        <input name="ip" value="${esc(d.ip)}" placeholder="192.168.1.42" required>
      </div>
      <div class="field">
        <label>Local key ${editing ? "(leave blank to keep current)" : "(optional — add later)"}</label>
        <input name="key" type="password" value="${esc(d.key)}" placeholder="${editing ? "••••••••••••" : "16-char key, or leave blank"}">
        <p class="field-hint">Without a key the light is staged but can't be controlled. Get keys via the tuya-cli wizard (see README).</p>
      </div>
      <div class="field--row">
        <div class="field">
          <label>Protocol</label>
          <select name="version">
            ${["3.1", "3.3", "3.4", "3.5"].map((v) => `<option ${v === d.version ? "selected" : ""}>${v}</option>`).join("")}
          </select>
        </div>
        <div class="field">
          <label>Type</label>
          <select name="type">
            <option value="rgb" ${d.type === "rgb" ? "selected" : ""}>RGB (colour)</option>
            <option value="white" ${d.type === "white" ? "selected" : ""}>White (CCT)</option>
          </select>
        </div>
      </div>
      <div class="modal__actions">
        <button type="button" class="btn btn--ghost" data-cancel>Cancel</button>
        <button type="submit" class="btn btn--primary">${editing ? "Save changes" : "Add device"}</button>
      </div>
    </form>
  `);

  $("#deviceForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const body = {
      id: f.get("id").trim(),
      name: f.get("name").trim(),
      ip: f.get("ip").trim(),
      version: f.get("version"),
      type: f.get("type"),
    };
    const key = f.get("key").trim();
    if (key) body.key = key; // omit when blank: preserves stored key on edit, stages keyless on add
    try {
      await api("/api/devices", jsonBody(body));
      closeModal();
      toast(editing ? "Device updated" : "Device added", "ok");
      await refreshDevices();
      renderSettings();
    } catch (err) {
      toast(err.message, "err");
    }
  });
}

/* ============================================================
   DISCOVERY
   ============================================================ */
async function openDiscover() {
  const btn = $("#discoverBtn");
  btn.classList.add("is-scanning");
  btn.disabled = true;
  openModal(`
    <h3>Scanning your network…</h3>
    <p class="sub">Listening for Tuya broadcasts. This takes about six seconds.</p>
    <div style="display:flex;justify-content:center;padding:24px">
      <span class="btn__scan" style="width:34px;height:34px;border-width:3px;border-color:rgba(255,190,90,.25);border-top-color:var(--amber);animation:spin .8s linear infinite"></span>
    </div>
  `, { closable: false });

  try {
    const { found } = await api("/api/discover");
    renderDiscoverResults(found || []);
  } catch (e) {
    openModal(`<h3>Discovery failed</h3><p class="sub">${esc(e.message)}</p>
      <div class="modal__actions"><button class="btn btn--primary" data-cancel>Close</button></div>`);
  } finally {
    btn.classList.remove("is-scanning");
    btn.disabled = false;
  }
}

function renderDiscoverResults(found) {
  if (found.length === 0) {
    openModal(`<h3>No fixtures found</h3>
      <p class="sub">Nothing answered the scan. Make sure bulbs are powered and on the same network.</p>
      <div class="modal__actions"><button class="btn btn--primary" data-cancel>Close</button></div>`);
    return;
  }

  const rows = found
    .map((f) => {
      const known = state.devices.find((d) => d.id === f.id);
      let tag, action;
      if (!known) {
        tag = `<span class="tag tag--new">New</span>`;
        action = `<button class="btn btn--primary" data-add='${esc(JSON.stringify(f))}'>Add</button>`;
      } else if (known.ip !== f.ip) {
        tag = `<span class="tag tag--changed">IP changed</span>`;
        action = `<button class="btn" data-updateip='${esc(JSON.stringify(f))}'>Update IP</button>`;
      } else {
        tag = `<span class="tag tag--known">Configured</span>`;
        action = `<span class="drow__mono">${esc(known.name)}</span>`;
      }
      return `
      <div class="discover-item">
        <div class="discover-item__info">
          <div class="discover-item__id">${esc(f.id)} ${tag}</div>
          <div class="discover-item__sub">${esc(f.ip)} · v${esc(f.version || "?")}</div>
        </div>
        ${action}
      </div>`;
    })
    .join("");

  openModal(`
    <h3>Found ${found.length} fixture${found.length === 1 ? "" : "s"}</h3>
    <p class="sub">Add new bulbs or sync a changed IP into your config.</p>
    <div>${rows}</div>
    <div class="modal__actions"><button class="btn btn--ghost" data-cancel>Done</button></div>
  `);

  // Add-new quick form (only name + key needed; rest prefilled from scan).
  $$("[data-add]", $("#modalBody")).forEach((b) => {
    b.addEventListener("click", () => {
      const f = JSON.parse(b.dataset.add);
      openDeviceModal({ id: f.id, name: "", ip: f.ip, key: "", version: f.version || "3.3", type: "rgb" });
    });
  });
  // Update IP on an existing device (re-post with new IP, key omitted).
  $$("[data-updateip]", $("#modalBody")).forEach((b) => {
    b.addEventListener("click", async () => {
      const f = JSON.parse(b.dataset.updateip);
      const known = state.devices.find((d) => d.id === f.id);
      try {
        await api("/api/devices", jsonBody({
          id: known.id, name: known.name, ip: f.ip, version: known.version, type: known.type,
        }));
        toast(`Updated ${known.name} → ${f.ip}`, "ok");
        await refreshDevices();
        renderDiscoverResults(found.map((x) => (x.id === f.id ? x : x)));
      } catch (e) {
        toast(e.message, "err");
      }
    });
  });
}

/* ============================================================
   GROUPS — create / edit modal
   ============================================================ */
function openGroupModal(group = null) {
  const editing = !!group;
  const g = group || { id: undefined, name: "", deviceIds: [] };
  if (state.devices.length === 0) {
    return openModal(`<h3>Add a device first</h3>
      <p class="sub">Groups combine existing fixtures. Configure at least one device in Settings.</p>
      <div class="modal__actions"><button class="btn btn--primary" data-cancel>Got it</button></div>`);
  }
  openModal(`
    <h3>${editing ? "Edit group" : "New group"}</h3>
    <p class="sub">Pick the fixtures this group controls together.</p>
    <form id="groupForm">
      <div class="field">
        <label>Group name</label>
        <input name="name" value="${esc(g.name)}" placeholder="Downstairs" required>
      </div>
      <div class="field">
        <label>Fixtures</label>
        <div class="checklist">
          ${state.devices
            .map(
              (d) => `<label class="checkrow">
                 <input type="checkbox" value="${esc(d.id)}" ${g.deviceIds.includes(d.id) ? "checked" : ""}>
                 <span class="checkrow__name">${esc(d.name)}</span>
                 <span class="checkrow__ip">${esc(d.ip)}</span>
               </label>`
            )
            .join("")}
        </div>
      </div>
      <div class="modal__actions">
        <button type="button" class="btn btn--ghost" data-cancel>Cancel</button>
        <button type="submit" class="btn btn--primary">${editing ? "Save group" : "Create group"}</button>
      </div>
    </form>
  `);

  $("#groupForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = new FormData(e.target).get("name").trim();
    const deviceIds = $$("#groupForm input[type=checkbox]:checked").map((c) => c.value);
    if (deviceIds.length === 0) return toast("Select at least one fixture", "err");
    const body = { name, deviceIds };
    if (editing) body.id = g.id;
    try {
      await api("/api/groups", jsonBody(body));
      closeModal();
      toast(editing ? "Group saved" : "Group created", "ok");
      refreshGroups();
    } catch (err) {
      toast(err.message, "err");
    }
  });
}

/* ============================================================
   SCENES (localStorage snapshots)
   ============================================================ */
function loadScenes() {
  try {
    return JSON.parse(localStorage.getItem(SCENES_KEY)) || [];
  } catch {
    return [];
  }
}
function saveScenes() {
  localStorage.setItem(SCENES_KEY, JSON.stringify(state.scenes));
}

function renderScenes() {
  const grid = $("#sceneGrid");
  if (state.scenes.length === 0) {
    grid.innerHTML = emptyState(
      "✧",
      "No scenes saved",
      "Set your lights how you like them, then save the moment as a scene you can replay anytime.",
      `<button class="btn btn--primary" data-empty="save-scene">Save current state</button>`
    );
    return;
  }
  grid.innerHTML = state.scenes.map(sceneCard).join("");
}

function sceneCard(s) {
  const lit = s.entries.filter((e) => e.on).length;
  return `
  <article class="card card--scene" data-scene="${esc(s.id)}">
    <div class="card__top">
      <div>
        <h3 class="card__name">${esc(s.name)}</h3>
        <div class="card__meta"><span class="scene__count">${s.entries.length} fixtures · ${lit} lit</span></div>
      </div>
    </div>
    <div class="scene__actions">
      <button class="btn btn--primary" data-apply>Apply</button>
      <button class="btn btn--ghost" data-export>Export</button>
      <button class="btn btn--ghost btn--danger" data-del>Delete</button>
    </div>
  </article>`;
}

// Snapshot every configured device's current desired state.
function captureScene(name) {
  const entries = state.devices.map((d) => {
    const st = d.state || {};
    return {
      deviceId: d.id,
      on: !!st.on,
      brightness: st.brightness ?? null,
      temperature: st.temperature ?? null,
      color: d.type === "rgb" && st.color ? { ...st.color } : null,
    };
  });
  const scene = { id: "scn_" + Date.now().toString(36), name, entries };
  state.scenes.push(scene);
  saveScenes();
  renderScenes();
}

// Replay a scene: fan each entry out across the device control endpoints.
async function applyScene(scene) {
  let ok = 0,
    fail = 0;
  for (const e of scene.entries) {
    const base = `/api/devices/${e.deviceId}`;
    try {
      await api(`${base}/power`, jsonBody({ on: e.on }));
      if (e.on) {
        // Only push levels/colour when the fixture is meant to be on.
        if (e.brightness != null) await api(`${base}/brightness`, jsonBody({ brightness: e.brightness }));
        if (e.temperature != null) await api(`${base}/temperature`, jsonBody({ temperature: e.temperature }));
        if (e.color) await api(`${base}/color`, jsonBody(e.color));
      }
      ok++;
    } catch {
      fail++;
    }
  }
  toast(`Applied “${scene.name}” — ${ok} ok${fail ? `, ${fail} failed` : ""}`, fail ? "err" : "ok");
  refreshDevices({ silent: true });
}

function wireScenes() {
  $("#sceneGrid").addEventListener("click", (e) => {
    if (e.target.closest("[data-empty=save-scene]")) return promptSaveScene();
    const card = e.target.closest(".card--scene");
    if (!card) return;
    const scene = state.scenes.find((s) => s.id === card.dataset.scene);
    if (e.target.closest("[data-apply]")) return applyScene(scene);
    if (e.target.closest("[data-del]")) {
      return confirmModal(`Delete scene “${scene.name}”?`, () => {
        state.scenes = state.scenes.filter((s) => s.id !== scene.id);
        saveScenes();
        renderScenes();
        toast("Scene deleted", "ok");
      });
    }
    if (e.target.closest("[data-export]")) return exportScene(scene);
  });
}

function promptSaveScene() {
  if (state.devices.length === 0) return toast("No fixtures to capture yet", "err");
  openModal(`
    <h3>Save scene</h3>
    <p class="sub">Captures the current on/off, brightness, warmth and colour of all ${state.devices.length} fixtures.</p>
    <form id="sceneForm">
      <div class="field">
        <label>Scene name</label>
        <input name="name" placeholder="Movie night" required autofocus>
      </div>
      <div class="modal__actions">
        <button type="button" class="btn btn--ghost" data-cancel>Cancel</button>
        <button type="submit" class="btn btn--primary">Save scene</button>
      </div>
    </form>
  `);
  $("#sceneForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const name = new FormData(e.target).get("name").trim();
    if (!name) return;
    captureScene(name);
    closeModal();
    toast(`Saved “${name}”`, "ok");
  });
}

function exportScene(scene) {
  const json = JSON.stringify(scene, null, 2);
  openModal(`
    <h3>Export “${esc(scene.name)}”</h3>
    <p class="sub">Copy this JSON to back up or share the scene.</p>
    <div class="field"><textarea readonly>${esc(json)}</textarea></div>
    <div class="modal__actions">
      <button class="btn btn--ghost" data-cancel>Close</button>
      <button class="btn btn--primary" id="copyScene">Copy</button>
    </div>
  `);
  $("#copyScene").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(json);
      toast("Copied to clipboard", "ok");
    } catch {
      toast("Copy failed — select the text manually", "err");
    }
  });
}

function openImportScene() {
  openModal(`
    <h3>Import scene</h3>
    <p class="sub">Paste a scene's JSON (a single scene object).</p>
    <form id="importForm">
      <div class="field"><textarea name="json" placeholder='{ "name": "…", "entries": [ … ] }' required></textarea></div>
      <div class="modal__actions">
        <button type="button" class="btn btn--ghost" data-cancel>Cancel</button>
        <button type="submit" class="btn btn--primary">Import</button>
      </div>
    </form>
  `);
  $("#importForm").addEventListener("submit", (e) => {
    e.preventDefault();
    try {
      const obj = JSON.parse(new FormData(e.target).get("json"));
      if (!obj.name || !Array.isArray(obj.entries)) throw new Error("Missing name or entries");
      obj.id = "scn_" + Date.now().toString(36); // fresh id to avoid collisions
      state.scenes.push(obj);
      saveScenes();
      renderScenes();
      closeModal();
      toast(`Imported “${obj.name}”`, "ok");
    } catch (err) {
      toast(`Invalid scene JSON: ${err.message}`, "err");
    }
  });
}

/* ============================================================
   Modal + shared UI helpers
   ============================================================ */
function isModalOpen() {
  return !$("#modalScrim").hidden;
}

function openModal(html, { closable = true } = {}) {
  $("#modalBody").innerHTML = html;
  const scrim = $("#modalScrim");
  scrim.hidden = false;
  $("#modalClose").style.display = closable ? "" : "none";
  scrim.dataset.closable = closable ? "1" : "0";
  setBusy(true); // pause polling while a dialog is up
  // Wire any [data-cancel] buttons in this modal's markup.
  $$("[data-cancel]", $("#modalBody")).forEach((b) => b.addEventListener("click", closeModal));
}

function closeModal() {
  $("#modalScrim").hidden = true;
  $("#modalBody").innerHTML = "";
  setBusy(false);
}

function confirmModal(message, onYes) {
  openModal(`
    <h3>Confirm</h3>
    <p class="sub">${esc(message)}</p>
    <div class="modal__actions">
      <button class="btn btn--ghost" data-cancel>Cancel</button>
      <button class="btn btn--primary btn--danger" id="confirmYes">Confirm</button>
    </div>
  `);
  $("#confirmYes").addEventListener("click", async () => {
    closeModal();
    await onYes();
  });
}

function emptyState(glyph, title, body, action = "") {
  return `<div class="empty">
    <span class="empty__glyph">${glyph}</span>
    <h3>${esc(title)}</h3>
    <p>${esc(body)}</p>
    ${action}
  </div>`;
}

/* ============================================================
   Tabs + polling + boot
   ============================================================ */
function switchTab(name) {
  state.tab = name;
  if (location.hash !== `#${name}`) history.replaceState(null, "", `#${name}`);
  $$(".tab").forEach((t) => t.classList.toggle("is-active", t.dataset.tab === name));
  $$(".panel").forEach((p) => {
    const active = p.id === `panel-${name}`;
    p.classList.toggle("is-active", active);
    p.hidden = !active;
  });
  // Render the freshly shown tab from cached state.
  if (name === "dashboard") renderDashboard();
  if (name === "groups") {
    renderGroups();
    refreshGroups();
  }
  if (name === "scenes") renderScenes();
  if (name === "settings") renderSettings();
}

function startPolling() {
  setInterval(() => {
    // Skip while dragging or a modal is open, and when the tab is hidden.
    if (state.busy || document.hidden) return;
    if (state.tab === "dashboard" || state.tab === "groups") {
      refreshDevices({ silent: true });
    }
  }, POLL_MS);
}

function boot() {
  // Static button wiring
  $("#discoverBtn").addEventListener("click", openDiscover);
  $("#addDeviceBtn").addEventListener("click", () => openDeviceModal());
  $("#newGroupBtn").addEventListener("click", () => openGroupModal());
  $("#saveSceneBtn").addEventListener("click", promptSaveScene);
  $("#importSceneBtn").addEventListener("click", openImportScene);
  $("#modalClose").addEventListener("click", closeModal);
  $("#modalScrim").addEventListener("click", (e) => {
    // Click on the dimmed backdrop closes closable modals.
    if (e.target.id === "modalScrim" && e.target.dataset.closable !== "0") closeModal();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && isModalOpen() && $("#modalScrim").dataset.closable !== "0") closeModal();
  });

  $$(".tab").forEach((t) => t.addEventListener("click", () => switchTab(t.dataset.tab)));

  // Delegated section wiring
  wireDashboard();
  wireGroups();
  wireScenes();
  wireSettings();

  // Restore the tab from the URL hash (deep-linkable sections).
  const initial = location.hash.replace("#", "");
  if (["dashboard", "groups", "scenes", "settings"].includes(initial)) switchTab(initial);

  // Initial data
  renderDashboard();
  refreshDevices();
  refreshGroups();
  startPolling();
}

boot();
