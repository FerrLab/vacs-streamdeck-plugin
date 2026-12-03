// Checks the shipped .streamDeckProfile files against the manifest and the layout table.
// Run `npm run profiles` first if this fails after editing src/profiles.js.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { unzip } from "../scripts/lib/zip.mjs";
import { DEVICES, profileForDeviceType, profilePath } from "../src/profiles.js";

const PLUGIN_DIR = path.resolve("com.ferrlab.vacs.sdPlugin");
const manifest = JSON.parse(readFileSync(path.join(PLUGIN_DIR, "manifest.json"), "utf8"));
const actionDefs = new Map(manifest.Actions.map(a => [a.UUID, a]));

const results = [];
const check = (name, ok, detail = "") => {
    results.push(ok);
    console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && detail ? "  -- " + detail : ""}`);
};
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

check("one profile per device type", new Set(DEVICES.map(d => d.deviceType)).size === DEVICES.length);
check(
    "manifest lists exactly the profiles of the layout table",
    same(manifest.Profiles.map(p => [p.Name, p.DeviceType]), DEVICES.map(d => [profilePath(d), d.deviceType])),
    JSON.stringify(manifest.Profiles.map(p => p.Name)),
);
check(
    "profiles folder holds exactly the listed files",
    same(readdirSync(path.join(PLUGIN_DIR, "profiles")).sort(), DEVICES.map(d => `${path.basename(profilePath(d))}.streamDeckProfile`).sort()),
);
check("a device type without a profile resolves to nothing", profileForDeviceType(10) === undefined && profileForDeviceType(7) === "profiles/vacs Plus 2");

const seenIds = new Set();
for (const device of DEVICES) {
    const problems = [];
    const expect = (ok, what) => ok || problems.push(what);

    const files = unzip(readFileSync(path.join(PLUGIN_DIR, `${profilePath(device)}.streamDeckProfile`)));
    const read = name => JSON.parse(files.get(name).toString("utf8"));
    const pkg = read("package.json");
    expect(pkg.DeviceModel === device.model && same(pkg.RequiredPlugins, [manifest.UUID]), "package.json device model / required plugin");

    const profileFile = [...files.keys()].find(n => /^Profiles\/[^/]+\.sdProfile\/manifest\.json$/.test(n));
    const profile = read(profileFile);
    expect(profile.Version === "3.0" && profile.Device.Model === device.model, "profile version / device model");
    expect(same(profile.Pages.Pages, [profile.Pages.Default]) && profile.Pages.Current === profile.Pages.Default, "single page that is also the default");
    const page = read(profileFile.replace("manifest.json", `Profiles/${profile.Pages.Default.toUpperCase()}/manifest.json`));

    const placed = type => page.Controllers.find(c => c.Type === type)?.Actions ?? {};
    const wanted = { Keypad: {}, Encoder: {} };
    device.keys.forEach((row, r) => row.forEach((slot, c) => slot && (wanted.Keypad[`${c},${r}`] = slot)));
    (device.dials ?? []).forEach((slot, c) => slot && (wanted.Encoder[`${c},0`] = slot));
    expect(same(page.Controllers.map(c => c.Type), device.dials ? ["Keypad", "Encoder"] : ["Keypad"]), "controller types");

    for (const type of ["Keypad", "Encoder"]) {
        const limit = type === "Keypad" ? [device.columns, device.rows] : [device.dials?.length ?? 0, 1];
        expect(same(Object.keys(placed(type)).sort(), Object.keys(wanted[type]).sort()), `${type} positions match the layout table`);
        for (const [pos, a] of Object.entries(placed(type))) {
            const [col, row] = pos.split(",").map(Number);
            const [suffix, settings] = wanted[type][pos] ?? [];
            expect(col < limit[0] && row < limit[1], `${type} ${pos} is outside the device`);
            expect(a.UUID === `${manifest.UUID}.${suffix}` && same(a.Settings, settings), `${type} ${pos} action / settings`);
            expect(actionDefs.get(a.UUID)?.Controllers.includes(type), `${type} ${pos}: ${a.UUID} cannot go on a ${type}`);
            expect(a.Plugin.Version === manifest.Version, `${type} ${pos} was built for plugin ${a.Plugin.Version}`);
            expect(!seenIds.has(a.ActionID), `${type} ${pos} reuses an action id`);
            seenIds.add(a.ActionID);
        }
    }

    const backKeys = Object.values(placed("Keypad")).filter(a => a.UUID === `${manifest.UUID}.back`).length;
    // The pedal has no screen and nowhere to come back from; every other model needs a way out.
    expect(backKeys === (device.id === "pedal" ? 0 : 1), `${backKeys} Back keys`);

    const count = `${Object.keys(placed("Keypad")).length} keys${device.dials ? `, ${Object.keys(placed("Encoder")).length} dials` : ""}`;
    check(`${device.name}: ${path.basename(profilePath(device))} (${count})`, problems.length === 0, problems.join("; "));
}

const failed = results.filter(ok => !ok).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
