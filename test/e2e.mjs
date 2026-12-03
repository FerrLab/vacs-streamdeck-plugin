// End-to-end test: real bundled plugin <-> fake Stream Deck host <-> mock vacs remote server.
// Run `npm run build` first. SNAPSHOT=1 also renders PNG snapshots into build/e2e
// (needs rsvg-convert and ImageMagick's convert).
import { WebSocketServer } from "ws";
import { spawn, execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { unzip } from "../scripts/lib/zip.mjs";
import { DEVICES, profilePath } from "../src/profiles.js";

const SD_PORT = 9700, VACS_PORT = 9601;
const SNAPSHOTS = process.env.SNAPSHOT === "1";
const sleep = ms => new Promise(r => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail = "") => {
    results.push({ name, ok });
    console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  -- " + detail : ""}`);
};

// ------------------------------------------------------------ mock vacs
const invokes = [];
const vacsClients = new Set();
const SELF = "1359078";
const session = {
    connectionState: "connected",
    clientId: SELF,
    sessionInfo: {
        client: { id: SELF, positionId: "SBXP_APP", displayName: "SBXP_APP", frequency: "119.600" },
        profile: {
            type: "changed",
            activeProfile: {
                type: "specific",
                profile: {
                    id: "SB",
                    view: "page",
                    tabbed: [
                        {
                            label: ["SBBS"],
                            page: {
                                rows: 4,
                                keys: [
                                    { label: ["SBXP", "APP", "119.600"], stationId: "SBXP_APP" },
                                    { label: ["SBGR", "TWR", "132.750"], stationId: "SBGR_TWR" },
                                    { label: ["SBSP", "APP", "119.800"], stationId: "SBSP_APP" },
                                    { label: ["SBKP", "DEL", "121.100"], stationId: "SBKP_DEL" },
                                ],
                            },
                        },
                    ],
                },
            },
        },
    },
    defaultCallSources: ["SBXP_APP"],
    stations: [
        { id: "SBXP_APP", own: true },
        { id: "SBGR_TWR", own: false },
        { id: "SBSP_APP", own: false },
    ],
    clients: [
        { id: "111", positionId: "SBGR_TWR", displayName: "SBGR_TWR", frequency: "132.750" },
        { id: "222", positionId: "SBSP_APP", displayName: "SBSP_APP", frequency: "119.800" },
    ],
    callConfig: { highlightIncomingCallTarget: true, enablePriorityCalls: true, endActiveCallOnAccept: false },
    clientPageSettings: {},
    capabilities: {},
};
let volumes = { input: 0.5, output: 0.5, click: 0.5, chime: 0.5 };

const vacsWss = new WebSocketServer({ port: VACS_PORT, path: "/ws" });
const emitAll = (name, payload) => {
    for (const c of vacsClients) if (c.subs.has(name)) c.send(JSON.stringify({ type: "event", name, payload }));
};
vacsWss.on("connection", ws => {
    ws.subs = new Set();
    vacsClients.add(ws);
    ws.on("close", () => vacsClients.delete(ws));
    ws.on("message", raw => {
        const m = JSON.parse(raw.toString());
        if (m.type === "subscribe") return ws.subs.add(m.event);
        if (m.type === "ping") return ws.send(JSON.stringify({ type: "pong" }));
        if (m.type !== "invoke") return;
        invokes.push({ cmd: m.cmd, args: m.args });
        const ok = data => ws.send(JSON.stringify({ type: "response", id: m.id, ok: true, data }));
        switch (m.cmd) {
            case "remote_get_session_state": return ok(session);
            case "audio_get_volumes": return ok(volumes);
            case "keybinds_get_transmit_config":
                return ok({ callMicMode: "VoiceActivation", pushToTalk: "ControlRight", pushToMute: "ControlLeft", radioPushToTalk: "ControlLeft" });
            case "remote_request_store_sync":
                ok(null);
                emitAll("store:sync", { store: "stations", state: { defaultSource: "SBXP_APP", temporarySource: null }, sourceId: "desktop" });
                return;
            case "remote_broadcast_store_sync":
                ok(null);
                emitAll("store:sync", m.args);
                return;
            case "signaling_invite_to_call": {
                ok("call-1");
                emitAll("signaling:outgoing-call", { callId: "call-1", source: m.args.source, targets: m.args.targets, prio: m.args.prio });
                setTimeout(() => {
                    emitAll("signaling:call-update", {
                        callId: "call-1",
                        invitedTargets: [],
                        joinedParticipants: { [SELF]: { station: "SBXP_APP" }, 111: { station: "SBGR_TWR" } },
                    });
                    emitAll("webrtc:call-connected", { callId: "call-1", peerId: "111" });
                }, 400);
                return;
            }
            case "signaling_end_call": return ok(null);
            case "radio_get_state": return ok({ state: "RxIdle" });
            case "radio_reconnect": return ok(null);
            case "signaling_disconnect":
                ok(null);
                emitAll("signaling:disconnected", null);
                return;
            case "signaling_connect":
                ok(null);
                setTimeout(() => emitAll("signaling:connected", session.sessionInfo), 200);
                return;
            case "signaling_accept_call":
                ok(null);
                emitAll("signaling:accept-incoming-call", m.args.callId);
                setTimeout(() => emitAll("signaling:call-update", {
                    callId: m.args.callId,
                    invitedTargets: [],
                    joinedParticipants: { [SELF]: { station: "SBXP_APP" }, 222: { station: "SBSP_APP" } },
                }), 100);
                return;
            case "audio_set_volume":
                volumes = { ...volumes, [m.args.volumeType]: m.args.volume };
                return ok(null);
            default:
                return ok(null);
        }
    });
});

// ------------------------------------------------------------ fake Stream Deck
const images = new Map(); // context -> data uri
const alerts = [];
const profileSwitches = [];
let plugin;
const sdWss = new WebSocketServer({ port: SD_PORT });
const registered = new Promise(resolve => {
    sdWss.on("connection", ws => {
        plugin = ws;
        ws.on("message", raw => {
            const m = JSON.parse(raw.toString());
            if (m.event === "registerPlugin") resolve();
            else if (m.event === "getGlobalSettings")
                ws.send(JSON.stringify({ event: "didReceiveGlobalSettings", id: m.id, payload: { settings: { address: `127.0.0.1:${VACS_PORT}` } } }));
            else if (m.event === "setImage") images.set(m.context, m.payload.image);
            else if (m.event === "setFeedback") images.set(m.context, m.payload.canvas);
            else if (m.event === "showAlert") alerts.push(m.context);
            else if (m.event === "switchToProfile") profileSwitches.push(m);
        });
    });
});

const DEVICE = "DEV1";
const DEVICE_XL = "DEV2";
const DEVICE_STUDIO = "DEV3"; // a model without a bundled profile
const info = {
    application: { font: "Arial", language: "en", platform: "windows", platformVersion: "10.0.19045", version: "7.1.0.0" },
    plugin: { uuid: "com.ferrlab.vacs", version: "0.1.0.0" },
    devicePixelRatio: 2,
    colors: {},
    devices: [
        { id: DEVICE, name: "Stream Deck +", size: { columns: 4, rows: 2 }, type: 7 },
        { id: DEVICE_XL, name: "Stream Deck XL", size: { columns: 8, rows: 4 }, type: 2 },
        { id: DEVICE_STUDIO, name: "Stream Deck Studio", size: { columns: 16, rows: 2 }, type: 10 },
    ],
};

const dir = path.resolve("com.ferrlab.vacs.sdPlugin");
const proc = spawn(process.execPath, ["bin/plugin.js", "-port", String(SD_PORT), "-pluginUUID", "PLUG", "-registerEvent", "registerPlugin", "-info", JSON.stringify(info)], { cwd: dir, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, VACS_SD_KEYSENDER: "dry" } });
let pluginLog = "";
proc.stdout.on("data", d => (pluginLog += d));
proc.stderr.on("data", d => (pluginLog += d));

