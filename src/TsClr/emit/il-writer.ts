/**
 * Low-level .il text builder.
 * Produces valid CIL assembly text for ilasm.
 * Spec reference: 05-code-generation.md
 */

import { JSV, MODULE_RESOLVER } from "./constants";

export class ILWriter {
  private lines: string[] = [];
  private indentLevel = 0;
  private labelCounter = 0;

  emit(line: string): void {
    const indent = "  ".repeat(this.indentLevel);
    this.lines.push(indent + (line.startsWith('ldstr "') && NOT_IN_A_QUOTED_STRING.test(line) ? asByteArray(line) : line));
  }

  /** Emit a CIL .line directive for source mapping (ignored by ilasm if no PDB) */
  emitLine(line: number, column: number, file: string): void {
    // .line directive associates subsequent IL with a source location.
    // Format: .line <line> [:<col>] '<filename>'
    const indent = "  ".repeat(this.indentLevel);
    this.lines.push(`${indent}.line ${line},${line}:${column},${column} '${file.replace(/'/g, "\\'")}'`);
  }

  emitComment(text: string): void {
    const indent = "  ".repeat(this.indentLevel);
    this.lines.push(`${indent}// ${text}`);
  }

  emitBlank(): void {
    this.lines.push("");
  }

  indent(): void { this.indentLevel++; }
  dedent(): void { this.indentLevel = Math.max(0, this.indentLevel - 1); }

  newLabel(prefix: string): string {
    return `${prefix}_${this.labelCounter++}`;
  }

  toString(): string {
    return this.lines.join("\n") + "\n";
  }

  /** The lines as they are, for a caller that writes them out in pieces: a very large assembly does not fit one string */
  getLines(): readonly string[] {
    return this.lines;
  }
}

/** A NUL ends a quoted string for ilasm, and half of a surrogate pair has no UTF-8 form */
const NOT_IN_A_QUOTED_STRING = /\0|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;

/** `ldstr "…"` with the string written as its UTF-16 bytes */
function asByteArray(line: string): string {
  const unescaped = { n: "\n", r: "\r", t: "\t" } as Record<string, string>;
  const text = line.slice(line.indexOf('"') + 1, line.lastIndexOf('"')).replace(/\\(.)/gs, (_, c) => unescaped[c] ?? c);
  return `ldstr bytearray (${Buffer.from(text, "utf16le").toString("hex").toUpperCase().match(/../g)!.join(" ")})`;
}

/** Escape a string for CIL string literals. A NUL is left for ILWriter.emit, which writes such a string as bytes. */
export function escapeILString(s: string): string {
  return s
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\n/g, "\\n")
    .replace(/\r/g, "\\r")
    .replace(/\t/g, "\\t");
}

