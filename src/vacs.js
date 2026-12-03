// vacs remote-control client and state model.
//
// Talks to the vacs desktop client's embedded remote-control server
// (Settings > Remote, default 0.0.0.0:9600, WebSocket path /ws).
// The call/station logic below mirrors vacs-client/frontend so a Stream Deck
// key behaves exactly like the matching direct-access key in the vacs UI.

import { EventEmitter } from "node:events";
import { randomUUID } from "node:crypto";
import WebSocket from "ws";

const SUBSCRIBED_EVENTS = [
    "signaling:connected",
    "signaling:disconnected",
    "signaling:reconnecting",
    "signaling:station-list",
    "signaling:station-changes",
    "signaling:client-list",
    "signaling:client-connected",
    "signaling:client-disconnected",
    "signaling:call-invitation",
    "signaling:outgoing-call",
    "signaling:accept-incoming-call",
    "signaling:call-update",
    "signaling:call-end",
    "signaling:force-call-end",
    "signaling:call-reject",
    "webrtc:call-connected",
    "webrtc:call-disconnected",
    "webrtc:call-degraded",
    "webrtc:call-reconnecting",
    "webrtc:call-error",
    "audio:radio-prio",
    "radio:state",
    "audio:implicit-radio-prio",
    "auth:unauthenticated",
    "store:sync",
];

const CALL_EVENTS = new Set([
    "signaling:call-invitation",
    "signaling:outgoing-call",
    "signaling:accept-incoming-call",
    "signaling:call-update",
    "signaling:call-end",
    "signaling:force-call-end",
    "signaling:call-reject",
    "webrtc:call-error",
]);

// ---------------------------------------------------------------- helpers

export const sameTarget = (a, b) =>
    (a?.client ?? undefined) === (b?.client ?? undefined) &&
    (a?.position ?? undefined) === (b?.position ?? undefined) &&
    (a?.station ?? undefined) === (b?.station ?? undefined);

export function hasTarget(collection, target) {
    if (!collection) return false;
    for (const value of Object.values(collection)) {
        if (value && typeof value.target === "object") {
            if (sameTarget(value.target, target)) return true;
        } else if (sameTarget(value, target)) {
            return true;
        }
    }
    return false;
}

export const participantCount = (participants, excludeSelf = false) =>
    Math.max(Object.keys(participants ?? {}).length - (excludeSelf ? 1 : 0), 0);

export const otherPartyCount = call =>
    (call.invitedTargets?.length ?? 0) + participantCount(call.joinedParticipants, true);

export function callSourceToTarget(source) {
    if (source?.stationId != null) return { station: source.stationId };
    if (source?.positionId != null) return { position: source.positionId };
    return { client: source?.clientId };
}

// RadioState serializes as "RxIdle" or {"RxActive": [...]}
function normalizeRadioState(v) {
    if (typeof v === "string") return v;
    if (v && typeof v === "object") return Object.keys(v)[0];
    return undefined;
}

const isTerminal = d => d !== undefined && (d.type === "error" || d.type === "rejected");

function deriveIsConferenceLeader(leader, ownClientId) {
    if (leader === undefined || leader === null) return undefined;
    return leader === ownClientId;
}

// ---------------------------------------------------------------- client

export class VacsClient extends EventEmitter {
    constructor() {
        super();
        this.setMaxListeners(100);
        this.address = "127.0.0.1:9600";
        this.instanceId = `streamdeck-${randomUUID()}`;
        this.ws = undefined;
        this.pending = new Map();
        this.retryMs = 1000;
        this.retryTimer = undefined;
        this.pingTimer = undefined;
        this.syncTimer = undefined;
        this.stopped = true;
        this.resetState();
    }