await Promise.race([registered, sleep(5000).then(() => { throw new Error("plugin did not register\n" + pluginLog); })]);
check("plugin registers with Stream Deck host", true);

const send = obj => plugin.send(JSON.stringify(obj));
const appear = (ctx, action, controller, settings, col, row) =>
    send({ event: "willAppear", action: `com.ferrlab.vacs.${action}`, context: ctx, device: DEVICE, payload: { controller, coordinates: { column: col, row }, settings, isInMultiAction: false, state: 0 } });
const key = (event, ctx, action, settings = {}, device = DEVICE) =>
    send({ event, action: `com.ferrlab.vacs.${action}`, context: ctx, device, payload: { coordinates: { column: 0, row: 0 }, settings, isInMultiAction: false, state: 0 } });
const keyDown = (...args) => key("keyDown", ...args);
const keyUp = (...args) => key("keyUp", ...args);
const dial = (event, ctx, action, extra = {}, settings = {}) =>
    send({ event, action: `com.ferrlab.vacs.${action}`, context: ctx, device: DEVICE, payload: { controller: "Encoder", coordinates: { column: 0, row: 0 }, settings, ...extra } });

appear("kStation", "station", "Keypad", { stationId: "SBGR_TWR" }, 0, 0);
appear("kOwn", "station", "Keypad", { stationId: "SBXP_APP" }, 1, 0);
appear("kSp", "station", "Keypad", { stationId: "SBSP_APP" }, 2, 0);
appear("kOffline", "station", "Keypad", { stationId: "SBKP_DEL" }, 3, 0);
appear("kCall", "callcontrol", "Keypad", {}, 0, 1);
appear("kPtt", "ptt", "Keypad", { key: "F13" }, 1, 1);
appear("kPrio", "prio", "Keypad", { kind: "call" }, 2, 1);
appear("kSay", "sayagain", "Keypad", {}, 3, 1);
appear("dStations", "stationdial", "Encoder", { scope: "online", follow: true }, 0, 0);
appear("dCall", "calldial", "Encoder", {}, 1, 0);
appear("dVol", "volumedial", "Encoder", { volumeType: "output", step: "2" }, 2, 0);

