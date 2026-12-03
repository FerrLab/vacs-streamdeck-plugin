// Draws docs/profiles.md and docs/layouts/*.svg from the layout table in src/profiles.js,
// using the plugin's own key renderer so the pictures match what the deck shows.
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DEVICES, profilePath } from "../src/profiles.js";
import { keySvg, stripSvg } from "../src/render.js";

const KEY_NAMES = { ControlLeft: "L CTRL", ControlRight: "R CTRL" };
const VOLUMES = { output: "Output", input: "Mic", chime: "Chime", click: "Click" };

/** Table label and a typical idle face for one slot of the layout table. */
function describe([action, settings]) {
    switch (action) {
        case "ptt":
            return { label: "PTT", face: keySvg({ lines: ["PTT"], color: "dark", fg: "#f3f4f6", footer: KEY_NAMES[settings.key] ?? settings.key }) };
        case "callcontrol":
            return { label: "Answer / End", face: keySvg({ lines: ["END"], color: "gray", dim: true }) };
        case "sayagain":
            return { label: "Say Again", face: keySvg({ lines: ["SAY", "AGAIN"], color: "gray" }) };
        case "prio":
            return settings.kind === "radio"
                ? { label: "Radio Prio", face: keySvg({ lines: ["RADIO", "PRIO"], color: "gray" }) }
                : { label: "Prio", face: keySvg({ lines: ["PRIO"], color: "gray" }) };
        case "source":
            return { label: "Call Source", face: keySvg({ lines: ["SOURCE", "SBXP", "APP"], color: "honey" }) };
        case "radio":
            return { label: "Radio Link", face: keySvg({ lines: ["RADIO", "RX"], color: "green" }) };
        case "connection":
            return { label: "vacs Connection", face: keySvg({ lines: ["ONLINE", "SBXP APP"], color: "green", footer: "hold = off" }) };
        case "back":
            return { label: "Back", face: keySvg({ lines: ["◀", "BACK"], color: "dark", fg: "#f3f4f6" }) };
        case "station":
            return { label: "Station", face: keySvg({ lines: ["SET", "STATION"], color: "offline" }) };
        case "stationdial":
            return { label: "Station wheel", face: stripSvg({ title: "STATIONS", corner: "3/27", main: "SBGR TWR", sub: "132.750", color: "gray", left: "", right: "" }) };
        case "calldial":
            return { label: "Call status", face: stripSvg({ title: "IDLE · SOURCE", corner: "119.600", main: "SBXP APP", sub: "default source", color: "honey" }) };
        case "volumedial":
            return {
                label: `${VOLUMES[settings.volumeType]} volume`,
                face: stripSvg({ title: `VOLUME · ${settings.volumeType === "input" ? "MIC" : settings.volumeType.toUpperCase()}`, main: "50%", color: "dark", bar: 0.5 }),
            };
        default:
            throw new Error(`no description for action ${action}`);
    }
}

// ---------------------------------------------------------------- picture

const KEY = 96;
const GAP = 12;
const PAD = 18;
const num = n => Math.round(n * 100) / 100;

/** Places a rendered face (a complete <svg>) inside the device picture. */
const place = (svg, x, y, width, height) =>
    svg.replace(/^<svg[^>]*>/, m => `<svg x="${num(x)}" y="${num(y)}" width="${num(width)}" height="${num(height)}" viewBox="${/viewBox="([^"]*)"/.exec(m)[1]}">`);