    resetState() {
        this.linkUp = false; // WebSocket to vacs is open
        this.signaling = "disconnected"; // vacs <-> vacs server
        this.clientId = undefined;
        this.client = undefined; // own ClientInfo
        this.stations = new Map(); // StationId -> own(bool)
        this.clients = new Map(); // ClientId -> ClientInfo
        this.positionDefaultSources = [];
        this.defaultSource = undefined;
        this.temporarySource = undefined;
        this.callConfig = {
            highlightIncomingCallTarget: true,
            enablePriorityCalls: true,
            endActiveCallOnAccept: false,
        };
        this.profileKeys = new Map(); // StationId -> {label: string[], color}
        this.profileOrder = []; // StationIds in profile order
        this.callDisplay = undefined;
        this.incomingCalls = [];
        this.prio = false;
        this.conferenceState = "inactive";
        this.radioPrio = false;
        this.implicitRadioPrio = false;
        this.radioState = undefined; // vacs RadioState (TrackAudio / AfV link)
        this.transmitConfig = undefined;
        this.playbackDevice = "Output";
        this.volumes = undefined;
        this.callStartedAt = new Map(); // CallId -> ms epoch when accepted
    }

    // ------------------------------------------------------------ connection

    start(address) {
        if (address) this.address = address;
        this.stopped = false;
        this.connect();
    }

    setAddress(address) {
        const next = (address || "127.0.0.1:9600").trim();
        if (next === this.address && this.ws) return;
        this.address = next;
        this.reconnectNow();
    }

    reconnectNow() {
        clearTimeout(this.retryTimer);
        this.retryMs = 1000;
        if (this.ws) {
            try {
                this.ws.terminate();
            } catch {}
        } else if (!this.stopped) {
            this.connect();
        }
    }

    url() {
        const a = this.address.replace(/^wss?:\/\//, "").replace(/\/ws\/?$/, "").replace(/\/$/, "");
        return `ws://${a}/ws`;
    }

    connect() {
        if (this.stopped) return;
        clearTimeout(this.retryTimer);
        let ws;
        try {
            ws = new WebSocket(this.url(), { handshakeTimeout: 4000 });
        } catch (err) {
            this.emit("log", `connect failed: ${err}`);
            this.scheduleReconnect();
            return;
        }
        this.ws = ws;

        ws.on("open", () => {
            this.retryMs = 1000;
            this.linkUp = true;
            this.emit("log", `connected to ${this.url()}`);
            for (const event of SUBSCRIBED_EVENTS) this.send({ type: "subscribe", event });
            this.pingTimer = setInterval(() => this.send({ type: "ping" }), 15000);
            this.bootstrap();
            this.changed();
        });

        ws.on("message", data => {
            let msg;
            try {
                msg = JSON.parse(data.toString());
            } catch {
                return;
            }
            this.handleMessage(msg);
        });

        const onGone = () => {
            if (this.ws !== ws) return;
            clearInterval(this.pingTimer);
            this.ws = undefined;
            for (const { reject } of this.pending.values()) reject(new Error("vacs connection closed"));
            this.pending.clear();
            const wasUp = this.linkUp;
            const address = this.address;
            this.resetState();
            this.address = address;
            if (wasUp) this.emit("log", "disconnected from vacs");
            this.changed();
            this.scheduleReconnect();
        };
        ws.on("close", onGone);
        ws.on("error", err => {
            this.emit("log", `ws error: ${err.message}`);
            onGone();
        });
    }

    scheduleReconnect() {
        if (this.stopped) return;
        clearTimeout(this.retryTimer);
        this.retryTimer = setTimeout(() => this.connect(), this.retryMs);
        this.retryMs = Math.min(this.retryMs * 2, 10000);
    }

    send(obj) {
        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
            this.ws.send(JSON.stringify(obj));
            return true;
        }
        return false;
    }

