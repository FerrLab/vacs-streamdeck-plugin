// Holds a key down for push-to-talk by injecting real keyboard input.
//
// vacs listens for its PTT binding with Windows Raw Input, which also sees
// injected (SendInput) events, so a key held here works exactly like a
// physical key. The vk/scan pairs match vacs' own emitter table
// (vacs-client/src/keybinds/runtime/windows.rs). F13-F24 are recommended:
// no physical keyboard has them, so nothing else reacts to them.

import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const KEYS = {
    F13: { vk: 0x7c, scan: 0x64 },
    F14: { vk: 0x7d, scan: 0x65 },
    F15: { vk: 0x7e, scan: 0x66 },
    F16: { vk: 0x7f, scan: 0x67 },
    F17: { vk: 0x80, scan: 0x68 },
    F18: { vk: 0x81, scan: 0x69 },
    F19: { vk: 0x82, scan: 0x6a },
    F20: { vk: 0x83, scan: 0x6b },
    F21: { vk: 0x84, scan: 0x6c },
    F22: { vk: 0x85, scan: 0x6d },
    F23: { vk: 0x86, scan: 0x6e },
    F24: { vk: 0x87, scan: 0x76 },
    ScrollLock: { vk: 0x91, scan: 0x46 },
    Insert: { vk: 0x2d, scan: 0x52, ext: true },
    NumpadAdd: { vk: 0x6b, scan: 0x4e },
    NumpadSubtract: { vk: 0x6d, scan: 0x4a },
    NumpadMultiply: { vk: 0x6a, scan: 0x37 },
    NumpadDivide: { vk: 0x6f, scan: 0x35, ext: true },
    Numpad0: { vk: 0x60, scan: 0x52 },
    ControlLeft: { vk: 0xa2, scan: 0x1d },
    ControlRight: { vk: 0xa3, scan: 0x1d, ext: true },
    AltRight: { vk: 0xa5, scan: 0x38, ext: true },
};

const here = path.dirname(fileURLToPath(import.meta.url));

// VACS_SD_KEYSENDER=dry logs key events instead of injecting them, so the tests never press real keys.
const DRY = process.env.VACS_SD_KEYSENDER === "dry";

class KeySender {
    constructor() {
        this.proc = undefined;
        this.held = new Set();
        this.log = () => {};
    }

    ensure() {
        if (process.platform !== "win32") throw new Error("PTT key injection is Windows only");
        if (this.proc && this.proc.exitCode === null) return this.proc;
        const script = path.join(here, "keysender.ps1");
        const proc = spawn(
            "powershell.exe",
            ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script],
            { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] },
        );
        proc.stdout.on("data", d => {
            const s = d.toString().trim();
            if (s && !s.startsWith("OK 1")) this.log(`keysender: ${s}`);
        });
        proc.stderr.on("data", d => this.log(`keysender error: ${d.toString().trim()}`));
        proc.on("exit", code => {
            this.log(`keysender exited (${code})`);
            if (this.proc === proc) this.proc = undefined;
        });
        this.proc = proc;
        return proc;
    }

    // Start the helper ahead of the first press so the first PTT is instant.
    warmUp() {
        if (DRY) return;
        try {
            this.ensure();
        } catch {}
    }

    write(dir, name) {
        const k = KEYS[name];
        if (!k) throw new Error(`Unknown key ${name}`);
        if (DRY) return this.log(`keysender dry run: ${dir} ${name}`);
        this.ensure().stdin.write(`${dir} ${k.vk} ${k.scan} ${k.ext ? 1 : 0}\n`);
    }

    down(name) {
        this.write("D", name);
        this.held.add(name);
    }

    up(name) {
        this.held.delete(name);
        this.write("U", name);
    }

    releaseAll() {
        for (const name of [...this.held]) {
            try {
                this.up(name);
            } catch {}
        }
    }

    dispose() {
        this.releaseAll();
        try {
            this.proc?.stdin.end();
        } catch {}
    }
}

export const keySender = new KeySender();
