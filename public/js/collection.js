// Manage a collection with the secret after the # in the address. The secret
// never leaves this page except in POSTs to our own origin. Names are always
// set as text, never HTML.
const root = document.querySelector(".collection");
const viewId = root.dataset.view;
const manageEl = document.getElementById("manage");
let secret = location.hash.slice(1).toLowerCase();
let data = null;
let newLink = null; // shown until the page is left, because it can't be shown again

const el = (tag, props = {}, ...children) => {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else if (k === "class") node.className = v;
    else if (v === true) node.setAttribute(k, "");
    else if (v !== false && v != null) node.setAttribute(k, v);
  }
  node.append(...children.filter((c) => c != null && c !== false));
  return node;
};

let currentView = viewId;
async function call(action, extra = {}) {
  const res = await fetch(`/c/${currentView}/manage`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ secret, action, ...extra }) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(body.error || "Something went wrong. Please try again."), { status: res.status });
  return body;
}

function say(message, isError = false) {
  const old = document.getElementById("message");
  const next = el("p", { id: "message", role: isError ? "alert" : "status", class: isError ? "connect-problem" : "collection-message" }, message);
  if (old) old.replaceWith(next);
  else manageEl.prepend(next);
}

async function act(action, extra, done) {
  try {
    const body = await call(action, extra);
    data = body.collection;
    render();
    say(done);
    return body;
  } catch (e) {
    say(e.message, true);
  }
}

const label = (c) => c.name || (c.is_self ? "You" : `Born ${c.date_text}`);

function chartCard(c) {
  const name = el("input", { type: "text", maxlength: "80", id: `name-${c.id}`, autocomplete: "off" });
  name.value = c.name ?? "";
  const rel = el("select", { id: `rel-${c.id}` }, ...["", "partner", "family", "friend", "other"].map((r) => el("option", { value: r, selected: (c.relationship ?? "") === r }, r || "Not set")));
  const form = el("form", {
    class: "chart-edit", onsubmit: (e) => {
      e.preventDefault();
      act("edit", { id: c.id, name: name.value, relationship: rel.value }, "Saved.");
    },
  }, el("div", { class: "field" }, el("label", { for: name.id }, "Name"), name),
    !c.is_self && el("div", { class: "field" }, el("label", { for: rel.id }, "Relationship"), rel),
    el("button", { class: "btn btn-secondary btn-small" }, "Save"));
  return el("li", { class: "natal-chart-card natal-chart-card--solo manage-card" },
    el("h3", {}, label(c), c.is_self && el("span", { class: "people-relationship" }, "your chart")),
    el("p", { class: "share-place" }, `${c.date_text}, ${c.time}${c.time_is_approximate ? " (approximate)" : ""} · ${c.place}`),
    el("pre", { class: "chart-ascii", "aria-label": "North Indian birth chart" }, c.ascii),
    el("p", { class: "chart-caption" }, `${c.ascendant} ascendant · Moon in ${c.moon}`),
    el("details", {}, el("summary", {}, "Edit"), form,
      el("button", { type: "button", class: "btn btn-danger btn-small", onclick: () => confirm(`Remove ${label(c)} from your collection? You can restore it for 30 days.`) && act("remove", { id: c.id }, "Removed. You can restore it below for 30 days.") }, "Remove")));
}