    invoke(cmd, args = {}) {
        return new Promise((resolve, reject) => {
            const id = randomUUID();
            if (!this.send({ type: "invoke", id, cmd, args })) {
                reject(new Error("vacs is not connected"));
                return;
            }
            const timer = setTimeout(() => {
                this.pending.delete(id);
                reject(new Error(`vacs command ${cmd} timed out`));
            }, 10000);
            this.pending.set(id, {
                resolve: v => {
                    clearTimeout(timer);
                    resolve(v);
                },
                reject: e => {
                    clearTimeout(timer);
                    reject(e);
                },
            });
        });
    }

    async bootstrap() {
        try {
            await this.refreshSession();
        } catch (err) {
            this.emit("log", `session state failed: ${err.message}`);
        }
        this.refreshVolumes().catch(() => {});
        this.invoke("keybinds_get_transmit_config")
            .then(cfg => {
                this.transmitConfig = cfg;
                this.changed();
            })
            .catch(() => {});
        this.invoke("radio_get_state")
            .then(r => {
                this.radioState = normalizeRadioState(r?.state ?? r);
                this.changed();
            })
            .catch(() => {});
        this.requestStoreSync();
    }

    async refreshSession() {
        const s = await this.invoke("remote_get_session_state");
        this.signaling = s.connectionState ?? "disconnected";
        this.clientId = s.clientId ?? undefined;
        this.client = s.sessionInfo?.client;
        this.positionDefaultSources = s.defaultCallSources ?? [];
        this.stations = new Map((s.stations ?? []).map(st => [st.id, st.own]));
        this.clients = new Map((s.clients ?? []).map(c => [c.id, c]));
        if (s.callConfig) this.callConfig = { ...this.callConfig, ...s.callConfig };
        this.indexProfile(s.sessionInfo?.profile);
        this.changed();
    }

    async refreshVolumes() {
        this.volumes = await this.invoke("audio_get_volumes");
        this.changed();
        return this.volumes;
    }

    requestStoreSync() {
        this.invoke("remote_request_store_sync").catch(() => {});
    }

    // After any call event, ask the desktop frontend to re-broadcast its
    // authoritative call state so this model can never drift for long.
    scheduleReconcile() {
        clearTimeout(this.syncTimer);
        this.syncTimer = setTimeout(() => this.requestStoreSync(), 350);
    }

    indexProfile(sessionProfile) {
        const profile = sessionProfile?.activeProfile?.profile;
        if (sessionProfile?.type === "unchanged" && this.profileOrder.length > 0) return;
        this.profileKeys = new Map();
        this.profileOrder = [];
        const walk = node => {
            if (!node || typeof node !== "object") return;
            if (Array.isArray(node)) {
                node.forEach(walk);
                return;
            }
            if (typeof node.stationId === "string" && !this.profileKeys.has(node.stationId)) {
                this.profileKeys.set(node.stationId, {
                    label: Array.isArray(node.label) ? node.label : [],
                    color: node.color,
                });
                this.profileOrder.push(node.stationId);
            }
            for (const v of Object.values(node)) if (v && typeof v === "object") walk(v);
        };
        walk(profile);
    }

    changed() {
        this.emit("change");
    }

    // ------------------------------------------------------------ inbound

    handleMessage(msg) {
        if (msg.type === "response") {
            const p = this.pending.get(msg.id);
            if (!p) return;
            this.pending.delete(msg.id);
            if (msg.ok) p.resolve(msg.data ?? null);
            else {
                const e = new Error(msg.error?.detail || msg.error?.title || "vacs error");
                e.problem = msg.error;
                p.reject(e);
            }
            return;
        }
        if (msg.type !== "event") return;

        const { name, payload } = msg;
        try {
            this.applyEvent(name, payload);
        } catch (err) {
            this.emit("log", `event ${name} failed: ${err.message}`);
        }
        if (CALL_EVENTS.has(name)) this.scheduleReconcile();
        if (name === "signaling:call-invitation") this.emit("incoming", payload);
        this.changed();
    }

