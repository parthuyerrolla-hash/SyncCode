import * as Y from "yjs";
import {
  Awareness,
  encodeAwarenessUpdate,
  applyAwarenessUpdate,
} from "y-protocols/awareness";
import { IndexeddbPersistence } from "y-indexeddb";
import { basicSetup, EditorView } from "codemirror";
import { javascript } from "@codemirror/lang-javascript";
import { oneDark } from "@codemirror/theme-one-dark";
import { yCollab } from "y-codemirror.next";
import { zipSync, strToU8 } from "fflate";
import * as prettier from "prettier/standalone";
import babel from "prettier/plugins/babel";
import estree from "prettier/plugins/estree";
const $ = (s) => document.querySelector(s),
  doc = new Y.Doc(),
  files = doc.getMap("files"),
  chat = doc.getArray("chat"),
  route = location.hash.slice(1),
  room = route.split("/")[0];
let ws,
  role,
  view,
  current,
  links,
  versions = [],
  ready = false,
  aw;
const name = localStorage.nickname || "Guest " + (doc.clientID % 10000);
const enc = (b) => btoa(Array.from(b, (x) => String.fromCharCode(x)).join("")),
  dec = (s) => Uint8Array.from(atob(s), (x) => x.charCodeAt(0));
const send = (m) => ws?.readyState === 1 && ws.send(JSON.stringify(m));
const writable = () => role && role !== "viewer";
window.create = async () => {
  location.hash = await (await fetch("/new", { method: "POST" })).text();
};
window.onhashchange = () => location.reload();
if (localStorage.SyncCodeDark !== "false") document.body.classList.add("dark");
window.theme = () => {
  localStorage.SyncCodeDark = document.body.classList.toggle("dark");
  if (current) openFile(current);
};
function button(target, label, action) {
  let b = document.createElement("button");
  b.textContent = label;
  b.onclick = action;
  $(target).append(b);
  return b;
}
function openFile(key) {
  if (!files.has(key)) return;
  current = key;
  view?.destroy();
  aw?.destroy();
  aw = new Awareness(doc);
  aw.on("update", ({ added, updated, removed }, origin) => {
    if (origin !== "remote")
      send({
        aw: enc(encodeAwarenessUpdate(aw, [...added, ...updated, ...removed])),
      });
  });
  let color =
    "#" + (0x205080 + (doc.clientID % 0xb00070)).toString(16).padStart(6, "0");
  aw.setLocalStateField("user", { name, color, colorLight: color + "33" });
  view = new EditorView({
    parent: $("#editor"),
    doc: doc.getText(key).toString(),
    extensions: [
      basicSetup,
      EditorView.lineWrapping,
      javascript(),
      EditorView.editable.of(writable()),
      ...(writable()
        ? [yCollab(doc.getText(key), aw)]
        : [EditorView.updateListener.of(() => {})]),
      ...(document.body.classList.contains("dark") ? [oneDark] : []),
    ],
  });
  tabs();
}
function tabs() {
  const editor = $("#editor");
  const path = files.get(current) || "Workspace";
  editor.dataset.file = path;
  editor.dataset.info =
    view.state.doc.lines +
    " lines    ·    " +
    files.size +
    (files.size === 1 ? " file" : " files") +
    "    ·    UTF-8";
  $("nav").replaceChildren();
  for (let [key, path] of files) {
    let b = button("nav", path, () => openFile(key));
    if (key === current) {
      b.className = "active";
      b.setAttribute("aria-current", "page");
    }
  }
}
function sync() {
  if (!ready) return;
  if (!files.has(current)) openFile(files.keys().next().value);
  else if (
    !writable() &&
    view.state.doc.toString() !== doc.getText(current).toString()
  )
    openFile(current);
  tabs();
  $("#messages").textContent = chat.toArray().slice(-25).join("\n");
  $("#messages").scrollTop = 1e6;
}
function pathEdit(rename) {
  let path = prompt("File path", rename ? files.get(current) : "src/new.js");
  if (!path) return;
  if (!valid(path) || [...files.values()].includes(path))
    return alert("Choose a unique path like src/index.js");
  let key = rename ? current : crypto.randomUUID();
  files.set(key, path);
  openFile(key);
}
const valid = (p) =>
  typeof p === "string" &&
  /^[a-zA-Z0-9_.-]+(\/[a-zA-Z0-9_.-]+)*$/.test(p) &&
  !p.split("/").some((x) => [".", "..", "__proto__"].includes(x));