const when = (seconds) => (seconds ? new Date(seconds * 1000).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" }) : "not yet");

function linkBox(id, text, value, button) {
  const input = el("input", { type: "text", readonly: true, id, class: "connector-url-input" });
  input.value = value;
  return el("div", { class: "connector-url", "data-copy": true }, el("label", { for: id, class: "connector-url-label" }, text), input, el("button", { type: "button", class: "btn btn-secondary" }, button));
}

function render() {
  const { charts, removed, apps, shared, share_url } = data;
  manageEl.replaceChildren(...[
    newLink && el("section", { id: "new-link" }, el("h2", {}, "Save your new link"), el("p", {}, "The old one no longer works, and we can't show this one again."), linkBox("new-private-link", "Your private link", newLink, "Copy link")),
    el("section", {}, el("h2", {}, charts.length === 1 ? "1 chart" : `${charts.length} charts`),
      charts.length ? el("ul", { class: "share-list" }, ...charts.map(chartCard))
        : el("p", {}, "Nothing here yet. Ask your assistant to save your birth details or add someone.")),
    removed.length > 0 && el("section", {}, el("h2", {}, "Recently removed"), el("p", {}, "Kept for 30 days, then erased."),
      el("ul", { class: "plain-list" }, ...removed.map((r) => el("li", {}, `${r.name || "Unnamed"} · ${r.date_text} · ${r.place} `,
        el("button", { type: "button", class: "btn btn-secondary btn-small", onclick: () => act("restore", { id: r.id }, "Restored.") }, "Restore"))))),
    el("section", {}, el("h2", {}, "Sharing"),
      el("p", {}, shared
        ? "On. Anyone with this shorter link can see each birth date, place and chart. No names."
        : "Off. Turn it on to get a link that shows each birth date, place and chart, without names."),
      el("p", { class: "form-note" }, "It isn't anonymous: dates and places can identify people, and a chart narrows the birth time to about two hours. Share other people's only if they're happy for you to."),
      shared && linkBox("share-link", "Sharing link", share_url, "Copy link"),
      el("button", { type: "button", class: "btn btn-secondary", onclick: () => act("share", { on: !shared }, shared ? "Sharing is off." : "Sharing is on.") }, shared ? "Turn sharing off" : "Turn sharing on")),
    el("section", {}, el("h2", {}, "Connected assistants"),
      apps.length ? el("ul", { class: "plain-list" }, ...apps.map((a) => el("li", {}, `${a.name} · connected ${when(a.created_at)} · last used ${when(a.last_used_at)} `,
        el("button", { type: "button", class: "btn btn-secondary btn-small", onclick: () => confirm(`Disconnect ${a.name}? It will lose access to this collection.`) && act("disconnect", { id: a.id }, "Disconnected.") }, "Disconnect"))))
        : el("p", {}, "None yet.")),
    el("section", {}, el("h2", {}, "Your private link"),
      el("p", {}, "If someone else may have seen it, replace it. The old link stops working straight away. Connected assistants stay connected, so check the list above."),
      el("button", { type: "button", class: "btn btn-secondary", onclick: replace }, "Replace my link")),
    el("section", {}, el("h2", {}, "Your data"),
      el("button", { type: "button", class: "btn btn-secondary", onclick: download }, "Download everything"), " ",
      el("button", { type: "button", class: "btn btn-danger", onclick: erase }, "Delete everything")),
  ].filter(Boolean));
}

async function replace() {
  if (!confirm("Replace your private link? The one you have now will stop working.")) return;
  try {
    const { link, collection } = await call("replace");
    const url = new URL(link);
    secret = url.hash.slice(1);
    currentView = url.pathname.split("/")[2];
    data = collection;
    history.replaceState(null, "", link);
    newLink = link;
    render();
    document.getElementById("new-private-link").focus();
  } catch (e) {
    say(e.message, true);
  }
}

function download() {
  const blob = new Blob([JSON.stringify({ exported_at: new Date().toISOString(), charts: data.charts.map(({ ascii, date_text, ...c }) => c) }, null, 2)], { type: "application/json" });
  const a = el("a", { href: URL.createObjectURL(blob), download: "dasha-collection.json" });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

async function erase() {
  if (prompt("This erases every chart and disconnects every assistant, for good. Type DELETE to continue.") !== "DELETE") return;
  try {
    await call("erase");
    history.replaceState(null, "", "/");
    location.replace("/");
  } catch (e) {
    say(e.message, true);
  }
}

async function open() {
  if (!secret) {
    if (root.dataset.shared !== "yes") location.replace("/");
    return;
  }
  try {
    data = (await call("open")).collection;
    document.getElementById("opening")?.remove();
    document.getElementById("shared")?.remove();
    document.querySelector(".collection-header h1").textContent = "Your collection";
    document.title = "Your collection — Dasha.fm";
    manageEl.hidden = false;
    render();
  } catch (e) {
    if (e.status === 404) return root.dataset.shared === "yes" ? undefined : location.replace("/");
    manageEl.hidden = false;
    document.getElementById("opening")?.remove();
    say(e.message, true);
  }
}

// A different link pasted into the same tab only changes the #.
addEventListener("hashchange", () => location.reload());
open();
