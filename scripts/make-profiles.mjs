// Builds the bundled "vacs" profile for every Stream Deck model in src/profiles.js
// (profile format 3.0, as written by Stream Deck 7) and lists them in the plugin manifest.
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DEVICES, profilePath } from "../src/profiles.js";
import { zip } from "./lib/zip.mjs";

const PLUGIN_DIR = "com.ferrlab.vacs.sdPlugin";
const MANIFEST = path.join(PLUGIN_DIR, "manifest.json");
const PROFILE_NAME = "vacs"; // shown in the Stream Deck profile list

const plugin = JSON.parse(readFileSync(MANIFEST, "utf8"));

// Ids are derived from the layout, not random, so a rebuild produces the same files.
function stableUuid(device, seed) {
    // The Stream Deck + profile came first and keeps its original id namespace.
    const scope = device.id === "plus" ? `r${device.rev}` : `${device.id}/r${device.rev}`;
    const b = createHash("sha1").update(`${plugin.UUID}/profile/${scope}/${seed}`).digest().subarray(0, 16);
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

function action(device, pos, [suffix, settings], controller) {
    const uuid = `${plugin.UUID}.${suffix}`;
    const def = plugin.Actions.find(a => a.UUID === uuid);
    if (!def) throw new Error(`${device.id} ${pos}: no action ${uuid} in the manifest`);
    if (!def.Controllers.includes(controller)) throw new Error(`${device.id} ${pos}: ${uuid} is not a ${controller} action`);
    const encoder = controller === "Encoder";
    return {
        ActionID: stableUuid(device, `${encoder ? "enc" : "key"}/${pos}`),
        LinkedTitle: true,
        Name: def.Name,
        Plugin: { Name: plugin.Name, UUID: plugin.UUID, Version: plugin.Version },
        Resources: null,
        Settings: settings,
        State: 0,
        States: encoder ? [{}] : [KEY_STATE],
        UUID: uuid,
    };
}

/** The files of one .streamDeckProfile, as [path, content] pairs in archive order. */
function profileEntries(device) {
    if (device.keys.length > device.rows) throw new Error(`${device.id}: more than ${device.rows} key rows`);
    const keys = {};
    device.keys.forEach((row, r) => {
        if (row.length > device.columns) throw new Error(`${device.id}: row ${r + 1} has more than ${device.columns} keys`);
        row.forEach((slot, c) => {
            if (slot) keys[`${c},${r}`] = action(device, `${c},${r}`, slot, "Keypad");
        });
    });
    const controllers = [{ Actions: keys, Type: "Keypad" }];
    if (device.dials) {
        const dials = {};
        device.dials.forEach((slot, c) => {
            if (slot) dials[`${c},0`] = action(device, `${c},0`, slot, "Encoder");
        });
        controllers.push({ Actions: dials, Type: "Encoder" });
    }

    const profileId = stableUuid(device, "profile");
    const pageId = stableUuid(device, "page-1");
    const profileDir = `Profiles/${profileId.toUpperCase()}.sdProfile/`;
    const pageDir = `${profileDir}Profiles/${pageId.toUpperCase()}/`;
    const json = value => JSON.stringify(value);
    return [
        [
            "package.json",
            json({
                AppVersion: "7.1.0.0",
                FormatVersion: 1,
                OSType: "Windows",
                OSVersion: "10.0.19045",
                DeviceModel: device.model,
                DeviceSettings: null,
                RequiredPlugins: [plugin.UUID],
            }),
        ],
        ["Profiles/"],
        [profileDir],
        [
            `${profileDir}manifest.json`,
            json({
                Device: { Model: device.model, UUID: "" },
                Name: PROFILE_NAME,
                Pages: { Current: pageId, Default: pageId, Pages: [pageId] },
                Version: "3.0",
            }),
        ],
        [`${profileDir}Profiles/`],
        [pageDir],
        [`${pageDir}manifest.json`, json({ Controllers: controllers, Icon: "", Name: "" })],
        [`${pageDir}Images/`],
    ];
}

const outDir = path.join(PLUGIN_DIR, "profiles");
mkdirSync(outDir, { recursive: true });
const wanted = new Set();
for (const device of DEVICES) {
    const file = `${path.basename(profilePath(device))}.streamDeckProfile`;
    wanted.add(file);
    writeFileSync(path.join(outDir, file), zip(profileEntries(device)));
    console.log(`${device.name.padEnd(18)} ${file}`);
}
// Drop profiles of earlier revisions: the manifest no longer points at them.
for (const file of readdirSync(outDir)) {
    if (file.endsWith(".streamDeckProfile") && !wanted.has(file)) rmSync(path.join(outDir, file));
}

plugin.Profiles = DEVICES.map(device => ({
    Name: profilePath(device),
    DeviceType: device.deviceType,
    Readonly: false,
    DontAutoSwitchWhenInstalled: false,
    AutoInstall: true,
}));
writeFileSync(MANIFEST, JSON.stringify(plugin, null, "\t") + "\n");
console.log(`profiles ok: ${DEVICES.length} devices, manifest updated`);
