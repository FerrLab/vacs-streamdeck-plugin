// Generates the static images for the manifest (icons + default key faces).
import { writeFileSync, mkdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { keySvg, stripSvg } from "../src/render.js";

const root = path.resolve("com.ferrlab.vacs.sdPlugin/imgs");
const tmp = path.resolve("build/svg");
mkdirSync(tmp, { recursive: true });

function png(svg, out, size) {
    const src = path.join(tmp, path.basename(out) + ".svg");
    writeFileSync(src, svg);
    mkdirSync(path.dirname(out), { recursive: true });
    execFileSync("rsvg-convert", ["-w", String(size), "-h", String(size), "-o", out, src]);
}

function both(svg, base, size) {
    png(svg, `${base}.png`, size);
    png(svg, `${base}@2x.png`, size * 2);
}

const W = "#ffffff";
const glyph = inner =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 40 40" fill="none" stroke="${W}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">${inner}</svg>`;

// Monochrome action list icons (white on transparent)
const icons = {
    station: glyph(`<rect x="4" y="6" width="14" height="12" rx="2"/><rect x="22" y="6" width="14" height="12" rx="2"/><rect x="4" y="22" width="14" height="12" rx="2"/><rect x="22" y="22" width="14" height="12" rx="2" fill="${W}"/>`),
    ptt: glyph(`<rect x="14" y="4" width="12" height="20" rx="6"/><path d="M8 19a12 12 0 0 0 24 0"/><path d="M20 31v5"/><path d="M14 36h12"/>`),
    callcontrol: glyph(`<path d="M9 5h7l3 8-4.5 3a20 20 0 0 0 9.5 9.5L27 21l8 3v7a3 3 0 0 1-3 3C17 34 6 23 6 8a3 3 0 0 1 3-3z"/>`),
    prio: glyph(`<path d="M20 4 37 34H3z"/><path d="M20 15v9"/><circle cx="20" cy="29" r="0.6" fill="${W}"/>`),
    sayagain: glyph(`<path d="M8 20a12 12 0 1 0 4-9"/><path d="M8 5v7h7"/><path d="M17 15v10l8-5z" fill="${W}"/>`),
    stationdial: glyph(`<circle cx="20" cy="20" r="15"/><path d="M20 20 29 11"/><circle cx="20" cy="20" r="3" fill="${W}"/>`),
    calldial: glyph(`<circle cx="20" cy="20" r="15"/><path d="M14 12h4l2 4-2.5 1.5a10 10 0 0 0 5 5L24 20l4 2v4a2 2 0 0 1-2 2c-8 0-14-6-14-14a2 2 0 0 1 2-2z"/>`),
    source: glyph(`<circle cx="12" cy="20" r="6"/><path d="M18 20h16"/><path d="M28 14l6 6-6 6"/>`),
    radio: glyph(`<rect x="5" y="15" width="30" height="20" rx="3"/><path d="M11 15 29 5"/><circle cx="14" cy="25" r="4"/><path d="M24 22h6M24 28h6"/>`),
    connection: glyph(`<path d="M5 15a21 21 0 0 1 30 0"/><path d="M10 21a14 14 0 0 1 20 0"/><path d="M15 27a7 7 0 0 1 10 0"/><circle cx="20" cy="32" r="1.5" fill="${W}"/>`),
    back: glyph(`<path d="M17 9 6 20l11 11"/><path d="M6 20h28"/>`),
    openprofile: glyph(`<rect x="4" y="8" width="24" height="24" rx="3"/><path d="M22 20h14"/><path d="M30 14l6 6-6 6"/>`),
    volumedial: glyph(`<path d="M6 15h6l8-7v24l-8-7H6z"/><path d="M26 14a8 8 0 0 1 0 12"/><path d="M30 9a14 14 0 0 1 0 22"/>`),
};
for (const [name, svg] of Object.entries(icons)) both(svg.replace('width="40" height="40"', 'width="20" height="20"'), `${root}/actions/${name}`, 20);

// Category icon (28px)
both(glyph(`<path d="M9 5h7l3 8-4.5 3a20 20 0 0 0 9.5 9.5L27 21l8 3v7a3 3 0 0 1-3 3C17 34 6 23 6 8a3 3 0 0 1 3-3z"/>`).replace('width="40" height="40"', 'width="28" height="28"'), `${root}/plugin/category`, 28);

// Plugin icon (256px)
const pluginIcon = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">
<rect width="256" height="256" rx="48" fill="#1f2430"/>
<rect x="28" y="28" width="92" height="74" rx="12" fill="#d1d5db"/>
<rect x="136" y="28" width="92" height="74" rx="12" fill="#4b8747"/>
<rect x="28" y="114" width="92" height="74" rx="12" fill="#ffc246"/>
<rect x="136" y="114" width="92" height="74" rx="12" fill="#d1d5db"/>
<text x="128" y="230" font-family="Arial, Helvetica, sans-serif" font-weight="bold" font-size="44" fill="#ffffff" text-anchor="middle">vacs</text>
</svg>`;
png(pluginIcon, `${root}/plugin/icon.png`, 256);
png(pluginIcon, `${root}/plugin/icon@2x.png`, 512);
png(pluginIcon, `${root}/plugin/marketplace.png`, 288);

// Default key faces (72px, @2x 144px)
const keys = {
    "station-key": keySvg({ lines: ["STATION"], color: "gray" }),
    "ptt-key": keySvg({ lines: ["PTT"], color: "dark", fg: "#f3f4f6", footer: "F13" }),
    "callcontrol-key": keySvg({ lines: ["END"], color: "gray", dim: true }),
    "prio-key": keySvg({ lines: ["PRIO"], color: "gray" }),
    "sayagain-key": keySvg({ lines: ["SAY", "AGAIN"], color: "gray" }),
    "source-key": keySvg({ lines: ["SOURCE", "SBXP", "APP"], color: "honey" }),
    "radio-key": keySvg({ lines: ["RADIO", "RX"], color: "green" }),
    "connection-key": keySvg({ lines: ["ONLINE"], color: "green", footer: "hold = off" }),
    "back-key": keySvg({ lines: ["◀", "BACK"], color: "dark", fg: "#f3f4f6" }),
    "openprofile-key": keySvg({ lines: ["vacs", "▶"], color: "dark", fg: "#f3f4f6" }),
    "volume-key": keySvg({ lines: ["VOL"], color: "dark", fg: "#f3f4f6" }),
};
for (const [name, svg] of Object.entries(keys)) both(svg, `${root}/actions/${name}`, 72);

// Previews for checking the look (not shipped)
const previews = path.resolve("build/preview");
mkdirSync(previews, { recursive: true });
const samples = [
    ["k1", keySvg({ lines: ["SBGR", "TWR", "132.750"], color: "gray" })],
    ["k2", keySvg({ lines: ["SBGR", "TWR", "132.750"], color: "green", badge: "CALL" })],
    ["k3", keySvg({ lines: ["SBSP", "APP", "119.800"], color: "gray", highlight: "green" })],
    ["k4", keySvg({ lines: ["SBXP", "APP", "119.600"], color: "honey", badge: "SRC" })],
    ["k5", keySvg({ lines: ["TX"], color: "red", fg: "#fff", highlight: "yellow", footer: "F13" })],
    ["k6", keySvg({ lines: ["END", "SBGR TWR"], color: "green", footer: "01:23" })],
    ["k7", keySvg({ lines: ["SBKP", "DEL"], color: "offline" })],
    ["k8", keySvg({ lines: ["RADIO", "PRIO"], color: "yellow" })],
];
for (const [n, s] of samples) png(s, `${previews}/${n}.png`, 144);
const strips = [
    ["s1", stripSvg({ title: "STATIONS", corner: "3/27", main: "SBGR TWR", sub: "132.750", color: "gray", left: "a", right: "b" })],
    ["s2", stripSvg({ title: "INCOMING", main: "SBSP APP", sub: "to SBXP APP", color: "green" })],
    ["s3", stripSvg({ title: "IDLE · SOURCE", corner: "119.600", main: "SBXP APP", sub: "default source", color: "honey" })],
    ["s4", stripSvg({ title: "VOLUME · OUTPUT", main: "64%", color: "dark", bar: 0.64 })],
];
for (const [n, s] of strips) {
    const src = path.join(tmp, n + ".svg");
    writeFileSync(src, s);
    execFileSync("rsvg-convert", ["-w", "200", "-h", "100", "-o", `${previews}/${n}.png`, src]);
}
console.log("images ok");