    applyEvent(name, p) {
        switch (name) {
            case "signaling:connected":
                this.signaling = "connected";
                this.refreshSession().catch(() => {});
                break;
            case "signaling:reconnecting":
                this.signaling = "connecting";
                break;
            case "signaling:disconnected":
            case "auth:unauthenticated":
                this.signaling = "disconnected";
                this.stations = new Map();
                this.clients = new Map();
                this.callDisplay = undefined;
                this.incomingCalls = [];
                this.conferenceState = "inactive";
                break;
            case "signaling:station-list":
                this.stations = new Map((p ?? []).map(s => [s.id, s.own]));
                this.checkSourcesAreOwn();
                break;
            case "signaling:station-changes":
                this.applyStationChanges(p ?? []);
                break;
            case "signaling:client-list":
                this.clients = new Map((p ?? []).map(c => [c.id, c]));
                break;
            case "signaling:client-connected":
                if (p?.id) this.clients.set(p.id, p);
                break;
            case "signaling:client-disconnected":
                this.clients.delete(p);
                break;
            case "signaling:call-invitation":
                this.incomingCalls = [...this.incomingCalls.filter(c => c.callId !== p.callId), p];
                break;
            case "signaling:outgoing-call":
                this.applyOutgoingCall(p);
                break;
            case "signaling:accept-incoming-call":
                this.acceptIncomingCall(p);
                break;
            case "signaling:call-update":
                this.updateCall(p);
                break;
            case "signaling:call-end":
                this.removeCall(p, true);
                break;
            case "signaling:force-call-end":
                this.removeCall(p, false);
                break;
            case "signaling:call-reject":
                this.rejectTargets(p.callId, p.targets ?? []);
                break;
            case "webrtc:call-connected":
                this.setConnectionState(p, "connected");
                break;
            case "webrtc:call-disconnected":
                this.setConnectionState(p, "disconnected");
                break;
            case "webrtc:call-degraded":
                this.setConnectionState(p, "degraded");
                break;
            case "webrtc:call-reconnecting":
                this.setConnectionState(p, "connecting");
                break;
            case "audio:radio-prio":
                this.radioPrio = !!p;
                break;
            case "audio:implicit-radio-prio":
                this.implicitRadioPrio = !!p;
                break;
            case "radio:state":
                this.radioState = normalizeRadioState(p);
                break;
            case "store:sync":
                this.applyStoreSync(p);
                break;
        }
    }

    applyStationChanges(changes) {
        const ownPosition = this.client?.positionId;
        for (const c of changes) {
            if (c.online) this.stations.set(c.online.stationId, c.online.positionId === ownPosition);
            else if (c.handoff)
                this.stations.set(c.handoff.stationId, c.handoff.toPositionId === ownPosition);
            else if (c.offline) this.stations.delete(c.offline.stationId);
        }
        this.checkSourcesAreOwn();
    }

    checkSourcesAreOwn() {
        if (this.defaultSource !== undefined && !this.stations.get(this.defaultSource)) {
            this.defaultSource = this.positionDefaultSources.find(s => this.stations.get(s));
        }
        if (this.temporarySource !== undefined && !this.stations.get(this.temporarySource)) {
            this.temporarySource = undefined;
        }
    }

    applyStoreSync(p) {
        if (!p || p.sourceId === this.instanceId) return;
        const s = p.state ?? {};
        switch (p.store) {
            case "stations":
                this.defaultSource = s.defaultSource ?? undefined;
                this.temporarySource = s.temporarySource ?? undefined;
                break;
            case "call":
                this.prio = !!s.prio;
                if (s.callDisplay !== null) {
                    this.callDisplay = s.callDisplay ?? undefined;
                    this.trackCallStart();
                }
                if (s.incomingCalls !== null && s.incomingCalls !== undefined)
                    this.incomingCalls = s.incomingCalls;
                if (s.conferenceState) this.conferenceState = s.conferenceState;
                break;
            case "settings":
                if (s.callConfig) this.callConfig = { ...this.callConfig, ...s.callConfig };
                if (s.transmitConfig !== undefined) this.transmitConfig = s.transmitConfig;
                break;
            case "playback":
                if (s.playbackDevice) this.playbackDevice = s.playbackDevice;
                break;
        }
    }

