# SyncCode
[Live guest demo](https://software-fieldwork.linencucumber17.chatgpt.site/SyncCode/) · [Video](https://software-fieldwork.linencucumber17.chatgpt.site/SyncCode/demo.mp4) · [Portfolio](https://software-fieldwork.linencucumber17.chatgpt.site/)

## Problem

Simultaneous edits can overwrite work or leave collaborators with inconsistent files. SyncCode merges text changes and provides shared checkpoints for recovery.

## Try it

The editor and room chat share the workspace on wide screens and stack on smaller screens. The editor shows the current file path, line count and project file count. Open a second tab from the browser demo to work in the same room.

The guest version connects tabs of the same browser. Cross-device editing and server-enforced roles require the Node server.

Open a demo workspace and bookmark the owner URL privately. Invite an editor or viewer in another tab on the same computer. Edit JavaScript, create a checkpoint, chat and download the files. Start a new project for a fresh demo. Use Ctrl-F for search and replace and Ctrl-Space for completions.

## Run locally

Extract the archive and open a terminal inside SyncCode. With Docker Compose, run `docker compose up --build`. Open [localhost:4104](http://localhost:4104) after startup. Stop with `docker compose down`. The named volume retains the database.

For a native installation, use Node.js 24 and npm and run

```sh
npm ci && npm start
```

The first installation requires internet access. The default native database is demo.db in this directory. Set DB_PATH in the shell to change it. Use only sample data on a trusted local machine.

## Demo

The recording shows two sessions connected to the Node.js server. The hosted demo uses tabs in the same browser.

[Captioned walkthrough](docs/walkthrough.mp4) · [Test output](docs/test-results.txt)

![Demo screen](docs/1.png)

## Architecture

```mermaid
flowchart LR
    Browser <-->|WebSocket| Server["Node.js + Yjs"]
    Server <--> SQLite
```

CodeMirror edits shared Yjs text. An owner or editor sends updates over WebSockets. SQLite stores the resulting document. IndexedDB keeps editable tabs in sync through temporary disconnects. Presence is transient. A checkpoint saves the paths and text of all files, excluding chat.

### Data model

rooms holds the room ID, owner, editor and viewer access tokens, a Yjs binary snapshot and up to 15 checkpoints as JSON.

### API

POST /new returns room/ownerToken. Connect to /room/token over WebSocket. The first JSON message contains role, state and history. Only owners receive links. Send name or aw for presence, update for Yjs edits, snapshot to checkpoint, restore with a checkpoint date, revoke to rotate links or delete to remove the room. Binary fields use base64.

## Results

Five concurrent writers converged on the same document. A viewer update was ignored by the server. A separate browser run checked reconnection, persistence after refresh and ZIP export.

## Verification

Run `npm ci && npm run build && npm test`. The test uses an isolated database. Measurements are local observations and depend on hardware.

## Limitations and next steps

Room links are bearer credentials. Anyone with one receives its role. Use trusted participants and avoid sensitive code. Offline edits require a previously open tab. Revocation cannot erase downloaded copies. Add account-based identities, update validation, quotas and TLS before public deployment.

## Reliability and authorship

A per-socket error handler terminates a failed connection even while the server is rejecting a guest. The regression uses a reduced message limit and checks that a second room can still be created. This does not test sustained loads or memory pressure.

OpenAI Codex assisted with implementation, tests, documentation and deployment. Commits retain their actual timestamps.
