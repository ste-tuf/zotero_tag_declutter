import { describe, expect, it } from "vitest";
import AdmZip from "adm-zip";
// @ts-expect-error plain .mjs build script without type declarations
import {
  checkReleaseVersion,
  readZip,
  repackXpi,
  resolveEpoch,
  setUpdateHash,
} from "../scripts/repack-xpi.mjs";

// 2026-12-17T10:00:00Z
const EPOCH = 1797501600;

function zipOf(files: [string, string][], mtime: Date): Buffer {
  const zip = new AdmZip();
  for (const [name, text] of files) {
    zip.addFile(name, Buffer.from(text));
    zip.getEntry(name)!.header.time = mtime;
  }
  return zip.toBuffer();
}

const FILES: [string, string][] = [
  ["manifest.json", '{"name":"Tag Declutter"}'],
  ["content/scripts/tagdeclutter.js", "console.log('hi');\n".repeat(50)],
  ["bootstrap.js", "// bootstrap\n"],
];

describe("repackXpi", () => {
  it("gives the same bytes whatever the entry order and file dates", () => {
    const a = zipOf(FILES, new Date("2026-01-01T08:00:00Z"));
    const b = zipOf([...FILES].reverse(), new Date("2026-06-30T17:42:11Z"));
    expect(repackXpi(a, EPOCH).equals(repackXpi(b, EPOCH))).toBe(true);
  });

  it("keeps every file, sorted by name, dated with the given time", () => {
    const xpi = repackXpi(zipOf(FILES, new Date()), EPOCH);
    const entries = new AdmZip(xpi).getEntries();
    expect(entries.map((e) => e.entryName)).toEqual([
      "bootstrap.js",
      "content/scripts/tagdeclutter.js",
      "manifest.json",
    ]);
    for (const [name, text] of FILES) {
      const entry = entries.find((e) => e.entryName === name)!;
      expect(entry.getData().toString()).toBe(text);
      expect(entry.header.method).toBe(8); // deflate
      // DOS time 2026-12-17 10:00:00 (UTC fields), as local fields
      const t = entry.header.time;
      expect([t.getFullYear(), t.getMonth() + 1, t.getDate()]).toEqual([
        2026, 12, 17,
      ]);
      expect([t.getHours(), t.getMinutes(), t.getSeconds()]).toEqual([
        10, 0, 0,
      ]);
      expect(entry.attr >>> 16).toBe(0o100644);
    }
  });

  it("changes when a file's contents change", () => {
    const changed: [string, string][] = [...FILES, ["extra.txt", "x"]];
    const a = repackXpi(zipOf(FILES, new Date()), EPOCH);
    const b = repackXpi(zipOf(changed, new Date()), EPOCH);
    expect(a.equals(b)).toBe(false);
  });
});

describe("resolveEpoch", () => {
  const git = () => "1797000000\n";

  it("uses SOURCE_DATE_EPOCH when set", () => {
    expect(resolveEpoch({ SOURCE_DATE_EPOCH: "1797501600" }, git)).toBe(
      1797501600,
    );
  });

  it("falls back to the commit date from git", () => {
    expect(resolveEpoch({}, git)).toBe(1797000000);
  });

  it("rejects a value that is not a whole number of seconds", () => {
    expect(() => resolveEpoch({ SOURCE_DATE_EPOCH: "yesterday" }, git)).toThrow(
      /SOURCE_DATE_EPOCH/,
    );
  });
});

describe("setUpdateHash", () => {
  const ID = "zotero-tag-declutter@ste-tuf.github.io";
  const updateJson = JSON.stringify(
    {
      addons: {
        [ID]: {
          updates: [
            {
              version: "0.1.1",
              update_link: "https://example.org/x.xpi",
              applications: { zotero: { strict_min_version: "6.999" } },
            },
          ],
        },
      },
    },
    null,
    2,
  );

  it("writes the sha512 of the XPI after the update link", () => {
    // SHA-512 test vector for "abc" (FIPS 180-2)
    const out = JSON.parse(setUpdateHash(updateJson, Buffer.from("abc")));
    const update = out.addons[ID].updates[0];
    expect(update.update_hash).toBe(
      "sha512:ddaf35a193617abacc417349ae20413112e6fa4e89a97ea20a9eeee64b55d39a2192992a274fc1a836ba3c23a3feebbd454d4423643ce80e2a9ac94fa54ca49f",
    );
    expect(Object.keys(update)).toEqual([
      "version",
      "update_link",
      "update_hash",
      "applications",
    ]);
  });
});

describe("checkReleaseVersion", () => {
  it("accepts a release version", () => {
    expect(() => checkReleaseVersion("0.1.1")).not.toThrow();
  });

  it("rejects a prerelease version with a clear message", () => {
    expect(() => checkReleaseVersion("0.2.0-beta.1")).toThrow(
      /prerelease version "0\.2\.0-beta\.1" is not supported/,
    );
  });
});

describe("readZip", () => {
  /** Set a general-purpose flag on the first entry (central and local). */
  function withFlag(zip: Buffer, flag: number): Buffer {
    const out = Buffer.from(zip);
    const central = out.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
    out.writeUInt16LE(out.readUInt16LE(central + 8) | flag, central + 8);
    out.writeUInt16LE(out.readUInt16LE(6) | flag, 6);
    return out;
  }

  it("reads the files of a zip", () => {
    const entries = readZip(zipOf(FILES, new Date()));
    expect(
      entries.map((e: { name: string; data: Buffer }) => [
        e.name,
        e.data.toString(),
      ]),
    ).toEqual([...FILES].sort(([a], [b]) => (a < b ? -1 : 1)));
  });

  it("finds the end record when the zip comment looks like one", () => {
    const zip = new AdmZip(zipOf(FILES, new Date()));
    // the end-of-central-directory signature, then 18 bytes of noise
    zip.addZipComment("PK\x05\x06" + "\x01".repeat(18));
    const names = readZip(zip.toBuffer()).map((e: { name: string }) => e.name);
    expect(names.sort()).toEqual(FILES.map(([name]) => name).sort());
  });

  it("rejects an encrypted entry", () => {
    const zip = withFlag(zipOf(FILES, new Date()), 0x0001);
    expect(() => readZip(zip)).toThrow(/bootstrap\.js: encrypted/);
  });

  it("rejects an entry with a data descriptor", () => {
    const zip = withFlag(zipOf(FILES, new Date()), 0x0008);
    expect(() => readZip(zip)).toThrow(/bootstrap\.js: data descriptor/);
  });

  it("rejects a file that is not a zip", () => {
    expect(() => readZip(Buffer.from("not a zip at all"))).toThrow(
      /not a zip file/,
    );
  });
});