const outDir = path.resolve("build/e2e");
mkdirSync(outDir, { recursive: true });
const svgOf = ctx => Buffer.from((images.get(ctx) ?? "").split(",")[1] ?? "", "base64").toString();
function snapshot(name) {
    if (!SNAPSHOTS) return;
    const row = (ctxs, w, h) => {
        const files = ctxs.map(ctx => {
            const f = path.join(outDir, `${name}-${ctx}.svg`);
            writeFileSync(f, svgOf(ctx) || `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w}" height="${h}" fill="#400"/></svg>`);
            const p = f.replace(/\.svg$/, ".png");
            execFileSync("rsvg-convert", ["-w", String(w), "-h", String(h), "-o", p, f]);
            return p;
        });
        const out = path.join(outDir, `${name}-${ctxs[0]}-row.png`);
        execFileSync("convert", [...files, "+append", out]);
        return out;
    };
    const r1 = row(["kStation", "kOwn", "kSp", "kOffline"], 120, 120);
    const r2 = row(["kCall", "kPtt", "kPrio", "kSay"], 120, 120);
    const r3 = row(["dStations", "dCall", "dVol"], 160, 80);
    const out = path.join(outDir, `${name}.png`);
    execFileSync("convert", [r1, r2, r3, "-background", "#000", "-gravity", "west", "-append", out]);
    return out;
}

await sleep(1500);
const s1 = svgOf("kStation");
check("station key renders SBGR TWR from profile", s1.includes("SBGR") && s1.includes("132.750"));
check("offline station renders dimmed", svgOf("kOffline").includes("#3f4451"));
check("own station shows default source (honey)", svgOf("kOwn").includes("#ffc246"), "after store sync");
check("call dial idle shows source", svgOf("dCall").includes("SBXP APP") && svgOf("dCall").includes("default source"));
check("volume dial shows 50%", svgOf("dVol").includes("50%"));
snapshot("1-idle");

// --- outgoing call
keyDown("kStation", "station", { stationId: "SBGR_TWR" });
await sleep(150);
const inv = invokes.find(i => i.cmd === "signaling_invite_to_call");
check("pressing station invites SBGR_TWR", inv && inv.args.targets[0].station === "SBGR_TWR", JSON.stringify(inv?.args));
check("call source = default source SBXP_APP", inv?.args.source.stationId === "SBXP_APP" && inv?.args.source.positionId === "SBXP_APP" && inv?.args.source.clientId === SELF);
await sleep(100);
check("ringing: station key gets green frame", svgOf("kStation").includes('stroke="#4b8747"'));
snapshot("2-calling");
await sleep(600);
check("accepted: station key turns green", svgOf("kStation").includes('fill="#4b8747"'));
check("answer/end key shows END + party", svgOf("kCall").includes("END") && svgOf("kCall").includes("SBGR TWR"));
check("call dial shows IN CALL", svgOf("dCall").includes("IN CALL"));
snapshot("3-incall");

