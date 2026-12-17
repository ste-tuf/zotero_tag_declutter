// Last build step: make the XPI byte-identical for the same commit, then
// write its hash into update.json.
//
// The scaffold zips .scaffold/build/addon with AdmZip, which stores each
// file's mtime and the directory order. This script re-packs that XPI with
// entries sorted by name, every entry dated SOURCE_DATE_EPOCH (or the commit
// date from git when unset), fixed permissions and fixed compression
// (deflate level 9; zlib output can change between Node releases, so the
// Node version is pinned in .nvmrc). Then it sets update.json's update_hash
// from the re-packed file: this is the only place the hash is set.
/* global console */
import { Buffer } from "node:buffer";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { deflateRawSync, inflateRawSync, crc32 } from "node:zlib";

const FILE_MODE = 0o100644;
const DIR_MODE = 0o040755;
const MADE_BY_UNIX = (3 << 8) | 20; // Unix, zip spec 2.0
const VERSION_NEEDED = 20;
const UTF8_FLAG = 0x0800;

const EOCD_SIGNATURE = 0x06054b50;
const EOCD_SIZE = 22;
const ENCRYPTED_FLAG = 0x0001;
const DATA_DESCRIPTOR_FLAG = 0x0008;

/**
 * Offset of the end-of-central-directory record: scan backwards from the
 * end for its signature, and keep the first one whose comment length runs
 * exactly to the end of the file (the comment itself may hold the bytes of
 * a signature).
 */
function findEndOfCentralDirectory(buf) {
  for (let p = buf.length - EOCD_SIZE; p >= 0; p--) {
    if (
      buf.readUInt32LE(p) === EOCD_SIGNATURE &&
      p + EOCD_SIZE + buf.readUInt16LE(p + 20) === buf.length
    ) {
      return p;
    }
  }
  throw new Error("not a zip file: no end of central directory");
}

/**
 * Read the entries of a zip: [{ name, data }]. No zip64, no encryption, no
 * data descriptors (sizes must be in the headers).
 */
export function readZip(buf) {
  const eocd = findEndOfCentralDirectory(buf);
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const entries = [];
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50)
      throw new Error("bad central entry");
    const flags = buf.readUInt16LE(p + 8);
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString("utf8", p + 46, p + 46 + nameLen);
    p += 46 + nameLen + extraLen + commentLen;
    if (flags & ENCRYPTED_FLAG) {
      throw new Error(`${name}: encrypted zip entries are not supported`);
    }
    if (flags & DATA_DESCRIPTOR_FLAG) {
      throw new Error(
        `${name}: data descriptor zip entries are not supported ` +
          "(sizes must be in the headers)",
      );
    }

    const start =
      local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(start, start + compSize);
    let data;
    if (method === 0) data = Buffer.from(raw);
    else if (method === 8) data = inflateRawSync(raw);
    else throw new Error(`${name}: unsupported compression method ${method}`);
    entries.push({ name, data });
  }
  return entries;
}

/** MS-DOS date and time of a Unix time, in UTC (2-second resolution). */
function dosDateTime(epochSeconds) {
  const d = new Date(epochSeconds * 1000);
  if (d.getUTCFullYear() < 1980) throw new Error("zip dates start in 1980");
  const time =
    (d.getUTCHours() << 11) |
    (d.getUTCMinutes() << 5) |
    Math.floor(d.getUTCSeconds() / 2);
  const date =
    ((d.getUTCFullYear() - 1980) << 9) |
    ((d.getUTCMonth() + 1) << 5) |
    d.getUTCDate();
  return { time, date };
}

/**
 * Write the fields the local header and the central directory header share,
 * in the same order in both (from "version needed" to "extra length"):
 * 26 bytes starting at offset `at`.
 */
function writeSharedFields(header, at, entry) {
  header.writeUInt16LE(VERSION_NEEDED, at);
  header.writeUInt16LE(UTF8_FLAG, at + 2);
  header.writeUInt16LE(entry.method, at + 4);
  header.writeUInt16LE(entry.time, at + 6);
  header.writeUInt16LE(entry.date, at + 8);
  header.writeUInt32LE(entry.crc, at + 10);
  header.writeUInt32LE(entry.compressed.length, at + 14);
  header.writeUInt32LE(entry.size, at + 18);
  header.writeUInt16LE(entry.nameBuf.length, at + 22);
  header.writeUInt16LE(0, at + 24); // extra length
}

