import streamDeck, { SingletonAction } from "@elgato/streamdeck";
import { vacs } from "./vacs.js";
import { keySender, KEYS } from "./keysender.js";
import { keySvg, stripSvg, offlineKey, callStateColors, toDataUri } from "./render.js";
import { profileForDeviceType } from "./profiles.js";

const UUID = "com.ferrlab.vacs";
const log = streamDeck.logger.createScope("vacs");

vacs.on("log", m => log.info(m));
keySender.log = m => log.info(m);

// ----------------------------------------------------------------- shared state

const settingsById = new Map(); // action id -> settings
let blink = false;

const lastImage = new Map(); // action id -> last data uri (avoid redundant redraws)

async function setKeyImage(action, svg) {
    const uri = toDataUri(svg);
    if (lastImage.get(action.id) === uri) return;
    lastImage.set(action.id, uri);
    try {
        await action.setImage(uri);
    } catch {}
}

async function setStrip(action, svg) {
    const uri = toDataUri(svg);
    if (lastImage.get(action.id) === uri) return;
    lastImage.set(action.id, uri);
    try {
        await action.setFeedback({ canvas: uri });
    } catch {}
}

function fail(action, err) {
    log.warn(err?.message ?? String(err));
    action?.showAlert?.().catch(() => {});
}

