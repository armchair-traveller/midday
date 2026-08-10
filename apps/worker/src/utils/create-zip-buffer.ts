import { Uint8ArrayReader, Uint8ArrayWriter, ZipWriter } from "@zip.js/zip.js";

export type ZipBufferEntry = {
  name: string;
  data: Uint8Array;
};

export class InMemoryZipWriter {
  readonly #output = new Uint8ArrayWriter();
  readonly #archive = new ZipWriter(this.#output, {
    level: 9,
    useWebWorkers: false,
  });

  async add(name: string, data: Uint8Array): Promise<void> {
    await this.#archive.add(name, new Uint8ArrayReader(data));
  }

  async close(): Promise<Buffer> {
    return Buffer.from(await this.#archive.close());
  }
}

/**
 * Build a ZIP entirely in memory without adapting Node streams. The stream
 * boundary through archiver/readable-stream failed in the Bun hot worker, while
 * zip.js's byte readers and writers use the same API in Bun and Node.js.
 */
export async function createZipBuffer(
  entries: readonly ZipBufferEntry[],
): Promise<Buffer> {
  const archive = new InMemoryZipWriter();

  for (const entry of entries) {
    await archive.add(entry.name, entry.data);
  }

  return archive.close();
}
