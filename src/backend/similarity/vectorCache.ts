import type { StoragePort } from "../ports";

/**
 * Embeddings keyed by the text given to the model, saved per model as
 * `embeddings-<model>.bin`: 4-byte little-endian header length, a JSON
 * header {modelId, dim, texts}, then the Float32 vectors in order.
 */
export class VectorCache {
  private map = new Map<string, Float32Array>();
  private dirty = false;

  private constructor(
    private storage: StoragePort,
    readonly modelId: string,
  ) {}

  static fileName(modelId: string): string {
    return `embeddings-${modelId.replace(/[^A-Za-z0-9._-]+/g, "_")}.bin`;
  }

  static async load(
    storage: StoragePort,
    modelId: string,
  ): Promise<VectorCache> {
    const cache = new VectorCache(storage, modelId);
    const bytes = await storage
      .readBytes(VectorCache.fileName(modelId))
      .catch(() => null);
    if (bytes && bytes.length > 4) {
      try {
        const view = new DataView(
          bytes.buffer,
          bytes.byteOffset,
          bytes.byteLength,
        );
        const hlen = view.getUint32(0, true);
        const header = JSON.parse(
          new TextDecoder().decode(bytes.subarray(4, 4 + hlen)),
        ) as {
          modelId: string;
          dim: number;
          texts: string[];
        };
        if (header.modelId === modelId) {
          const start = 4 + hlen;
          const floats = new Float32Array(
            bytes.slice(start, start + header.texts.length * header.dim * 4)
              .buffer,
          );
          header.texts.forEach((t, i) =>
            cache.map.set(
              t,
              floats.slice(i * header.dim, (i + 1) * header.dim),
            ),
          );
        }
      } catch {
        // corrupt cache: recompute
      }
    }
    return cache;
  }

  get size(): number {
    return this.map.size;
  }
  has(text: string): boolean {
    return this.map.has(text);
  }
  get(text: string): Float32Array | undefined {
    return this.map.get(text);
  }
  set(text: string, v: Float32Array): void {
    this.map.set(text, v);
    this.dirty = true;
  }

  async save(): Promise<void> {
    if (!this.dirty || this.map.size === 0) return;
    const texts = [...this.map.keys()];
    const dim = this.map.get(texts[0])!.length;
    const header = new TextEncoder().encode(
      JSON.stringify({ modelId: this.modelId, dim, texts }),
    );
    // pad so the float block starts on a 4-byte boundary
    const pad = (4 - ((4 + header.length) % 4)) % 4;
    const hlen = header.length + pad;
    const out = new Uint8Array(4 + hlen + texts.length * dim * 4);
    new DataView(out.buffer).setUint32(0, hlen, true);
    out.set(header, 4);
    out.fill(0x20, 4 + header.length, 4 + hlen); // spaces: still valid JSON
    const floats = new Float32Array(out.buffer, 4 + hlen, texts.length * dim);
    texts.forEach((t, i) => floats.set(this.map.get(t)!, i * dim));
    await this.storage.writeBytes(VectorCache.fileName(this.modelId), out);
    this.dirty = false;
  }
}