    // --- call reducers (ported from vacs frontend call-store.ts)

    applyOutgoingCall(ev) {
        if (!ev?.targets?.length) return;
        const d = this.callDisplay;
        if (d?.call.callId === ev.callId) {
            if (!isTerminal(d)) {
                for (const t of ev.targets) {
                    if (!hasTarget(d.call.invitedTargets, t)) d.call.invitedTargets.push(t);
                    if (!hasTarget(d.call.ownInvitedTargets, t)) d.call.ownInvitedTargets.push(t);
                    if (ev.prio && !hasTarget(d.prioTargets, t)) d.prioTargets.push(t);
                }
            }
            return;
        }
        this.callDisplay = {
            type: "outgoing",
            call: {
                callId: ev.callId,
                source: ev.source,
                target: ev.targets[0],
                invitedTargets: [...ev.targets],
                ownInvitedTargets: [...ev.targets],
                joinedParticipants: {},
                isConferenceLeader: ev.targets.length > 1 ? true : undefined,
                prio: ev.prio,
            },
            prioTargets: ev.prio ? [...ev.targets] : [],
            rejectedTargets: [],
            erroredTargets: [],
        };
    }

    acceptIncomingCall(callId) {
        const incoming = this.incomingCalls.find(c => c.callId === callId);
        if (!incoming) return;
        this.incomingCalls = this.incomingCalls.filter(c => c.callId !== callId);
        const joined = {};
        for (const [cid, target] of Object.entries(incoming.joinedParticipants ?? {}))
            joined[cid] = { target, state: "connecting" };
        if (this.clientId) joined[this.clientId] = { target: incoming.target, state: "connected" };
        this.callDisplay = {
            type: "accepted",
            call: {
                ...incoming,
                joinedParticipants: joined,
                isConferenceLeader: deriveIsConferenceLeader(incoming.conferenceLeader, this.clientId),
                ownInvitedTargets: [],
            },
            prioTargets: incoming.prio ? [callSourceToTarget(incoming.source)] : [],
            rejectedTargets: [],
            erroredTargets: [],
        };
        this.callStartedAt.set(callId, Date.now());
    }

    updateCall(update) {
        const incoming = this.incomingCalls.find(c => c.callId === update.callId);
        const d = this.callDisplay;
        if (incoming) {
            this.incomingCalls = this.incomingCalls.map(c =>
                c.callId === update.callId
                    ? { ...c, ...update, conferenceLeader: update.conferenceLeader ?? null }
                    : c,
            );
            return;
        }
        if (d?.call.callId !== update.callId || isTerminal(d)) return;

        const isAccepted = d.type === "outgoing" && Object.keys(update.joinedParticipants ?? {}).length > 0;
        const old = d.call.joinedParticipants ?? {};
        const joined = {};
        for (const [cid, target] of Object.entries(update.joinedParticipants ?? {})) {
            joined[cid] = {
                target,
                state: old[cid]?.state ?? (cid !== this.clientId ? "connecting" : "connected"),
            };
        }
        if (otherPartyCount(update) < 2) this.conferenceState = "inactive";

        const others = Object.entries(update.joinedParticipants ?? {})
            .filter(([cid]) => cid !== this.clientId)
            .map(([, t]) => t);
        const targetStillPresent =
            hasTarget(update.invitedTargets, d.call.target) || hasTarget(update.joinedParticipants, d.call.target);
        const target = targetStillPresent ? d.call.target : (update.invitedTargets?.[0] ?? others[0] ?? d.call.target);

        this.callDisplay = {
            ...d,
            type: isAccepted ? "accepted" : d.type,
            call: {
                ...d.call,
                target,
                invitedTargets: update.invitedTargets ?? [],
                joinedParticipants: joined,
                isConferenceLeader: deriveIsConferenceLeader(update.conferenceLeader, this.clientId),
            },
            prioTargets: d.prioTargets.filter(
                t => hasTarget(update.invitedTargets, t) || hasTarget(update.joinedParticipants, t),
            ),
            rejectedTargets: d.rejectedTargets.filter(
                t => !hasTarget(update.invitedTargets, t) && !hasTarget(update.joinedParticipants, t),
            ),
            erroredTargets: d.erroredTargets.filter(
                e => !hasTarget(update.invitedTargets, e.target) && !hasTarget(update.joinedParticipants, e.target),
            ),
        };
        if (isAccepted) this.callStartedAt.set(update.callId, Date.now());
    }