function download() {
  let zip = Object.create(null);
  for (let [k, path] of files)
    if (valid(path))
      zip[zip[path] ? k + "-" + path : path] = strToU8(
        doc.getText(k).toString(),
      );
  let a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([zipSync(zip)]));
  a.download = "workspace.zip";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 3000);
}
function dialog() {
  $("#detail").replaceChildren();
  $("#panel").showModal();
}
function invite() {
  dialog();
  links.forEach((token, i) => {
    let label = document.createElement("label");
    label.textContent = i ? "Viewer" : "Editor";
    let input = document.createElement("input");
    input.readOnly = true;
    input.value = location.origin + "/#" + room + "/" + token;
    input.onclick = () => input.select();
    label.append(input);
    $("#detail").append(label);
  });
  button("#detail", "Revoke both links", () => {
    if (confirm("Disconnect invited guests and replace both links?")) {
      send({ revoke: true });
      $("#panel").close();
    }
  });
}
function setup() {
  $("#title").textContent = "Workspace · " + role;
  $("#content").innerHTML =
    `<div class="row" id="tools"></div><section id="editor"></section><section><h2 id="people"></h2><div id="messages"></div><form class="row"><input required maxlength="500" class="push" placeholder="Message the room" aria-label="Message"><button>Send</button></form></section>`;
  $("form").onsubmit = (e) => {
    e.preventDefault();
    chat.push([name + ": " + $("input").value]);
    $("form").reset();
  };
  if (!writable()) $("form").remove();
  button("#tools", "Download ZIP", download);
  button("#tools", name, () => {
    let n = prompt("Display name", name);
    if (n) {
      localStorage.nickname = n.slice(0, 25);
      location.reload();
    }
  });
  if (writable()) {
    button("#tools", "Add file", () => pathEdit(false));
    button("#tools", "Rename", () => pathEdit(true));
    button("#tools", "Format JS", async () => {
      let t = doc.getText(current),
        old = t.toString();
      try {
        let result = await prettier.format(old, {
          parser: "babel",
          plugins: [babel, estree],
        });
        if (t.toString() === old)
          doc.transact(() => {
            t.delete(0, t.length);
            t.insert(0, result);
          });
      } catch {
        alert("Check JavaScript syntax first.");
      }
    });
    button("#tools", "Checkpoint", () => send({ snapshot: true }));
    button("#tools", "History", () => {
      dialog();
      if (!versions.length)
        $("#detail").textContent = "Create a checkpoint first.";
      for (let v of versions)
        button("#detail", "Restore " + v, () => {
          if (confirm("Restore files for everyone?")) send({ restore: v });
          $("#panel").close();
        });
    });
  }
  if (role === "owner") {
    button("#tools", "Invite", invite).className = "primary";
    button("#tools", "Delete project", () => {
      if (confirm("Delete this room from the server?")) send({ delete: true });
    });
  }
  ready = true;
  sync();
}
function connect() {
  ws = new WebSocket(location.origin.replace(/^http/, "ws") + "/" + route);
  ws.onmessage = (e) => {
    let m = JSON.parse(e.data);
    if (m.history) versions = m.history;
    if (m.links) links = m.links;
    if (m.role) {
      role = m.role;
      Y.applyUpdate(doc, dec(m.state), "remote");
      if (!ready) {
        if (writable()) new IndexeddbPersistence(route, doc);
        setup();
      }
      $("#status").textContent = "● Connected";
      send({ name });
      if (writable()) send({ update: enc(Y.encodeStateAsUpdate(doc)) });
    }
    if (m.update) Y.applyUpdate(doc, dec(m.update), "remote");
    if (m.aw && aw) applyAwarenessUpdate(aw, dec(m.aw), "remote");
    if (m.people)
      $("#people").textContent = "In room · " + m.people.join(" · ");
  };
  ws.onclose = (e) => {
    if (e.code === 4003) {
      $("#status").textContent = "Access ended";
      view?.destroy();
      $("#content").textContent = "Room deleted or invitation expired.";
      return;
    }
    $("#status").textContent = "Offline · reconnecting";
    setTimeout(connect, 1000);
  };
}
doc.on("update", (u, origin) => {
  if (origin !== "remote" && writable()) send({ update: enc(u) });
  queueMicrotask(sync);
});
if (route) connect();