// --- end via Answer/End key
keyDown("kCall", "callcontrol");
await sleep(300);
check("answer/end key ends the call", invokes.some(i => i.cmd === "signaling_end_call" && i.args.callId === "call-1"));
const clr = invokes.filter(i => i.cmd === "remote_broadcast_store_sync" && i.args.store === "call").pop();
check("end broadcasts call store without callDisplay (clears vacs UI)", clr && !("callDisplay" in clr.args.state));
check("station key back to idle grey", svgOf("kStation").includes('fill="#d1d5db"') && !svgOf("kStation").includes('stroke="#4b8747"'));

// --- incoming call from SBSP_APP
emitAll("signaling:call-invitation", {
    callId: "call-2",
    source: { clientId: "222", positionId: "SBSP_APP", stationId: "SBSP_APP" },
    target: { station: "SBXP_APP" },
    invitedTargets: [],
    joinedParticipants: {},
    prio: false,
});
await sleep(1200);
check("station dial follows the caller", svgOf("dStations").includes("SBSP APP"));
check("call dial shows INCOMING", svgOf("dCall").includes("INCOMING") && svgOf("dCall").includes("SBSP APP"));
check("own station highlighted as call target (sage)", svgOf("kOwn").includes("#9bc997"));
snapshot("4-incoming");
dial("dialDown", "dCall", "calldial");
await sleep(300);
check("push on call dial answers call-2", invokes.some(i => i.cmd === "signaling_accept_call" && i.args.callId === "call-2"));
check("SBSP key green after accept", svgOf("kSp").includes('fill="#4b8747"'));
snapshot("5-answered");
dial("dialDown", "dCall", "calldial");
await sleep(300);
check("second push ends call-2", invokes.some(i => i.cmd === "signaling_end_call" && i.args.callId === "call-2"));

// --- volume
dial("dialRotate", "dVol", "volumedial", { ticks: 3, pressed: false }, { volumeType: "output", step: "2" });
await sleep(300);
const vol = invokes.filter(i => i.cmd === "audio_set_volume").pop();
check("volume dial +3 ticks -> 0.56", vol?.args.volumeType === "output" && vol?.args.volume === 0.56, JSON.stringify(vol?.args));

// --- own station toggles call source
keyDown("kOwn", "station", { stationId: "SBXP_APP" });
await sleep(300);
const st = invokes.filter(i => i.cmd === "remote_broadcast_store_sync" && i.args.store === "stations").pop();
check("own station press clears default source", st && st.args.state.defaultSource === null);

// --- prio
keyDown("kPrio", "prio", { kind: "call" });
await sleep(300);
const pr = invokes.filter(i => i.cmd === "remote_broadcast_store_sync" && i.args.store === "call").pop();
check("prio key arms call prio", pr?.args.state.prio === true && pr.args.state.callDisplay === null);
check("prio key turns yellow", svgOf("kPrio").includes("#f8ec2c"));

// --- PTT holds its key while pressed (the key sender runs dry here: nothing is really pressed)
keyDown("kPtt", "ptt", { key: "F13" });
await sleep(300);
check("PTT key shows TX while held", svgOf("kPtt").includes(">TX<") && !alerts.includes("kPtt") && proc.exitCode === null);
keyUp("kPtt", "ptt", { key: "F13" });
await sleep(300);
check("PTT key is idle again after release", svgOf("kPtt").includes(">PTT<") && !alerts.includes("kPtt"));

// --- vacs goes away and comes back
for (const c of vacsClients) c.terminate();
await sleep(700);
check("keys show offline when vacs disconnects", svgOf("kStation").includes("offline"));
await sleep(2500);
check("plugin reconnects to vacs", svgOf("kStation").includes("132.750") && !svgOf("kStation").includes("offline"));
snapshot("6-final");