    removeCall(callId, callEnd) {
        this.incomingCalls = this.incomingCalls.filter(c => c.callId !== callId);
        const d = this.callDisplay;
        if (d?.call.callId === callId && !isTerminal(d) && (!callEnd || d.type !== "outgoing")) {
            this.callDisplay = undefined;
            this.conferenceState = "inactive";
        }
        this.callStartedAt.delete(callId);
    }

    rejectTargets(callId, targets) {
        const d = this.callDisplay;
        if (d === undefined || d.call.callId !== callId) {
            this.removeCall(callId, false);
            return;
        }
        if (isTerminal(d)) return;
        targets = targets.filter(t => !hasTarget(d.call.joinedParticipants, t));
        if (!targets.length) return;
        const next = structuredClone(d);
        next.call.invitedTargets = next.call.invitedTargets.filter(t => !hasTarget(targets, t));
        next.prioTargets = next.prioTargets.filter(
            t => hasTarget(next.call.invitedTargets, t) || hasTarget(next.call.joinedParticipants, t),
        );
        const others = otherPartyCount(next.call);
        if (others < 2) this.conferenceState = "inactive";
        if (others === 0) next.type = "rejected";
        next.rejectedTargets.push(...targets);
        this.callDisplay = next;
    }

    setConnectionState(p, state) {
        const d = this.callDisplay;
        if (!d || d.call.callId !== p?.callId) return;
        const jp = d.call.joinedParticipants[p.peerId];
        if (jp) jp.state = state;
    }

    trackCallStart() {
        const d = this.callDisplay;
        if (d?.type === "accepted" && !this.callStartedAt.has(d.call.callId))
            this.callStartedAt.set(d.call.callId, Date.now());
    }

    // ------------------------------------------------------------ outbound
    // Store syncs keep the vacs desktop UI (and any browser remote) in step
    // with state that only lives in the frontend (sources, prio, dismissals).

    broadcast(store, state) {
        return this.invoke("remote_broadcast_store_sync", {
            store,
            state,
            sourceId: this.instanceId,
        }).catch(() => {});
    }

    broadcastStations() {
        return this.broadcast("stations", {
            defaultSource: this.defaultSource ?? null,
            temporarySource: this.temporarySource ?? null,
        });
    }

    // callDisplay: null = leave untouched on the other instances; undefined = clear it
    broadcastCall({ clearDisplay = false } = {}) {
        const state = {
            prio: this.prio,
            incomingCalls: null,
            conferenceState: this.conferenceState,
        };
        if (!clearDisplay) state.callDisplay = null; // omitted key => undefined => cleared
        return this.broadcast("call", state);
    }

    setPrio(prio) {
        this.prio = !!prio;
        this.changed();
        return this.broadcastCall();
    }

    async setRadioPrio(prio) {
        await this.invoke("audio_set_radio_prio", { prio: !!prio });
        this.radioPrio = !!prio;
        this.changed();
    }

    dismissCallDisplay() {
        this.callDisplay = undefined;
        this.conferenceState = "inactive";
        this.changed();
        return this.broadcastCall({ clearDisplay: true });
    }

