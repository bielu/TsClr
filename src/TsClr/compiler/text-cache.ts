import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

/**
 * Keeps the result of a slow rewrite of a text on disk, in the folder TSCLR_CACHE (no cache without it).
 * The key covers the text and everything else the result depends on; a changed input is a new entry, never a stale one.
 */
export function cached(inputs: string[], compute: () => string): string {
  const entry = cacheEntry(inputs);
  let text = entry.read();
  if (text === undefined) entry.write(text = compute());
  return text;
}

/** The same in two steps, for results that are computed together */
export function cacheEntry(inputs: string[]): { read(): string | undefined; write(text: string): void } {
  const folder = process.env.TSCLR_CACHE;
  if (!folder) return { read: () => undefined, write: () => {} };

  const hash = crypto.createHash("sha256");
  // with the length in front, so that two lists of inputs cannot run together to the same text
  for (const input of inputs) hash.update(`${input.length}:`).update(input);
  const key = hash.digest("hex");
  const file = path.join(folder, key.slice(0, 2), key);

  return {
    read() {
      try {
        return fs.readFileSync(file, "utf8");
      } catch (error: any) {
        if (error.code !== "ENOENT") throw error;
        return undefined;
      }
    },
    write(text) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      // Renamed into place: another compile that runs at the same time sees the whole file or none
      const temporary = `${file}.${process.pid}`;
      fs.writeFileSync(temporary, text);
      fs.renameSync(temporary, file);
    },
  };
}