// ------------------------------------------------------------ the shipped Stream Deck + profile
const pageOf = device => {
    const files = unzip(readFileSync(path.join(dir, `${profilePath(device)}.streamDeckProfile`)));
    const name = [...files.keys()].find(n => /\.sdProfile\/Profiles\/[^/]+\/manifest\.json$/.test(n));
    return JSON.parse(files.get(name).toString("utf8"));
};
const plus = DEVICES.find(d => d.id === "plus");
const page = pageOf(plus);
const pctx = [];
for (const c of page.Controllers) {
    for (const [pos, a] of Object.entries(c.Actions ?? {})) {
        const [col, row] = pos.split(",").map(Number);
        const ctx = `${c.Type === "Encoder" ? "pd" : "pk"}_${col}_${row}`;
        pctx.push({ ctx, type: c.Type, uuid: a.UUID, settings: a.Settings });
        send({ event: "willAppear", action: a.UUID, context: ctx, device: DEVICE, payload: { controller: c.Type, coordinates: { column: col, row }, settings: a.Settings, isInMultiAction: false, state: 0 } });
    }
}
send({ event: "willAppear", action: "com.ferrlab.vacs.radio", context: "pk_radio", device: DEVICE, payload: { controller: "Keypad", coordinates: { column: 0, row: 0 }, settings: {}, isInMultiAction: false, state: 0 } });
send({ event: "willAppear", action: "com.ferrlab.vacs.openprofile", context: "pk_open", device: DEVICE, payload: { controller: "Keypad", coordinates: { column: 0, row: 0 }, settings: {}, isInMultiAction: false, state: 0 } });
await sleep(800);
check("profile: Back key in row 2", page.Controllers[0].Actions["2,1"].UUID === "com.ferrlab.vacs.back" && svgOf("pk_2_1").includes("BACK"));
send({ event: "keyDown", action: "com.ferrlab.vacs.back", context: "pk_2_1", device: DEVICE, payload: { coordinates: { column: 2, row: 1 }, settings: {}, isInMultiAction: false, state: 0 } });
send({ event: "keyDown", action: "com.ferrlab.vacs.openprofile", context: "pk_open", device: DEVICE, payload: { coordinates: { column: 0, row: 0 }, settings: {}, isInMultiAction: false, state: 0 } });
await sleep(300);
check("Back asks Stream Deck for the previous profile", profileSwitches[0]?.device === DEVICE && profileSwitches[0]?.payload?.profile === undefined, JSON.stringify(profileSwitches[0]));
check("Open vacs switches to the bundled Stream Deck + profile", profileSwitches[1]?.device === DEVICE && profileSwitches[1]?.payload?.profile === profilePath(plus), JSON.stringify(profileSwitches[1]));
// Open vacs picks the profile built for the model the key is on
const openOn = async (device, ctx) => {
    send({ event: "willAppear", action: "com.ferrlab.vacs.openprofile", context: ctx, device, payload: { controller: "Keypad", coordinates: { column: 0, row: 0 }, settings: {}, isInMultiAction: false, state: 0 } });
    await sleep(100);
    keyDown(ctx, "openprofile", {}, device);
    await sleep(300);
};
await openOn(DEVICE_XL, "xl_open");
check("Open vacs on a Stream Deck XL opens the XL profile", profileSwitches[2]?.device === DEVICE_XL && profileSwitches[2]?.payload?.profile === profilePath(DEVICES.find(d => d.id === "xl")), JSON.stringify(profileSwitches[2]));
await openOn(DEVICE_STUDIO, "studio_open");
check("Open vacs on a model without a bundled profile alerts instead of switching", alerts.includes("studio_open") && profileSwitches.length === 3);
check("profile: PTT key is Left Ctrl, tagged as radio PTT", svgOf("pk_0_0").includes("L CTRL") && svgOf("pk_0_0").includes(">RAD<"));
check("profile: radio link key shows RX", svgOf("pk_radio").includes("RADIO") && svgOf("pk_radio").includes(">RX<"));
check("profile: connection key shows ONLINE", svgOf("pk_3_1").includes("ONLINE"));
check("profile: mic and chime dials", svgOf("pd_2_0").includes("MIC") && svgOf("pd_3_0").includes("CHIME"));
emitAll("radio:state", "TxActive");
await sleep(200);
check("radio:state TxActive turns radio key red TX", svgOf("pk_radio").includes(">TX<") && svgOf("pk_radio").includes("#ef4444"));
emitAll("radio:state", { RxActive: ["122.800"] });
await sleep(200);
check("radio:state RxActive (object form) handled", svgOf("pk_radio").includes("RX ACT"));
// call source cycles none -> SBXP_APP
for (let i = 0; i < 2; i++) {
    send({ event: "keyDown", action: "com.ferrlab.vacs.source", context: "pk_1_1", device: DEVICE, payload: { coordinates: { column: 1, row: 1 }, settings: {}, isInMultiAction: false, state: 0 } });
    await sleep(300);
    if (svgOf("pk_1_1").includes("SBXP")) break;
}
const src = invokes.filter(i => i.cmd === "remote_broadcast_store_sync" && i.args.store === "stations").pop();
check("call source key sets default source SBXP_APP", src?.args.state.defaultSource === "SBXP_APP" && svgOf("pk_1_1").includes("SBXP"));
// connection: short press online does nothing, hold disconnects, press reconnects
const kd = () => send({ event: "keyDown", action: "com.ferrlab.vacs.connection", context: "pk_3_1", device: DEVICE, payload: { coordinates: { column: 3, row: 1 }, settings: {}, isInMultiAction: false, state: 0 } });
const ku = () => send({ event: "keyUp", action: "com.ferrlab.vacs.connection", context: "pk_3_1", device: DEVICE, payload: { coordinates: { column: 3, row: 1 }, settings: {}, isInMultiAction: false, state: 0 } });
kd(); await sleep(100); ku(); await sleep(200);
check("short press while online does not disconnect", !invokes.some(i => i.cmd === "signaling_disconnect"));
kd(); await sleep(1400); ku(); await sleep(300);
check("hold disconnects from vacs network", invokes.some(i => i.cmd === "signaling_disconnect") && svgOf("pk_3_1").includes("OFFLINE"));
kd(); await sleep(100); ku(); await sleep(700);
check("press reconnects", invokes.some(i => i.cmd === "signaling_connect") && svgOf("pk_3_1").includes("ONLINE"));
if (SNAPSHOTS) {
    const row = (ids, w, h, name) => {
        const files = ids.map(ctx => {
            const f = path.join(outDir, `p-${ctx}.svg`);
            writeFileSync(f, svgOf(ctx));
            const p = f.replace(/\.svg$/, ".png");
            execFileSync("rsvg-convert", ["-w", String(w), "-h", String(h), "-o", p, f]);
            return p;
        });
        const out = path.join(outDir, `p-${name}.png`);
        execFileSync("convert", [...files, "+append", out]);
        return out;
    };
    emitAll("radio:state", "RxIdle");
    await sleep(300);
    const r1 = row(["pk_0_0", "pk_1_0", "pk_2_0", "pk_3_0"], 150, 150, "r1");
    const r2 = row(["pk_0_1", "pk_1_1", "pk_2_1", "pk_3_1"], 150, 150, "r2");
    const r3 = row(["pd_0_0", "pd_1_0", "pd_2_0", "pd_3_0"], 150, 75, "r3");
    execFileSync("convert", [r1, r2, r3, "-background", "#000", "-splice", "0x0", "-append", path.join(outDir, "profile.png")]);
}

// ------------------------------------------------------------ every other bundled profile
for (const device of DEVICES.filter(d => d !== plus)) {
    const shown = [];
    for (const c of pageOf(device).Controllers) {
        for (const [pos, a] of Object.entries(c.Actions)) {
            const [column, row] = pos.split(",").map(Number);
            const event = { action: a.UUID, context: `${device.id}_${c.Type}_${pos}`, device: DEVICE, payload: { controller: c.Type, coordinates: { column, row }, settings: a.Settings, isInMultiAction: false, state: 0 } };
            shown.push(event);
            send({ event: "willAppear", ...event });
        }
    }
    await sleep(500);
    const blank = shown.filter(e => !svgOf(e.context).startsWith("<svg")).map(e => e.context);
    const placeholders = shown.filter(e => svgOf(e.context).includes(">STATION<")).length;
    check(`${device.name} profile: all ${shown.length} actions render (${placeholders} station placeholders)`, blank.length === 0 && proc.exitCode === null, blank.join(" "));
    for (const event of shown) send({ event: "willDisappear", ...event });
}

proc.kill();
vacsWss.close();
sdWss.close();
const failed = results.filter(r => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
if (failed) console.log(pluginLog.slice(-3000));
process.exit(failed ? 1 : 0);