    async endCall() {
        const d = this.callDisplay;
        if (!d) return;
        if (isTerminal(d)) return this.dismissCallDisplay();
        await this.invoke("signaling_end_call", { callId: d.call.callId });
        this.callStartedAt.delete(d.call.callId);
        await this.dismissCallDisplay();
    }

    canAcceptIncoming() {
        const d = this.callDisplay;
        return d === undefined || (this.callConfig.endActiveCallOnAccept && d.type === "accepted");
    }

    async acceptCall(callId) {
        if (!this.canAcceptIncoming()) throw new Error("End the active call first");
        await this.invoke("signaling_accept_call", { callId });
    }

    async connectNetwork() {
        this.signaling = "connecting";
        this.changed();
        try {
            await this.invoke("signaling_connect", { positionId: null });
        } catch (err) {
            this.refreshSession().catch(() => {});
            throw err;
        }
    }

    async disconnectNetwork() {
        await this.invoke("signaling_disconnect");
    }

    // Port of startCall(): returns a string reason when the call cannot start.
    async startCall(target) {
        const d = this.callDisplay;
        if (this.signaling !== "connected") throw new Error("vacs is not connected to the network");
        if (d !== undefined && this.conferenceState !== "modify")
            throw new Error("Already in a call (use CONF in vacs to add parties)");
        if (d?.call.isConferenceLeader === false) throw new Error("Not the conference leader");
        if (d && (hasTarget(d.call.joinedParticipants, target) || hasTarget(d.call.invitedTargets, target))) return;
        if (!this.clientId) throw new Error("Not authenticated in vacs");
        if (target.client === this.clientId) throw new Error("You cannot call yourself");

        let stationId;
        let sourcesChanged = false;
        if (this.temporarySource !== undefined) {
            stationId = this.temporarySource;
            this.temporarySource = undefined;
            sourcesChanged = true;
        } else if (this.defaultSource !== undefined) {
            stationId = this.defaultSource;
        }
        const source = { clientId: this.clientId };
        if (this.client?.positionId) source.positionId = this.client.positionId;
        if (stationId) source.stationId = stationId;

        if (sourcesChanged) this.broadcastStations();
        await this.invoke("signaling_invite_to_call", { source, targets: [target], prio: this.prio });
        if (this.prio) this.setPrio(false);
    }

    // Own-station key press: cycles temporary -> default -> off, like vacs.
    toggleSource(stationId) {
        if (this.defaultSource !== stationId && this.temporarySource !== stationId) {
            this.temporarySource = stationId;
        } else if (
            this.temporarySource === stationId &&
            this.defaultSource !== stationId &&
            this.defaultSource === undefined
        ) {
            this.defaultSource = stationId;
            this.temporarySource = undefined;
        } else if (this.defaultSource === stationId) {
            this.defaultSource = undefined;
        } else {
            this.temporarySource = undefined;
        }
        this.changed();
        return this.broadcastStations();
    }

    // Port of useStationKeyInteraction(): the full state of a station key.
    stationState(stationId) {
        const has = !!stationId;
        const online = has && this.stations.has(stationId);
        const own = online && this.stations.get(stationId) === true;
        const d = this.callDisplay;
        const t = { station: stationId };

        const incomingCall = has
            ? this.incomingCalls.find(
                  c => c.source?.stationId === stationId || hasTarget(c.joinedParticipants, t),
              )
            : undefined;
        const isCalling = incomingCall !== undefined && !own;
        const beingCalled = has && !own && d !== undefined && d.call.invitedTargets.some(x => x.station === stationId);
        const inCall = has && !own && d?.type === "accepted" && hasTarget(d.call.joinedParticipants, t);
        const isRejected = has && !own && d !== undefined && hasTarget(d.rejectedTargets, t);
        const isError = has && !own && d !== undefined && d.erroredTargets.some(e => sameTarget(e.target, t));
        const isTarget =
            this.callConfig.highlightIncomingCallTarget &&
            has &&
            (this.incomingCalls.some(c => c.target?.station === stationId) ||
                (own && d?.type === "accepted" && d.call.target?.station === stationId));
        const prio =
            this.callConfig.enablePriorityCalls &&
            (hasTarget(d?.prioTargets ?? [], t) || (incomingCall?.prio ?? false));

        return {
            stationId,
            online,
            own,
            incomingCall,
            isCalling,
            beingCalled,
            inCall,
            isRejected,
            isError,
            isTarget,
            prio,
            temporarySource: has && this.temporarySource === stationId,
            defaultSource: has && this.defaultSource === stationId,
        };
    }

