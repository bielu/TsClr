import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

/**
 * Keeps the result of a slow rewrite of a text on disk, in the folder TSCLR_CACHE (no cache without it).
 * The key covers the text and everything else the result depends on; a changed input is a new entry, never a stale one.
 */
export function cached(inputs: string[], compute: () => string): string {
  const folder = process.env.TSCLR_CACHE;
  if (!folder) return compute();

  const hash = crypto.createHash("sha256");
  // with the length in front, so that two lists of inputs cannot run together to the same text
  for (const input of inputs) hash.update(`${input.length}:`).update(input);
  const key = hash.digest("hex");
  const file = path.join(folder, key.slice(0, 2), key);

  try {
    return fs.readFileSync(file, "utf8");
  } catch (error: any) {
    if (error.code !== "ENOENT") throw error;
  }

  const result = compute();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  // Renamed into place: another compile that runs at the same time sees the whole file or none
  const temporary = `${file}.${process.pid}`;
  fs.writeFileSync(temporary, result);
  fs.renameSync(temporary, file);
  return result;
}
