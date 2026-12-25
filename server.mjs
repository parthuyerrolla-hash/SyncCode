import http from "node:http";
import { readFileSync } from "node:fs";
import { randomUUID as id } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { WebSocketServer } from "ws";
import * as Y from "yjs";
const db = new DatabaseSync(process.env.DB_PATH || "demo.db");
db.exec(
  "CREATE TABLE IF NOT EXISTS rooms(room TEXT PRIMARY KEY,owner TEXT,editor TEXT,viewer TEXT,state BLOB,history TEXT)",
);
const cache = new Map();
const encode = (x) => Buffer.from(x).toString("base64");
const snapshot = (doc) => Y.encodeStateAsUpdate(doc);
const server = http.createServer((req, res) => {
  if (req.method === "POST" && req.url === "/new") {
    let room = id(),
      owner = id(),
      doc = new Y.Doc(),
      files = doc.getMap("files");
    for (let [name, source] of [
      [
        "src/main.js",
        "import { greet } from './hello.js'\n\nconsole.log(greet('World'))\n",
      ],
      [
        "src/hello.js",
        'export function greet(name) {\n  return "Hello, " + name\n}\n',
      ],
    ]) {
      let key = id();
      files.set(key, name);
      doc.getText(key).insert(0, source);
    }
    db.prepare("INSERT INTO rooms VALUES(?,?,?,?,?,?)").run(
      room,
      owner,
      id(),
      id(),
      snapshot(doc),
      "[]",
    );
    res.end(room + "/" + owner);
    return;
  }
  let path = req.url === "/" ? "/index.html" : req.url;
  if (!["/index.html", "/style.css", "/preview.png", "/bundle.js"].includes(path)) {
    res.writeHead(404);
    res.end();
    return;
  }
  res.setHeader(
    "Content-Type",
    path.endsWith("js")
      ? "text/javascript"
      : path.endsWith("css")
        ? "text/css"
        : path.endsWith("png") ? "image/png" : "text/html",
  );
  res.end(readFileSync("public" + path));
});
const wss = new WebSocketServer({ server, maxPayload: Number(process.env.MAX_MESSAGE_BYTES || 4e6) });
wss.on("connection", (ws, req) => {
  // ws can emit errors during the close handshake, even for rejected guests.
  ws.on("error", () => ws.terminate());
  let [, room, token] = req.url.split("/");
  let row = db.prepare("SELECT * FROM rooms WHERE room=?").get(room);
  let role = ["owner", "editor", "viewer"].find((k) => row && row[k] === token);
  if (
    !role ||
    (req.headers.origin &&
      !["http://" + req.headers.host, "https://" + req.headers.host].includes(
        req.headers.origin,
      ))
  )
    return ws.close(4003);
  if (!cache.has(room)) {
    let doc = new Y.Doc();
    Y.applyUpdate(doc, row.state);
    cache.set(room, {
      doc,
      clients: new Set(),
      history: JSON.parse(row.history),
    });
  }
  let group = cache.get(room),
    { doc, clients, history } = group;
  ws.role = role;
  clients.add(ws);
  const send = (s, m) => s.readyState === 1 && s.send(JSON.stringify(m));
  const all = (m, skip) => clients.forEach((s) => s !== skip && send(s, m));
  const save = () =>
    db
      .prepare("UPDATE rooms SET state=?,history=? WHERE room=?")
      .run(snapshot(doc), JSON.stringify(history), room);
  const roster = () =>
    all({ people: [...clients].map((s) => s.name || s.role) });
  const links = () => send(ws, { links: [row.editor, row.viewer] });
  send(ws, {
    role,
    state: encode(snapshot(doc)),
    history: history.map((h) => h.date),
  });
  if (role === "owner") links();
  for (let other of clients) if (other.aw) send(ws, { aw: other.aw });
  ws.on("message", (raw) => {
    try {
      let m = JSON.parse(raw);
      if (m.name) {
        ws.name = String(m.name).slice(0, 25);
        roster();
      }
      if (m.aw) {
        ws.aw = m.aw;
        all({ aw: m.aw }, ws);
      }
      if (role === "viewer") return;
      if (m.update) {
        Y.applyUpdate(doc, Buffer.from(m.update, "base64"));
        save();
        all({ update: m.update }, ws);
      }
      if (m.snapshot) {
        history.unshift({
          date: new Date().toISOString(),
          files: Array.from(doc.getMap("files"), ([key, path]) => [
            key,
            path,
            doc.getText(key).toString(),
          ]),
        });
        history.splice(15);
        save();
        all({ history: history.map((h) => h.date) });
      }
      if (m.restore && history.some((h) => h.date === m.restore)) {
        let version = history.find((h) => h.date === m.restore);
        doc.transact(() => {
          let map = doc.getMap("files");
          map.clear();
          for (let [key, path, source] of version.files) {
            map.set(key, path);
            let t = doc.getText(key);
            t.delete(0, t.length);
            t.insert(0, source);
          }
        });
        save();
        all({ update: encode(snapshot(doc)) });
      }
      if (role !== "owner") return;
      if (m.revoke) {
        row.editor = id();
        row.viewer = id();
        db.prepare("UPDATE rooms SET editor=?,viewer=? WHERE room=?").run(
          row.editor,
          row.viewer,
          room,
        );
        links();
        for (let s of clients) if (s.role !== "owner") s.terminate();
      }
      if (m.delete) {
        db.prepare("DELETE FROM rooms WHERE room=?").run(room);
        for (let s of clients) s.close(4003);
      }
    } catch {
      ws.close(4002);
    }
  });
  ws.on("close", () => {
    clients.delete(ws);
    roster();
    if (!clients.size) cache.delete(room);
  });
});
server.listen(
  Number(process.env.PORT || 4104),
  process.env.HOST || "127.0.0.1",
);
