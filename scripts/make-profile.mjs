// Builds the Stream Deck + profile (format 3.0, as written by Stream Deck 7).
//   Row 1 (most used):  PTT (Left Ctrl = radio PTT via TrackAudio) | Answer/End | Say Again | Prio
//   Row 2 (less used):  Radio Prio | Call Source | Back (to normal profile) | vacs Connection
//   Dials:              Station wheel | Output volume | Mic volume | Ring/chime volume
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync, readFileSync, rmSync, copyFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";

const plugin = JSON.parse(readFileSync("com.ferrlab.vacs.sdPlugin/manifest.json", "utf8"));
const MODEL = "20GBD9901"; // Stream Deck +
const NAME = "vacs";

// Stream Deck installs a bundled profile once and never updates it: bump on layout changes.
const LAYOUT_REV = 2;

function stableUuid(seed) {
    const b = createHash("sha1").update(`com.ferrlab.vacs/profile/r${LAYOUT_REV}/${seed}`).digest().subarray(0, 16);
    b[6] = (b[6] & 0x0f) | 0x50;
    b[8] = (b[8] & 0x3f) | 0x80;
    const h = b.toString("hex");
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

const KEY_STATE = {
    FontFamily: "",
    FontSize: 12,
    FontStyle: "",
    FontUnderline: false,
    OutlineThickness: 2,
    ShowTitle: false,
    TitleAlignment: "bottom",
    TitleColor: "#ffffff",
};

function action(pos, suffix, settings, encoder = false) {
    const uuid = `com.ferrlab.vacs.${suffix}`;
    const def = plugin.Actions.find(a => a.UUID === uuid);
    if (!def) throw new Error(`no action ${uuid} in manifest`);
    return [
        pos,
        {
            ActionID: stableUuid(`${encoder ? "enc" : "key"}/${pos}`),
            LinkedTitle: true,
            Name: def.Name,
            Plugin: { Name: plugin.Name, UUID: plugin.UUID, Version: plugin.Version },
            Resources: null,
            Settings: settings,
            State: 0,
            States: encoder ? [{}] : [KEY_STATE],
            UUID: uuid,
        },
    ];
}

const keys = Object.fromEntries([
    // row 1: most used
    action("0,0", "ptt", { key: "ControlLeft", mode: "hold", label: "PTT" }),
    action("1,0", "callcontrol", {}),
    action("2,0", "sayagain", {}),
    action("3,0", "prio", { kind: "call" }),
    // row 2: less used
    action("0,1", "prio", { kind: "radio" }),
    action("1,1", "source", {}),
    action("2,1", "back", {}),
    action("3,1", "connection", {}),
]);

const dials = Object.fromEntries([
    action("0,0", "stationdial", { scope: "online", include: "", showOwn: false, follow: true }, true),
    action("1,0", "volumedial", { volumeType: "output", step: "2" }, true),
    action("2,0", "volumedial", { volumeType: "input", step: "2" }, true),
    action("3,0", "volumedial", { volumeType: "chime", step: "5" }, true),
]);

const profileId = stableUuid("profile");
const pageId = stableUuid("page-1");

const work = path.resolve("build/profile");
rmSync(work, { recursive: true, force: true });
const profDir = path.join(work, "Profiles", `${profileId.toUpperCase()}.sdProfile`);
const pageDir = path.join(profDir, "Profiles", pageId.toUpperCase());
mkdirSync(path.join(pageDir, "Images"), { recursive: true });

const json = (file, value) => writeFileSync(file, JSON.stringify(value));
json(path.join(work, "package.json"), {
    AppVersion: "7.1.0.0",
    FormatVersion: 1,
    OSType: "Windows",
    OSVersion: "10.0.19045",
    DeviceModel: MODEL,
    DeviceSettings: null,
    RequiredPlugins: [plugin.UUID],
});
json(path.join(profDir, "manifest.json"), {
    Device: { Model: MODEL, UUID: "" },
    Name: NAME,
    Pages: { Current: pageId, Default: pageId, Pages: [pageId] },
    Version: "3.0",
});
json(path.join(pageDir, "manifest.json"), {
    Controllers: [
        { Actions: keys, Type: "Keypad" },
        { Actions: dials, Type: "Encoder" },
    ],
    Icon: "",
    Name: "",
});

const bundled = path.resolve(`com.ferrlab.vacs.sdPlugin/profiles/vacs Plus ${LAYOUT_REV}.streamDeckProfile`);
mkdirSync(path.dirname(bundled), { recursive: true });
rmSync(bundled, { force: true });
execFileSync("zip", ["-q", "-r", "-X", bundled, "package.json", "Profiles"], { cwd: work });
mkdirSync("dist", { recursive: true });
copyFileSync(bundled, path.resolve("dist/vacs Stream Deck Plus.streamDeckProfile"));
console.log(`profile ok: ${profileId}`);