function fmtDuration(ms) {
    const s = Math.max(0, Math.floor(ms / 1000));
    return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

const globToRegex = p =>
    new RegExp(`^${p.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".")}$`, "i");

function lines(text) {
    return String(text ?? "")
        .split(/\\n|\||\n/)
        .map(s => s.trim())
        .filter(Boolean);
}

// ----------------------------------------------------------------- base class

class VacsAction extends SingletonAction {
    onWillAppear(ev) {
        settingsById.set(ev.action.id, ev.payload.settings ?? {});
        lastImage.delete(ev.action.id);
        this.render(ev.action);
    }

    onWillDisappear(ev) {
        settingsById.delete(ev.action.id);
        lastImage.delete(ev.action.id);
    }

    onDidReceiveSettings(ev) {
        settingsById.set(ev.action.id, ev.payload.settings ?? {});
        lastImage.delete(ev.action.id);
        this.render(ev.action);
    }

    onSendToPlugin(ev) {
        if (ev.payload?.request === "catalog") sendCatalog();
    }

    settings(action) {
        return settingsById.get(action.id) ?? {};
    }

    renderAll() {
        for (const a of this.actions) this.render(a);
    }

    render() {}
}

function sendCatalog() {
    streamDeck.ui
        .sendToPropertyInspector({
            catalog: vacs.stationCatalog(),
            connected: vacs.linkUp,
            signaling: vacs.signaling,
            address: vacs.address,
            position: vacs.client?.displayName ?? null,
            transmit: vacs.transmitConfig ?? null,
            keys: Object.keys(KEYS),
        })
        .catch(() => {});
}

// ----------------------------------------------------------------- Station key

class StationKey extends VacsAction {
    manifestId = `${UUID}.station`;

    render(action) {
        const st = this.settings(action);
        const id = (st.stationId ?? "").trim();
        if (!id) return setKeyImage(action, keySvg({ lines: ["SET", "STATION"], color: "offline" }));
        const label = lines(st.label).length ? lines(st.label) : vacs.labelFor(id);
        if (!vacs.linkUp) return setKeyImage(action, offlineKey(label[0] ?? id));

        const s = vacs.stationState(id);
        if (!s.online) return setKeyImage(action, keySvg({ lines: label, color: "offline" }));
        const profileColor = vacs.profileKeys.get(id)?.color;
        const { color, highlight } = callStateColors(s, blink, profileColor);
        let badge;
        if (s.isCalling) badge = s.prio ? "PRIO" : "CALL";
        else if (s.defaultSource) badge = "SRC";
        else if (s.temporarySource) badge = "SRC1";
        return setKeyImage(action, keySvg({ lines: label, color, highlight, badge, dim: s.own && !s.temporarySource && !s.defaultSource }));
    }

    async onKeyDown(ev) {
        const id = (this.settings(ev.action).stationId ?? "").trim();
        try {
            await vacs.pressStation(id);
        } catch (err) {
            fail(ev.action, err);
        }
    }
}

// ----------------------------------------------------------------- PTT key

const KEY_LABEL = { ControlLeft: "L CTRL", ControlRight: "R CTRL", ScrollLock: "SCR LK", NumpadAdd: "NUM +", NumpadSubtract: "NUM -", NumpadMultiply: "NUM *", NumpadDivide: "NUM /", Numpad0: "NUM 0", AltRight: "R ALT" };

class PttKey extends VacsAction {
    manifestId = `${UUID}.ptt`;
    latched = new Set(); // action ids latched in toggle mode
    pressed = new Set();

    keyOf(action) {
        const k = this.settings(action).key;
        return KEYS[k] ? k : "F13";
    }

    render(action) {
        const st = this.settings(action);
        const key = this.keyOf(action);
        const tx = this.pressed.has(action.id) || this.latched.has(action.id);
        const label = lines(st.label).length ? lines(st.label) : ["PTT"];
        const tc = vacs.transmitConfig;
        let badge;
        if (tc) {
            const bound = [tc.pushToTalk, tc.radioPushToTalk, tc.pushToMute].includes(key);
            if (!bound) badge = "!";
            else if (tc.radioPushToTalk === key) badge = "RAD";
            else if (tc.pushToMute === key) badge = "PTM";
        }
        return setKeyImage(
            action,
            keySvg({
                lines: tx ? ["TX", ...label.slice(1)] : label,
                color: tx ? "red" : "dark",
                fg: tx ? "#ffffff" : "#f3f4f6",
                highlight: tx ? "yellow" : undefined,
                footer: st.mode === "toggle" ? `${KEY_LABEL[key] ?? key} · latch` : (KEY_LABEL[key] ?? key),
                badge,
            }),
        );
    }

    onWillAppear(ev) {
        super.onWillAppear(ev);
        keySender.warmUp();
    }

    onWillDisappear(ev) {
        if (this.pressed.has(ev.action.id) || this.latched.has(ev.action.id)) {
            try {
                keySender.up(this.keyOf(ev.action));
            } catch {}
        }
        this.pressed.delete(ev.action.id);
        this.latched.delete(ev.action.id);
        super.onWillDisappear(ev);
    }

    onKeyDown(ev) {
        const key = this.keyOf(ev.action);
        const toggle = this.settings(ev.action).mode === "toggle";
        try {
            if (toggle) {
                if (this.latched.has(ev.action.id)) {
                    this.latched.delete(ev.action.id);
                    keySender.up(key);
                } else {
                    this.latched.add(ev.action.id);
                    keySender.down(key);
                }
            } else {
                this.pressed.add(ev.action.id);
                keySender.down(key);
            }
        } catch (err) {
            fail(ev.action, err);
        }
        this.render(ev.action);
    }

    onKeyUp(ev) {
        if (this.pressed.delete(ev.action.id)) {
            try {
                keySender.up(this.keyOf(ev.action));
            } catch (err) {
                fail(ev.action, err);
            }
        }
        this.render(ev.action);
    }
}

// ----------------------------------------------------------------- Answer / End key

function incomingSorted() {
    return [...vacs.incomingCalls].sort((a, b) => Number(!!b.prio) - Number(!!a.prio));
}

function callSummary() {
    const d = vacs.callDisplay;
    if (!d) return undefined;
    const others = Object.entries(d.call.joinedParticipants ?? {})
        .filter(([cid]) => cid !== vacs.clientId)
        .map(([, p]) => p.target);
    const parties = d.type === "accepted" ? others : d.call.invitedTargets;
    const names = parties.map(t => vacs.nameForTarget(t)).filter(Boolean);
    const conf = otherCount(d) > 1;
    return {
        d,
        name: conf ? `CONF ${otherCount(d) + 1}` : (names[0] ?? vacs.nameForTarget(d.call.target)),
        started: vacs.callStartedAt.get(d.call.callId),
    };
}

const otherCount = d => (d.call.invitedTargets?.length ?? 0) + Math.max(Object.keys(d.call.joinedParticipants ?? {}).length - 1, 0);

class CallControlKey extends VacsAction {
    manifestId = `${UUID}.callcontrol`;

    render(action) {
        if (!vacs.linkUp) return setKeyImage(action, offlineKey("CALL"));
        const incoming = incomingSorted()[0];
        const cs = callSummary();
        if (incoming && vacs.canAcceptIncoming()) {
            const col = blink ? (incoming.prio ? "yellow" : "green") : "gray";
            return setKeyImage(action, keySvg({ lines: ["ANSWER", vacs.nameForSource(incoming.source)], color: col, badge: vacs.incomingCalls.length > 1 ? `+${vacs.incomingCalls.length - 1}` : incoming.prio ? "PRIO" : undefined }));
        }
        if (cs) {
            if (cs.d.type === "rejected" || cs.d.type === "error")
                return setKeyImage(action, keySvg({ lines: [cs.d.type === "rejected" ? "BUSY" : "ERROR", cs.name], color: blink ? "red" : "gray", footer: "clear" }));
            if (cs.d.type === "outgoing")
                return setKeyImage(action, keySvg({ lines: ["CALLING", cs.name], color: "gray", highlight: "green", footer: "END" }));
            return setKeyImage(action, keySvg({ lines: ["END", cs.name], color: cs.d.prioTargets?.length ? "yellow" : "green", footer: cs.started ? fmtDuration(Date.now() - cs.started) : undefined, badge: incoming ? "WAIT" : undefined }));
        }
        return setKeyImage(action, keySvg({ lines: ["END"], color: "gray", dim: true }));
    }

    async onKeyDown(ev) {
        try {
            const incoming = incomingSorted()[0];
            if (incoming && vacs.canAcceptIncoming()) return await vacs.acceptCall(incoming.callId);
            if (vacs.callDisplay) return await vacs.endCall();
        } catch (err) {
            fail(ev.action, err);
        }
    }
}

// ----------------------------------------------------------------- Prio key

class PrioKey extends VacsAction {
    manifestId = `${UUID}.prio`;

    render(action) {
        const radio = this.settings(action).kind === "radio";
        if (!vacs.linkUp) return setKeyImage(action, offlineKey(radio ? "R PRIO" : "PRIO"));
        const on = radio ? vacs.radioPrio : vacs.prio;
        return setKeyImage(
            action,
            keySvg({
                lines: radio ? ["RADIO", "PRIO"] : ["PRIO"],
                color: on ? "yellow" : "gray",
                highlight: radio && !on && vacs.implicitRadioPrio ? "yellow" : undefined,
            }),
        );
    }

    async onKeyDown(ev) {
        try {
            if (this.settings(ev.action).kind === "radio") await vacs.setRadioPrio(!vacs.radioPrio);
            else await vacs.setPrio(!vacs.prio);
        } catch (err) {
            fail(ev.action, err);
        }
    }
}

// ----------------------------------------------------------------- Say again key

class SayAgainKey extends VacsAction {
    manifestId = `${UUID}.sayagain`;
    playingUntil = 0;

    render(action) {
        if (!vacs.linkUp) return setKeyImage(action, offlineKey("SAY AGN"));
        const playing = Date.now() < this.playingUntil;
        return setKeyImage(action, keySvg({ lines: ["SAY", "AGAIN"], color: playing ? "cornflower" : "gray" }));
    }

    async onKeyDown(ev) {
        try {
            if (Date.now() < this.playingUntil) {
                this.playingUntil = 0;
                await vacs.invoke("playback_stop");
            } else {
                const clip = await vacs.invoke("playback_say_again", { deviceType: vacs.playbackDevice || "Output" });
                if (!clip) return fail(ev.action, new Error("No recording to replay yet"));
                const ms = Number(clip.durationMs ?? clip.duration_ms ?? 4000);
                this.playingUntil = Date.now() + (Number.isFinite(ms) ? ms : 4000);
            }
        } catch (err) {
            fail(ev.action, err);
        }
        this.render(ev.action);
    }
}

// ----------------------------------------------------------------- Call source key

function ownStations() {
    const order = new Map(vacs.positionDefaultSources.map((s, i) => [s, i]));
    return [...vacs.stations.entries()]
        .filter(([, own]) => own)
        .map(([id]) => id)
        .sort((a, b) => (order.get(a) ?? 1e9) - (order.get(b) ?? 1e9) || a.localeCompare(b));
}

class SourceKey extends VacsAction {
    manifestId = `${UUID}.source`;

    render(action) {
        if (!vacs.linkUp) return setKeyImage(action, offlineKey("SOURCE"));
        const tmp = vacs.temporarySource;
        const src = tmp ?? vacs.defaultSource;
        if (!src) return setKeyImage(action, keySvg({ lines: ["SOURCE", "POSITION"], color: "gray", footer: `${ownStations().length} own` }));
        return setKeyImage(
            action,
            keySvg({ lines: ["SOURCE", ...vacs.labelFor(src).slice(0, 2)], color: tmp ? "peach" : "honey", footer: tmp ? "next call" : undefined }),
        );
    }

    // Cycles the default call source: none -> own station 1 -> own station 2 -> ... -> none
    async onKeyDown(ev) {
        const own = [undefined, ...ownStations()];
        if (own.length < 2) return fail(ev.action, new Error("No own stations to call from"));
        const cur = Math.max(0, own.indexOf(vacs.defaultSource));
        vacs.defaultSource = own[(cur + 1) % own.length];
        vacs.temporarySource = undefined;
        vacs.changed();
        await vacs.broadcastStations();
    }
}

// ----------------------------------------------------------------- Radio link key (TrackAudio / AfV)

const RADIO_FACE = {
    NotConfigured: { lines: ["RADIO", "n/a"], color: "gray", dim: true },
    Disconnected: { lines: ["RADIO", "DISC"], color: "red" },
    Connected: { lines: ["RADIO", "NO VOICE"], color: "honey" },
    VoiceConnected: { lines: ["RADIO", "OK"], color: "green" },
    RxIdle: { lines: ["RADIO", "RX"], color: "green" },
    RxActive: { lines: ["RADIO", "RX ACT"], color: "cornflower" },
    TxActive: { lines: ["RADIO", "TX"], color: "red", fg: "#ffffff" },
    Error: { lines: ["RADIO", "ERROR"], color: "red" },
};

class RadioKey extends VacsAction {
    manifestId = `${UUID}.radio`;

    render(action) {
        if (!vacs.linkUp) return setKeyImage(action, offlineKey("RADIO"));
        const face = RADIO_FACE[vacs.radioState] ?? { lines: ["RADIO", "?"], color: "gray" };
        const needsFix = ["Disconnected", "Error", "Connected"].includes(vacs.radioState);
        return setKeyImage(action, keySvg({ ...face, footer: needsFix ? "reconnect" : undefined }));
    }

    async onKeyDown(ev) {
        try {
            await vacs.invoke("radio_reconnect");
            ev.action.showOk().catch(() => {});
        } catch (err) {
            fail(ev.action, err);
        }
    }
}

// ----------------------------------------------------------------- vacs network connection key

const HOLD_TO_DISCONNECT_MS = 1200;

class ConnectionKey extends VacsAction {
    manifestId = `${UUID}.connection`;
    downAt = new Map();

    render(action) {
        if (!vacs.linkUp) return setKeyImage(action, offlineKey("VACS"));
        const pos = (vacs.client?.displayName ?? "").replaceAll("_", " ");
        if (vacs.signaling === "connected")
            return setKeyImage(action, keySvg({ lines: ["ONLINE", pos], color: "green", footer: "hold = off" }));
        if (vacs.signaling === "connecting")
            return setKeyImage(action, keySvg({ lines: ["CONNECT", "…"], color: blink ? "yellow" : "gray" }));
        return setKeyImage(action, keySvg({ lines: ["OFFLINE"], color: "gray", footer: "press = on" }));
    }

    async onKeyDown(ev) {
        this.downAt.set(ev.action.id, Date.now());
        if (vacs.signaling === "connected") return;
        try {
            await vacs.connectNetwork();
        } catch (err) {
            fail(ev.action, err);
        }
    }

    async onKeyUp(ev) {
        const held = Date.now() - (this.downAt.get(ev.action.id) ?? Date.now());
        this.downAt.delete(ev.action.id);
        if (vacs.signaling !== "connected") return;
        if (held < HOLD_TO_DISCONNECT_MS) return; // short press while online does nothing
        try {
            await vacs.disconnectNetwork();
            ev.action.showOk().catch(() => {});
        } catch (err) {
            fail(ev.action, err);
        }
    }
}

// ----------------------------------------------------------------- Profile navigation keys

// Back: returns to the profile that was active before (your normal profile)
class BackKey extends VacsAction {
    manifestId = `${UUID}.back`;

    render(action) {
        return setKeyImage(action, keySvg({ lines: ["◀", "BACK"], color: "dark", fg: "#f3f4f6" }));
    }

    async onKeyDown(ev) {
        try {
            await streamDeck.profiles.switchToProfile(ev.action.device.id);
        } catch (err) {
            fail(ev.action, err);
        }
    }
}

// Open vacs: for your normal profile, jumps into the vacs profile bundled for this Stream Deck model
class OpenProfileKey extends VacsAction {
    manifestId = `${UUID}.openprofile`;

    render(action) {
        if (!vacs.linkUp) return setKeyImage(action, keySvg({ lines: ["vacs", "▶"], color: "offline" }));
        const ringing = vacs.incomingCalls.length > 0;
        return setKeyImage(
            action,
            keySvg({ lines: ["vacs", "▶"], color: ringing ? (blink ? "green" : "gray") : vacs.callDisplay ? "green" : "dark", fg: ringing || vacs.callDisplay ? undefined : "#f3f4f6", badge: ringing ? "CALL" : undefined }),
        );
    }

    async onKeyDown(ev) {
        const device = ev.action.device;
        const profile = profileForDeviceType(device.type);
        if (!profile) return fail(ev.action, new Error(`No vacs profile is bundled for ${device.name ?? "this device"} (type ${device.type})`));
        try {
            await streamDeck.profiles.switchToProfile(device.id, profile);
        } catch (err) {
            fail(ev.action, err);
        }
    }
}

// ----------------------------------------------------------------- Station browser dial

class StationDial extends VacsAction {
    manifestId = `${UUID}.stationdial`;
    selected = new Map(); // action id -> stationId

    list(action) {
        const st = this.settings(action);
        const patterns = String(st.include ?? "")
            .split(/[,\s]+/)
            .filter(Boolean)
            .map(globToRegex);
        const showOwn = st.showOwn === true;
        const onlineOnly = (st.scope ?? "online") === "online";
        return vacs
            .stationCatalog()
            .filter(s => (onlineOnly ? s.online : true))
            .filter(s => showOwn || !s.own)
            .filter(s => !patterns.length || patterns.some(r => r.test(s.id)));
    }

    current(action) {
        const list = this.list(action);
        if (!list.length) return { list, index: -1, item: undefined };
        let index = list.findIndex(s => s.id === this.selected.get(action.id));
        if (index < 0) index = 0;
        return { list, index, item: list[index] };
    }

    render(action) {
        if (!vacs.linkUp) return setStrip(action, stripSvg({ title: "STATIONS", main: "vacs offline", color: "offline" }));
        const { list, index, item } = this.current(action);
        if (!item)
            return setStrip(action, stripSvg({ title: "STATIONS", main: "none online", sub: vacs.signaling === "connected" ? "check filter" : "not connected", color: "offline" }));
        const s = vacs.stationState(item.id);
        const label = vacs.labelFor(item.id);
        let color, highlight;
        if (!s.online) color = "offline";
        else ({ color, highlight } = callStateColors(s, blink, vacs.profileKeys.get(item.id)?.color));
        const prev = list[(index - 1 + list.length) % list.length];
        const next = list[(index + 1) % list.length];
        return setStrip(
            action,
            stripSvg({
                title: "STATIONS",
                corner: `${index + 1}/${list.length}`,
                main: label.slice(0, 2).join(" "),
                sub: label.slice(2).join(" ") || (s.isCalling ? "calling" : s.inCall ? "in call" : ""),
                color,
                highlight,
                dim: s.own,
                left: list.length > 1 ? prev.id : undefined,
                right: list.length > 1 ? next.id : undefined,
            }),
        );
    }

    onDialRotate(ev) {
        const { list, index } = this.current(ev.action);
        if (!list.length) return;
        const n = (((index + ev.payload.ticks) % list.length) + list.length) % list.length;
        this.selected.set(ev.action.id, list[n].id);
        this.render(ev.action);
    }

    async press(action) {
        const { item } = this.current(action);
        if (!item) return fail(action, new Error("No station selected"));
        try {
            await vacs.pressStation(item.id);
        } catch (err) {
            fail(action, err);
        }
    }

    onDialDown(ev) {
        return this.press(ev.action);
    }

    onTouchTap(ev) {
        if (ev.payload.hold) {
            // long touch: jump back to the first station
            this.selected.delete(ev.action.id);
            return this.render(ev.action);
        }
        return this.press(ev.action);
    }

    // Jump to a station that starts calling us
    followIncoming(call) {
        const stationId = call?.source?.stationId;
        if (!stationId) return;
        for (const a of this.actions) {
            if (this.settings(a).follow === false) continue;
            if (this.list(a).some(s => s.id === stationId)) this.selected.set(a.id, stationId);
        }
    }
}

// ----------------------------------------------------------------- Call status dial

class CallDial extends VacsAction {
    manifestId = `${UUID}.calldial`;
    sel = new Map(); // action id -> incoming index

    render(action) {
        if (!vacs.linkUp) return setStrip(action, stripSvg({ title: "CALL", main: "vacs offline", color: "offline" }));
        if (vacs.signaling !== "connected")
            return setStrip(action, stripSvg({ title: "CALL", main: "NOT CONNECTED", sub: "vacs network", color: "offline" }));

        const incoming = incomingSorted();
        const cs = callSummary();
        if (incoming.length && (!cs || cs.d.type !== "accepted" || vacs.canAcceptIncoming())) {
            const i = Math.min(this.sel.get(action.id) ?? 0, incoming.length - 1);
            const c = incoming[i];
            return setStrip(
                action,
                stripSvg({
                    title: c.prio ? "PRIO CALL" : "INCOMING",
                    corner: incoming.length > 1 ? `${i + 1}/${incoming.length}` : "",
                    main: vacs.nameForSource(c.source),
                    sub: c.target?.station ? `to ${vacs.nameForTarget(c.target)}` : "push to answer",
                    color: blink ? (c.prio ? "yellow" : "green") : "gray",
                }),
            );
        }
        if (cs) {
            if (cs.d.type === "rejected" || cs.d.type === "error")
                return setStrip(action, stripSvg({ title: cs.d.type === "rejected" ? "REJECTED" : "ERROR", main: cs.name, sub: "push to clear", color: blink ? "red" : "gray" }));
            if (cs.d.type === "outgoing")
                return setStrip(action, stripSvg({ title: "CALLING", main: cs.name, sub: "push to cancel", color: "gray", highlight: "green" }));
            return setStrip(
                action,
                stripSvg({
                    title: vacs.conferenceState === "active" ? "CONFERENCE" : "IN CALL",
                    corner: incoming.length ? `+${incoming.length} waiting` : "",
                    main: cs.name,
                    sub: cs.started ? fmtDuration(Date.now() - cs.started) : "",
                    color: cs.d.prioTargets?.length ? "yellow" : "green",
                }),
            );
        }
        // Idle: show the call source (rotate to change it) and prio state
        const src = vacs.temporarySource ?? vacs.defaultSource;
        return setStrip(
            action,
            stripSvg({
                title: vacs.prio ? "IDLE · PRIO ARMED" : "IDLE · SOURCE",
                corner: vacs.client?.frequency ?? "",
                main: src ? vacs.labelFor(src).slice(0, 2).join(" ") : (vacs.client?.displayName ?? "").replaceAll("_", " "),
                sub: src ? (vacs.temporarySource ? "next call only" : "default source") : "position",
                color: vacs.prio ? "yellow" : vacs.temporarySource ? "peach" : src ? "honey" : "dark",
            }),
        );
    }

    ownStations() {
        const order = new Map(vacs.positionDefaultSources.map((s, i) => [s, i]));
        return [...vacs.stations.entries()]
            .filter(([, own]) => own)
            .map(([id]) => id)
            .sort((a, b) => (order.get(a) ?? 1e9) - (order.get(b) ?? 1e9) || a.localeCompare(b));
    }

    onDialRotate(ev) {
        const incoming = incomingSorted();
        if (incoming.length) {
            const i = this.sel.get(ev.action.id) ?? 0;
            this.sel.set(ev.action.id, (((i + ev.payload.ticks) % incoming.length) + incoming.length) % incoming.length);
            return this.render(ev.action);
        }
        if (vacs.callDisplay) return;
        // idle: rotate through own stations as the default call source (first slot = none)
        const own = [undefined, ...this.ownStations()];
        if (own.length < 2) return;
        const cur = Math.max(0, own.indexOf(vacs.defaultSource));
        const next = own[(((cur + ev.payload.ticks) % own.length) + own.length) % own.length];
        vacs.defaultSource = next;
        vacs.temporarySource = undefined;
        vacs.changed();
        vacs.broadcastStations();
    }

    async press(action) {
        try {
            const incoming = incomingSorted();
            const cs = callSummary();
            if (incoming.length && vacs.canAcceptIncoming()) {
                const i = Math.min(this.sel.get(action.id) ?? 0, incoming.length - 1);
                this.sel.delete(action.id);
                return await vacs.acceptCall(incoming[i].callId);
            }
            if (cs) return await vacs.endCall();
            return await vacs.setPrio(!vacs.prio);
        } catch (err) {
            fail(action, err);
        }
    }

    onDialDown(ev) {
        return this.press(ev.action);
    }

    async onTouchTap(ev) {
        if (ev.payload.hold) {
            try {
                await vacs.setPrio(!vacs.prio);
            } catch (err) {
                fail(ev.action, err);
            }
            return;
        }
        return this.press(ev.action);
    }
}

// ----------------------------------------------------------------- Volume dial

const VOLUME_LABEL = { output: "OUTPUT", input: "MIC", click: "CLICK", chime: "CHIME" };

class VolumeDial extends VacsAction {
    manifestId = `${UUID}.volumedial`;
    pendingTimer = new Map();
    muted = new Map(); // volumeType -> previous level

    type(action) {
        const t = this.settings(action).volumeType;
        return VOLUME_LABEL[t] ? t : "output";
    }

    onWillAppear(ev) {
        super.onWillAppear(ev);
        if (vacs.linkUp) vacs.refreshVolumes().catch(() => {});
    }

    render(action) {
        const type = this.type(action);
        if (!vacs.linkUp) return setStrip(action, stripSvg({ title: "VOLUME", main: "vacs offline", color: "offline" }));
        const v = vacs.volumes?.[type];
        if (v === undefined) return setStrip(action, stripSvg({ title: "VOLUME", main: VOLUME_LABEL[type], sub: "…" }));
        const muted = this.muted.has(type) && v === 0;
        return setStrip(
            action,
            stripSvg({
                title: `VOLUME · ${VOLUME_LABEL[type]}`,
                main: muted ? "MUTED" : `${Math.round(v * 100)}%`,
                color: muted ? "red" : "dark",
                bar: v,
            }),
        );
    }

    set(action, value) {
        const type = this.type(action);
        value = Math.round(Math.max(0, Math.min(1, value)) * 100) / 100;
        vacs.volumes = { ...(vacs.volumes ?? {}), [type]: value };
        if (value > 0) this.muted.delete(type);
        vacs.changed();
        clearTimeout(this.pendingTimer.get(action.id));
        this.pendingTimer.set(
            action.id,
            setTimeout(() => {
                vacs.invoke("audio_set_volume", { volumeType: type, volume: value }).catch(err => fail(action, err));
            }, 60),
        );
    }

    onDialRotate(ev) {
        if (!vacs.volumes) return;
        const step = Math.max(1, Math.min(20, Number(this.settings(ev.action).step) || 2)) / 100;
        const type = this.type(ev.action);
        this.set(ev.action, (vacs.volumes[type] ?? 0.5) + ev.payload.ticks * step);
    }

    toggleMute(action) {
        if (!vacs.volumes) return;
        const type = this.type(action);
        const v = vacs.volumes[type] ?? 0;
        if (v > 0) {
            this.muted.set(type, v);
            this.set(action, 0);
        } else {
            const prev = this.muted.get(type) ?? 0.5;
            this.muted.delete(type);
            this.set(action, prev);
        }
    }

    onDialDown(ev) {
        this.toggleMute(ev.action);
    }

    onTouchTap(ev) {
        if (ev.payload.hold) return vacs.refreshVolumes().catch(() => {});
        this.toggleMute(ev.action);
    }
}

// ----------------------------------------------------------------- wiring

const all = [
    new StationKey(),
    new PttKey(),
    new CallControlKey(),
    new PrioKey(),
    new SayAgainKey(),
    new SourceKey(),
    new RadioKey(),
    new ConnectionKey(),
    new BackKey(),
    new OpenProfileKey(),
    new StationDial(),
    new CallDial(),
    new VolumeDial(),
];
const stationDial = all.find(a => a instanceof StationDial);
const volumeDial = all.find(a => a instanceof VolumeDial);

for (const a of all) streamDeck.actions.registerAction(a);

const renderAll = () => {
    for (const a of all) a.renderAll();
};

let renderQueued = false;
vacs.on("change", () => {
    if (renderQueued) return;
    renderQueued = true;
    setImmediate(() => {
        renderQueued = false;
        renderAll();
    });
});

vacs.on("incoming", call => stationDial.followIncoming(call));

// Blink / timer tick (also refreshes call durations)
setInterval(() => {
    blink = !blink;
    renderAll();
}, 500);

// Refresh volumes now and then so changes made in the vacs UI show up on the dials
setInterval(() => {
    if (vacs.linkUp && [...volumeDial.actions].length) vacs.refreshVolumes().catch(() => {});
}, 10000);

streamDeck.settings.onDidReceiveGlobalSettings(ev => {
    vacs.setAddress(ev.settings?.address);
});

const release = () => keySender.dispose();
process.on("exit", release);
process.on("SIGINT", () => process.exit(0));
process.on("SIGTERM", () => process.exit(0));

await streamDeck.connect();

let address = "127.0.0.1:9600";
try {
    const g = await streamDeck.settings.getGlobalSettings();
    if (g?.address) address = String(g.address);
} catch {}
vacs.start(address);
log.info(`vacs plugin started, target ${vacs.url()}`);