// CIL keywords/opcodes that need quoting when used as identifiers
const CIL_RESERVED = new Set([
  "add", "sub", "mul", "div", "rem", "and", "or", "xor", "not",
  "neg", "shl", "shr", "ret", "call", "pop", "dup", "nop",
  "throw", "catch", "finally", "try", "filter", "fault",
  "leave", "br", "switch", "break", "continue",
  "abstract", "class", "extends", "implements", "interface",
  "void", "bool", "int", "float", "string", "object", "value",
  "field", "method", "property", "event", "module", "assembly",
  "public", "private", "static", "instance", "virtual", "final",
  "new", "init", "default", "null", "true", "false",
  "sealed", "override", "hidebysig", "explicit", "auto", "ansi",
  "sequential", "nested", "serializable", "pinned", "native",
  "synchronized", "transient", "volatile", "type", "enum",
  "handler", "blob", "stream", "request", "response", "error",
  "fault", "record", "extern", "import", "export", "namespace",
  "assert", "literal", "flag", "label", "at", "on", "in", "out",
  "is", "as", "to", "from", "with", "this", "base", "ref",
  "array", "by", "cil", "managed", "unmanaged", "runtime",
  "vararg", "unsigned", "signed", "char", "int8", "int16", "int32", "int64",
  "float32", "float64", "uint8", "uint16", "uint32", "uint64",
  "extends", "implements", "family", "famandassem", "famorassem",
  "strict", "forwardref", "preservesig", "noinlining", "nometadata",
  "date", "wrapper", "marshal", "custom", "permission",
  // Type names of the marshalling and variant grammar
  "any", "bstr", "currency", "decimal", "idispatch", "iunknown", "lpstr", "lpstruct",
  "lptstr", "lpwstr", "safearray", "struct", "variant", "vector", "fixed", "uint",
  // The other instructions whose name is one word
  "arglist", "beq", "bge", "bgt", "ble", "blt", "box", "brfalse", "brinst", "brnull", "brtrue", "brzero", "calli", "callvirt", "castclass", "ceq",
  "cgt", "ckfinite", "clt", "cpblk", "cpobj", "endfault", "endfilter", "endfinally", "initblk", "initobj", "isinst", "jmp", "ldarg", "ldarga",
  "ldelem", "ldelema", "ldfld", "ldflda", "ldftn", "ldlen", "ldloc", "ldloca", "ldnull", "ldobj", "ldsfld", "ldsflda", "ldstr", "ldtoken",
  "ldvirtftn", "localloc", "mkrefany", "newarr", "newobj", "refanytype", "refanyval", "rethrow", "sizeof", "starg", "stelem", "stfld", "stloc",
  "stobj", "stsfld", "unbox", "async", "flags",
]);

/** Reads an export of a module of the compilation */
export function emitLinkedImport(writer: ILWriter, binding: { moduleClass: string; exportName: string; member?: string }): void {
  writer.emit(`call ${JSV} ${binding.moduleClass}::${sanitizeName("$GetExport$" + binding.exportName)}()`);
  if (binding.member === undefined) return;
  writer.emit(`ldstr "${escapeILString(binding.member)}"`);
  writer.emit(`call ${JSV} ${JSV}::GetProp(${JSV}, string)`);
}

/** The modules of Node, without their node: prefix */
const NODE_BUILTINS = new Set([
  "fs", "path", "os", "http", "http2", "https", "net", "url", "crypto",
  "stream", "buffer", "events", "child_process", "worker_threads", "async_hooks",
  "util", "assert", "querystring", "zlib", "timers", "tty",
  "readline", "dns", "cluster", "dgram", "v8", "vm", "perf_hooks",
  "fs/promises",
  "timers/promises",
  "string_decoder",
  "tls", "process", "diagnostics_channel",
]);

export function isNodeBuiltin(specifier: string): boolean {
  return NODE_BUILTINS.has(specifier.replace(/^node:/, ""));
}

/** Reads an export of a module that the runtime has; `*` is all of them */
export function emitNativeImport(writer: ILWriter, specifier: string, exportName: string): void {
  writer.emit(`call class ${MODULE_RESOLVER} ${MODULE_RESOLVER}::get_Current()`);
  writer.emit(`ldstr "${escapeILString(specifier)}"`);
  if (exportName !== "*") writer.emit(`ldstr "${escapeILString(exportName)}"`);
  writer.emit(`ldstr ""`);
  writer.emit(`callvirt instance ${JSV} ${MODULE_RESOLVER}::${exportName === "*" ? "Resolve(string, string)" : "ResolveExport(string, string, string)"}`);
}

/**
 * A name for the method of a JavaScript function, which need not be an identifier: that of a method with a computed key is the
 * source text of the key, with line ends and of any length, while ilasm takes 1,023 characters on one line. The caller adds a number.
 */
export function methodLabel(name: string): string {
  return name.replace(/[^a-zA-Z0-9_$]/g, "_").slice(0, 100);
}

/** Sanitize a name for use as a CIL identifier */
export function sanitizeName(name: string): string {
  // Always quote names that are CIL keywords
  if (CIL_RESERVED.has(name)) return `'${name}'`;
  // If name contains special chars, quote it
  if (/^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(name)) return name;
  return `'${name.replace(/'/g, "\\'")}'`;
}