function deviceSvg(device) {
    const inner = device.columns * KEY + (device.columns - 1) * GAP;
    const parts = [];
    let y = PAD;
    for (const row of device.keys) {
        for (let c = 0; c < device.columns; c++) {
            const x = PAD + c * (KEY + GAP);
            parts.push(row[c] ? place(describe(row[c]).face, x, y, KEY, KEY) : `<rect x="${x}" y="${y}" width="${KEY}" height="${KEY}" rx="10" fill="#161a22"/>`);
        }
        y += KEY + GAP;
    }
    if (device.dials) {
        // touch strip: one 2:1 panel per dial, then the dials themselves
        const panel = inner / device.dials.length;
        device.dials.forEach((slot, i) => slot && parts.push(place(describe(slot).face, PAD + i * panel, y, panel, panel / 2)));
        y += panel / 2 + GAP + 22;
        device.dials.forEach((_, i) => parts.push(`<circle cx="${num(PAD + (i + 0.5) * panel)}" cy="${num(y)}" r="22" fill="#2a303c" stroke="#4b5563" stroke-width="3"/>`));
        y += 22 + GAP;
    }
    const width = inner + 2 * PAD;
    const height = num(y - GAP + PAD);
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
<rect width="${width}" height="${height}" rx="18" fill="#0b0d12"/>
${parts.join("\n")}
</svg>
`;
}

// ---------------------------------------------------------------- table

function deviceTable(device) {
    const cells = slots => Array.from({ length: device.columns }, (_, c) => (slots[c] ? describe(slots[c]).label : ""));
    const line = (head, values) => `| ${[head, ...values].join(" | ")} |`;
    const rows = [
        line("", Array.from({ length: device.columns }, (_, c) => c + 1)),
        line("---", Array(device.columns).fill("---")),
        ...device.keys.map((row, r) => line(device.id === "pedal" ? "Pedals" : `Row ${r + 1}`, cells(row))),
    ];
    if (device.dials) rows.push(line("Dials", cells(device.dials)));
    return rows.join("\n");
}

function deviceSection(device) {
    const keys = device.keys.flat().filter(Boolean);
    const stations = keys.filter(([action]) => action === "station").length;
    const facts = [
        `${device.columns} × ${device.rows} ${device.id === "pedal" ? "pedals" : "keys"}`,
        device.dials && `${device.dials.length} dials with touch strip`,
        stations && `${stations} Station keys to fill`,
    ].filter(Boolean);
    return `## ${device.name}

${facts.join(" · ")}

<img src="layouts/${device.id}.svg" alt="vacs profile on the ${device.name}" width="${Math.min(device.columns * 100 + 40, 860)}">

${deviceTable(device)}

File \`${profilePath(device)}.streamDeckProfile\` · device type ${device.deviceType} · model \`${device.model}\` · layout revision ${device.rev}
`;
}

const out = path.resolve("docs");
mkdirSync(path.join(out, "layouts"), { recursive: true });
for (const device of DEVICES) writeFileSync(path.join(out, "layouts", `${device.id}.svg`), deviceSvg(device));

writeFileSync(
    path.join(out, "profiles.md"),
    `<!-- Generated by scripts/make-docs.mjs from src/profiles.js. Edit the layout table there, then run \`npm run docs\`. -->

# Bundled profiles

The plugin ships a profile named **vacs** for each Stream Deck model below and installs the one
that fits your device. The idea is the same everywhere: the tools you use most sit in the top row,
the less used ones below, and the remaining keys are **Station** keys. Models with dials get the
station wheel and the volumes on them.

A Station key shows **SET STATION** until you pick a station for it: select the key in the Stream
Deck app and choose the station from the list, which is filled from your vacs profile.

The **PTT** key holds Left Ctrl, the usual radio push-to-talk. Pick another key in its settings if
you transmit with something else. **Back** returns to the profile you were on before.

${DEVICES.map(deviceSection).join("\n")}
## Other devices

- **Stream Deck Studio** does not take Stream Deck app profiles (it runs on Companion).
- **Stream Deck Mobile**, **Virtual Stream Deck** and the Corsair / SCUF devices get no bundled
  profile. The actions work there all the same: drag them from the **vacs** category.
- Stream Deck picks a bundled profile by device type, so models that share one (the original
  Stream Deck and the MK.2, for example) share a profile.
`,
);
console.log(`docs ok: ${DEVICES.length} layouts`);
