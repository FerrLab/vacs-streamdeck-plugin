// Minimal ZIP writer/reader, enough for .streamDeckProfile files.
//
// A .streamDeckProfile is a plain ZIP. Writing it here (instead of shelling out to `zip`)
// keeps the build working on a stock Windows machine, and fixed timestamps make the output
// reproducible: rebuilding without layout changes leaves the committed profiles untouched.

import { deflateRawSync, inflateRawSync } from "node:zlib";

const CRC_TABLE = new Uint32Array(256).map((_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
});

function crc32(buf) {
    let c = 0xffffffff;
    for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
}

const DOS_TIME = 0;
const DOS_DATE = (1 << 5) | 1; // 1980-01-01, the earliest date ZIP can express

/**
 * Builds a ZIP archive.
 * @param {Array<[string, string | Buffer]>} entries  path (forward slashes) and content; a path
 *   ending in "/" is a directory entry and its content is ignored.
 * @returns {Buffer}
 */
export function zip(entries) {
    const local = [];
    const central = [];
    let offset = 0;
    for (const [name, content] of entries) {
        const isDir = name.endsWith("/");
        const data = isDir ? Buffer.alloc(0) : Buffer.from(content);
        const packed = data.length ? deflateRawSync(data, { level: 9 }) : data;
        const method = data.length ? 8 : 0;
        const nameBuf = Buffer.from(name, "utf8");

        const header = Buffer.alloc(30);
        header.writeUInt32LE(0x04034b50, 0);
        header.writeUInt16LE(20, 4); // version needed
        header.writeUInt16LE(0x0800, 6); // flags: UTF-8 names
        header.writeUInt16LE(method, 8);
        header.writeUInt16LE(DOS_TIME, 10);
        header.writeUInt16LE(DOS_DATE, 12);
        header.writeUInt32LE(crc32(data), 14);
        header.writeUInt32LE(packed.length, 18);
        header.writeUInt32LE(data.length, 22);
        header.writeUInt16LE(nameBuf.length, 26);
        local.push(header, nameBuf, packed);

        const dir = Buffer.alloc(46);
        dir.writeUInt32LE(0x02014b50, 0);
        dir.writeUInt16LE(20, 4); // version made by (MS-DOS attributes)
        header.copy(dir, 6, 4, 30); // version needed .. name length are shared with the local header
        dir.writeUInt32LE(isDir ? 0x10 : 0x20, 38); // external attributes: directory / archive
        dir.writeUInt32LE(offset, 42);
        central.push(dir, nameBuf);

        offset += header.length + nameBuf.length + packed.length;
    }
    const centralSize = central.reduce((n, b) => n + b.length, 0);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(entries.length, 8);
    end.writeUInt16LE(entries.length, 10);
    end.writeUInt32LE(centralSize, 12);
    end.writeUInt32LE(offset, 16);
    return Buffer.concat([...local, ...central, end]);
}

/**
 * Reads a ZIP archive (stored or deflated entries, no ZIP64, no encryption).
 * @param {Buffer} buf
 * @returns {Map<string, Buffer>} path -> content; directory entries are skipped
 */
export function unzip(buf) {
    let end = buf.length - 22;
    while (end >= 0 && buf.readUInt32LE(end) !== 0x06054b50) end--;
    if (end < 0) throw new Error("not a ZIP archive");
    const files = new Map();
    let p = buf.readUInt32LE(end + 16);
    for (let i = buf.readUInt16LE(end + 10); i > 0; i--) {
        if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error("corrupt ZIP central directory");
        const method = buf.readUInt16LE(p + 10);
        const crc = buf.readUInt32LE(p + 16);
        const packedSize = buf.readUInt32LE(p + 20);
        const nameLen = buf.readUInt16LE(p + 28);
        const localAt = buf.readUInt32LE(p + 42);
        const name = buf.toString("utf8", p + 46, p + 46 + nameLen);
        p += 46 + nameLen + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
        if (name.endsWith("/")) continue;

        const dataAt = localAt + 30 + buf.readUInt16LE(localAt + 26) + buf.readUInt16LE(localAt + 28);
        const packed = buf.subarray(dataAt, dataAt + packedSize);
        if (method !== 0 && method !== 8) throw new Error(`${name}: unsupported ZIP method ${method}`);
        const data = method === 8 ? inflateRawSync(packed) : Buffer.from(packed);
        if (crc32(data) !== crc) throw new Error(`${name}: CRC mismatch`);
        files.set(name, data);
    }
    return files;
}