/** Write entries as a zip, in the given order, all dated epochSeconds. */
function writeZip(entries, epochSeconds) {
  const { time, date } = dosDateTime(epochSeconds);
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const isDir = name.endsWith("/");
    const nameBuf = Buffer.from(name, "utf8");
    const compressed = isDir
      ? Buffer.alloc(0)
      : deflateRawSync(data, { level: 9 });
    const entry = {
      method: isDir ? 0 : 8,
      time,
      date,
      crc: isDir ? 0 : crc32(data),
      compressed,
      size: data.length,
      nameBuf,
    };

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    writeSharedFields(local, 4, entry);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(MADE_BY_UNIX, 4);
    writeSharedFields(central, 6, entry);
    // comment length, disk start, internal attributes: 0
    const external =
      (isDir ? DIR_MODE : FILE_MODE) * 0x10000 + (isDir ? 0x10 : 0);
    central.writeUInt32LE(external, 38);
    central.writeUInt32LE(offset, 42);

    locals.push(local, nameBuf, compressed);
    centrals.push(central, nameBuf);
    offset += local.length + nameBuf.length + compressed.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

/**
 * Re-pack an XPI so its bytes depend only on its contents and epochSeconds:
 * entries sorted by name, all dated epochSeconds, fixed permissions and
 * compression.
 */
export function repackXpi(xpi, epochSeconds) {
  const entries = readZip(xpi).sort((a, b) =>
    a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
  );
  return writeZip(entries, epochSeconds);
}

/**
 * The time every zip entry is dated with: SOURCE_DATE_EPOCH when set,
 * otherwise the commit date, so local builds match CI.
 */
export function resolveEpoch(env, gitCommitTime) {
  const raw = env.SOURCE_DATE_EPOCH ?? gitCommitTime();
  const text = String(raw).trim();
  if (!/^\d+$/.test(text)) {
    throw new Error(
      `SOURCE_DATE_EPOCH must be a Unix time in seconds, got "${text}"`,
    );
  }
  return Number(text);
}

/**
 * Set update_hash (sha512) on the newest update of update.json, right after
 * update_link, from the final XPI bytes.
 */
export function setUpdateHash(updateJsonText, xpi) {
  const hash = `sha512:${createHash("sha512").update(xpi).digest("hex")}`;
  const data = JSON.parse(updateJsonText);
  for (const addon of Object.values(data.addons)) {
    const last = addon.updates.length - 1;
    const rebuilt = {};
    for (const [key, value] of Object.entries(addon.updates[last])) {
      if (key === "update_hash") continue;
      rebuilt[key] = value;
      if (key === "update_link") rebuilt.update_hash = hash;
    }
    rebuilt.update_hash ??= hash;
    addon.updates[last] = rebuilt;
  }
  return `${JSON.stringify(data, null, 2)}\n`;
}

/**
 * Prerelease versions (X.Y.Z-beta...) are not handled: the scaffold writes
 * their update file as update-beta.json, not update.json, and the release
 * workflow only publishes update.json.
 */
export function checkReleaseVersion(version) {
  if (version.includes("-")) {
    throw new Error(
      `prerelease version "${version}" is not supported: set "version" in ` +
        "package.json to a release version X.Y.Z",
    );
  }
}

function gitCommitTime() {
  try {
    return execFileSync("git", ["log", "-1", "--format=%ct"], {
      encoding: "utf8",
    });
  } catch {
    throw new Error(
      "SOURCE_DATE_EPOCH is unset and the commit date cannot be read from " +
        "git: set SOURCE_DATE_EPOCH (Unix time in seconds) by hand",
    );
  }
}

function main() {
  const pkg = JSON.parse(readFileSync("package.json", "utf8"));
  checkReleaseVersion(pkg.version);
  const dist = ".scaffold/build";
  const xpiPath = `${dist}/tag-declutter-v${pkg.version}.xpi`;
  const updatePath = `${dist}/update.json`;

  const epoch = resolveEpoch(process.env, gitCommitTime);
  const xpi = repackXpi(readFileSync(xpiPath), epoch);
  writeFileSync(xpiPath, xpi);
  writeFileSync(
    updatePath,
    setUpdateHash(readFileSync(updatePath, "utf8"), xpi),
  );
  const sha256 = createHash("sha256").update(xpi).digest("hex");
  console.log(
    `re-packed ${xpiPath} dated ${new Date(epoch * 1000).toISOString()}` +
      ` (sha256 ${sha256}); update_hash written to ${updatePath}`,
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