    // Port of the station key click handler.
    async pressStation(stationId) {
        const s = this.stationState(stationId);
        const d = this.callDisplay;
        const t = { station: stationId };
        if (!stationId) return;

        if (s.own) return this.toggleSource(stationId);
        if (s.isCalling) return this.acceptCall(s.incomingCall.callId);
        if (s.beingCalled || s.inCall) {
            const callSize = d.call.invitedTargets.length + participantCount(d.call.joinedParticipants);
            const ownInvited = s.beingCalled && hasTarget(d.call.ownInvitedTargets, t);
            if (ownInvited && callSize > 1) {
                await this.invoke("signaling_drop_target", { callId: d.call.callId, target: t });
                d.call.invitedTargets = d.call.invitedTargets.filter(x => !sameTarget(x, t));
                d.call.ownInvitedTargets = d.call.ownInvitedTargets.filter(x => !sameTarget(x, t));
                this.changed();
                return;
            }
            if (s.inCall && d.call.isConferenceLeader && participantCount(d.call.joinedParticipants) > 2) {
                await this.invoke("signaling_drop_target", { callId: d.call.callId, target: t });
                return;
            }
            if (s.beingCalled && !s.inCall && !ownInvited) return; // someone else's invite
            return this.endCall();
        }
        if (s.isRejected || s.isError) {
            const next = structuredClone(d);
            next.rejectedTargets = next.rejectedTargets.filter(x => !sameTarget(x, t));
            next.erroredTargets = next.erroredTargets.filter(e => !sameTarget(e.target, t));
            if (isTerminal(next) && next.rejectedTargets.length === 0 && next.erroredTargets.length === 0)
                return this.dismissCallDisplay();
            this.callDisplay = next;
            this.changed();
            return;
        }
        if (!s.online) throw new Error(`${stationId} is offline`);
        return this.startCall(t);
    }

    // ------------------------------------------------------------ display helpers

    labelFor(stationId) {
        const key = this.profileKeys.get(stationId);
        if (key?.label?.length) return key.label;
        return (stationId ?? "").split("_");
    }

    nameForTarget(target) {
        if (!target) return "";
        if (target.station) return this.labelFor(target.station).slice(0, 2).join(" ");
        if (target.position) return target.position.replaceAll("_", " ");
        if (target.client) return this.clients.get(target.client)?.displayName?.replaceAll("_", " ") ?? target.client;
        return "";
    }

    nameForSource(source) {
        if (!source) return "";
        if (source.stationId) return this.labelFor(source.stationId).slice(0, 2).join(" ");
        if (source.positionId) return source.positionId.replaceAll("_", " ");
        return this.clients.get(source.clientId)?.displayName?.replaceAll("_", " ") ?? source.clientId ?? "";
    }

    // Station list for the property inspector and the station browser dial.
    stationCatalog() {
        const ids = new Set([...this.profileOrder, ...this.stations.keys()]);
        const order = new Map(this.profileOrder.map((id, i) => [id, i]));
        return [...ids]
            .sort((a, b) => (order.get(a) ?? 1e9) - (order.get(b) ?? 1e9) || a.localeCompare(b))
            .map(id => ({
                id,
                label: this.labelFor(id).join(" "),
                online: this.stations.has(id),
                own: this.stations.get(id) === true,
            }));
    }
}

export const vacs = new VacsClient();
