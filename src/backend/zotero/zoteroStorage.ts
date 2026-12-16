import type { StoragePort } from "../ports";

/**
 * Files in `<Zotero data directory>/tag-declutter/`. Local to this computer
 * and never synced (ADR 0002). Text writes are atomic (temp file + rename)
 * and the previous data.json is kept as data.json.bak.
 */
export class ZoteroStorage implements StoragePort {
  readonly dir: string;
  private ready: Promise<void> | null = null;

  constructor(dir = PathUtils.join(Zotero.DataDirectory.dir, "tag-declutter")) {
    this.dir = dir;
  }

  private ensureDir() {
    return (this.ready ??= IOUtils.makeDirectory(this.dir, {
      ignoreExisting: true,
      createAncestors: true,
    }));
  }

  private path(name: string) {
    if (name.includes("/") || name.includes("\\") || name.startsWith(".")) {
      throw new Error(`Invalid file name ${name}`);
    }
    return PathUtils.join(this.dir, name);
  }

  async readText(name: string): Promise<string | null> {
    await this.ensureDir();
    const p = this.path(name);
    return (await IOUtils.exists(p)) ? IOUtils.readUTF8(p) : null;
  }

  async writeText(name: string, text: string): Promise<void> {
    await this.ensureDir();
    const p = this.path(name);
    const backup =
      name === "data.json" && (await IOUtils.exists(p))
        ? `${p}.bak`
        : undefined;
    await IOUtils.writeUTF8(p, text, {
      tmpPath: `${p}.tmp`,
      backupFile: backup,
    });
  }

  async readBytes(name: string): Promise<Uint8Array | null> {
    await this.ensureDir();
    const p = this.path(name);
    return (await IOUtils.exists(p)) ? IOUtils.read(p) : null;
  }

  async writeBytes(name: string, bytes: Uint8Array): Promise<void> {
    await this.ensureDir();
    const p = this.path(name);
    await IOUtils.write(p, bytes, { tmpPath: `${p}.tmp` });
  }

  describe(): string {
    return this.dir;
  }
}
