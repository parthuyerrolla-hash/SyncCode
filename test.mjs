import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { setTimeout as wait } from "node:timers/promises";
import WebSocket from "ws";
import * as Y from "yjs";
test("five simultaneous edits converge and viewer updates are ignored", async (t) => {
  const port = 43171,
    host = "127.0.0.1:" + port;
  const child = spawn(process.execPath, ["server.mjs"], {
    env: { ...process.env, PORT: port, HOST: "127.0.0.1", DB_PATH: ":memory:", MAX_MESSAGE_BYTES: "8192" },
    stdio: "inherit",
  });
  t.after(() => child.kill());
  let path;
  for (let i = 0; i < 40 && !path; i++) {
    await wait(100);
    try {
      path = await (
        await fetch("http://" + host + "/new", { method: "POST" })
      ).text();
    } catch {}
  }
  assert.ok(path);
  await t.test("a rejected guest cannot take the server down during close", async () => {
    const rejected = new WebSocket("ws://" + host + "/invalid/guest");
    await new Promise((resolve, reject) => {
      rejected.once("error", reject);
      rejected.once("open", () => rejected.send(Buffer.alloc(8193)));
      rejected.once("close", resolve);
    });
    const response = await fetch("http://" + host + "/new", {method: "POST"});
    assert.equal(response.status, 200);
    assert.equal(child.exitCode, null);
  });
  let room = path.split("/")[0],
    links;
  async function join(path) {
    let ws = new WebSocket("ws://" + host + "/" + path),
      doc = new Y.Doc();
    t.after(() => ws.terminate());
    await new Promise((ok, fail) => {
      ws.on("error", fail);
      ws.on("message", (raw) => {
        let m = JSON.parse(raw);
        if (m.links) links = m.links;
        if (m.update || m.state)
          Y.applyUpdate(
            doc,
            Buffer.from(m.update || m.state, "base64"),
            "remote",
          );
        if ((m.state && m.role !== "owner") || m.links) ok();
      });
    });
    doc.on("update", (u, o) => {
      if (o !== "remote")
        ws.send(JSON.stringify({ update: Buffer.from(u).toString("base64") }));
    });
    return doc;
  }
  let owner = await join(path);
  let peers = [
    owner,
    ...(await Promise.all(
      Array.from({ length: 4 }, () => join(room + "/" + links[0])),
    )),
  ];
  let viewer = await join(room + "/" + links[1]);
  let key = owner.getMap("files").keys().next().value;
  let text = (d) => d.getText(key);
  text(viewer).insert(0, "forbidden");
  peers.forEach((d, i) => text(d).insert(0, "user" + i));
  await wait(400);
  let copy = await join(room + "/" + links[1]);
  for (let d of [...peers, copy]) {
    assert.equal(text(d).toString(), text(owner).toString());
    assert.equal(text(d).toString().match(/user/g).length, 5);
    assert.ok(!text(d).toString().includes("forbidden"));
  }
});
