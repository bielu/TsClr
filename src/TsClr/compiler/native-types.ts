/**
 * Types from TypeScript 7, whose checker is a native program.
 *
 * TypeScript 7 has no classic compiler API, so the syntax trees the lowering reads still come from TypeScript 5. Nodes are
 * matched between the two by their place in the text. Each question is a message to another process: the ones that will be
 * asked are therefore collected for all files and sent together, before the lowering starts.
 */

import * as path from "node:path";
import * as ts from "typescript";
import type { EmissionStrategy } from "../ir/nodes";
import { DYNAMIC, STATIC_BOOL, STATIC_NUMBER, STATIC_STRING } from "../ir/nodes";
import { TypeAnalyzer, type TypeFacts, type TypeSource } from "../lowering/type-analyzer";

// The few parts of the API used here. Its own declarations need a newer module resolution than this project has.
interface NativeNode {
  readonly kind: number; readonly pos: number; readonly end: number;
  forEachChild<T>(visit: (node: NativeNode) => T | undefined): T | undefined;
}
interface NativeHandle { readonly path: string; resolve(): NativeNode }
interface NativeType { readonly id: number; readonly flags: number; getTypes(): readonly NativeType[] }
interface NativeDiagnostic { fileName?: string; startPosition?: { line: number }; text: string; messageChain?: NativeDiagnostic[] }
interface NativeProject {
  readonly program: {
    getSourceFile(file: string): (NativeNode & { readonly path: string }) | undefined;
    getSyntacticDiagnostics(): readonly NativeDiagnostic[];
    getProgramDiagnostics(): readonly NativeDiagnostic[];
    getGlobalDiagnostics(): readonly NativeDiagnostic[];
    getSemanticDiagnostics(): readonly NativeDiagnostic[];
  };
  readonly checker: {
    getTypeAtPosition(file: string, positions: readonly number[]): readonly (NativeType | undefined)[];
    getTypeAtLocation(nodes: readonly NativeNode[]): readonly NativeType[];
    getSymbolAtPosition(file: string, positions: readonly number[]): readonly ({ valueDeclaration?: NativeHandle } | undefined)[];
    getResolvedSignature(node: NativeNode): { declaration?: NativeHandle } | undefined;
  };
}
interface NativeSnapshot { getProjects(): readonly NativeProject[]; dispose(): void }
interface Native {
  api: { createSnapshot(params: object): NativeSnapshot };
  fs: { createFileSystemLayer(files: readonly (readonly [string, string])[]): object };
  flags: Record<"Any" | "Unknown" | "NumberLike" | "StringLike" | "BooleanLike" | "BigIntLike" | "Union", number>;
  kinds: Record<string, number>;
}

/** One native process serves every compile of this process; it ends with it */
let running: { folder: string; native: Native } | undefined;
function start(): Native {
  const folder = process.cwd(); // the native process keeps the folder it starts in, and finds @types from there
  if (running?.folder === folder) return running.native;
  const sync = require("typescript-native/sync");
  const native: Native = {
    api: new sync.API({ cwd: folder }), fs: require("typescript-native/fs"),
    flags: sync.TypeFlags, kinds: require("typescript-native/ast").SyntaxKind,
  };
  running = { folder, native };
  return native;
}

const rooted = (file: string): string => path.resolve(file).split(path.sep).join("/");

/** Thrown while questions are collected, where the next question depends on an answer that is not there yet */
class Unanswered extends Error {}

export class NativeTypes implements TypeSource {
  private readonly native = start();
  private readonly snapshot: NativeSnapshot;
  private readonly project: NativeProject;
  private readonly files = new Map<string, ts.SourceFile>();
  private readonly filesByLowerCase: Map<string, ts.SourceFile>;
  private readonly facts = new Map<ts.Node, TypeFacts>();
  private readonly declarations = new Map<ts.Node, ts.Node | undefined>();
  private readonly unions = new Map<number, EmissionStrategy>();
  /** While collecting: what to ask next */
  private wanted: { types: Set<ts.Node>; symbols: Set<ts.Identifier>; calls: Set<ts.CallExpression> } | undefined;

  /** The text of sourceFiles is what is checked, also where it differs from the file on disk */
  constructor(sourceFiles: readonly ts.SourceFile[], options: { strict: boolean }) {
    for (const file of sourceFiles) this.files.set(rooted(file.fileName), file);
    this.filesByLowerCase = new Map([...this.files].map(([name, file]) => [name.toLowerCase(), file]));
    this.snapshot = this.native.api.createSnapshot({
      fileSystem: this.native.fs.createFileSystemLayer([...this.files].map(([name, file]) => [name, file.text] as const)),
      createPrograms: [{
        rootFiles: [...this.files.keys()],
        compilerOptions: {
          target: ts.ScriptTarget.Latest, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
          strict: options.strict,
          // Without it TypeScript collapses number | null to number, and a nullable value is then emitted as a double (null read as 0)
          strictNullChecks: true,
          // TypeScript 7 follows what is assigned to `let x` and `let x = []` only with this option; TypeScript 5 always did in JavaScript
          noImplicitAny: true,
          noEmit: true, skipLibCheck: true, allowJs: true,
          types: ["*"], // every installed @types package; TypeScript 7 takes none by default
        },
      }],
    });
    this.project = this.snapshot.getProjects()[0];
  }

  dispose(): void { this.snapshot.dispose(); }

  /** Asks for everything the lowering of the files will need */
  collect(): void {
    const numbers: ts.Node[] = [];
    for (const [name, file] of this.files) {
      const names: ts.Identifier[] = [];
      const visit = (node: ts.Node): void => {
        if ((ts.isVariableDeclaration(node) || ts.isParameter(node)) && ts.isIdentifier(node.name)) names.push(node.name);
        ts.forEachChild(node, visit);
      };
      visit(file);
      if (names.length === 0) continue;
      const types = this.project.checker.getTypeAtPosition(name, names.map(n => n.getStart(file)));
      names.forEach((node, i) => {
        const facts = this.factsOf(types[i]);
        this.facts.set(node, facts);
        if (facts.strategy === STATIC_NUMBER) numbers.push(node);
      });
    }

    // Whether a number may be a BigInt follows its initializer, and the answer gives the next question
    for (let open = numbers; open.length > 0;) {
      this.wanted = { types: new Set(), symbols: new Set(), calls: new Set() };
      const analyzer = new TypeAnalyzer(this);
      open = open.filter(node => {
        try {
          analyzer.strategyOf(node);
          return false;
        } catch (error) {
          if (error instanceof Unanswered) return true;
          throw error;
        }
      });
      const { types, symbols, calls } = this.wanted;
      this.wanted = undefined;
      this.askTypes([...types]);
      this.askSymbols([...symbols]);
      for (const call of calls) this.askSignature(call);
    }
  }

  typeFacts(node: ts.Node): TypeFacts {
    if (!this.facts.has(node)) this.ask(() => this.wanted!.types.add(node), () => this.askTypes([node]));
    return this.facts.get(node)!;
  }

  variableDeclaration(node: ts.Identifier): ts.Node | undefined {
    if (!this.declarations.has(node)) this.ask(() => this.wanted!.symbols.add(node), () => this.askSymbols([node]));
    return this.declarations.get(node);
  }

  calledFunction(node: ts.CallExpression): ts.Node | undefined {
    if (!this.declarations.has(node)) this.ask(() => this.wanted!.calls.add(node), () => this.askSignature(node));
    return this.declarations.get(node);
  }

  /** TypeScript's messages about the whole program */
  diagnostics(): string[] {
    const { program } = this.project;
    const text = (d: NativeDiagnostic, depth = 0): string =>
      "  ".repeat(depth) + d.text + (d.messageChain ?? []).map(next => "\n" + text(next, depth + 1)).join("");
    return [...program.getSyntacticDiagnostics(), ...program.getProgramDiagnostics(), ...program.getGlobalDiagnostics(), ...program.getSemanticDiagnostics()]
      .filter(d => d.fileName !== undefined && d.startPosition !== undefined)
      .map(d => `${d.fileName}:${d.startPosition!.line + 1}: ${text(d)}`);
  }

  private ask(later: () => void, now: () => void): void {
    if (!this.wanted) return now();
    later();
    throw new Unanswered();
  }

  private askTypes(nodes: ts.Node[]): void {
    const found: [ts.Node, NativeNode][] = [];
    for (const node of nodes) {
      const native = this.nativeNode(node);
      if (native) found.push([node, native]);
      else this.facts.set(node, this.factsOf(undefined));
    }
    if (found.length === 0) return;
    const types = this.project.checker.getTypeAtLocation(found.map(([, native]) => native));
    found.forEach(([node], i) => this.facts.set(node, this.factsOf(types[i])));
  }

  private askSymbols(nodes: ts.Identifier[]): void {
    const byFile = new Map<ts.SourceFile, ts.Identifier[]>();
    for (const node of nodes) {
      const file = node.getSourceFile();
      if (!byFile.has(file)) byFile.set(file, []);
      byFile.get(file)!.push(node);
    }
    for (const [file, group] of byFile) {
      const symbols = this.project.checker.getSymbolAtPosition(rooted(file.fileName), group.map(n => n.getStart(file)));
      group.forEach((node, i) => this.declarations.set(node, this.ownNode(symbols[i]?.valueDeclaration)));
    }
  }

  private askSignature(node: ts.CallExpression): void {
    const native = this.nativeNode(node);
    this.declarations.set(node, native && this.ownNode(this.project.checker.getResolvedSignature(native)?.declaration));
  }

  private factsOf(type: NativeType | undefined): TypeFacts {
    if (!type) return { strategy: DYNAMIC, isNumber: false, unknown: true };
    const { flags } = this.native;
    return {
      strategy: this.strategyOf(type),
      isNumber: (type.flags & flags.NumberLike) !== 0,
      unknown: (type.flags & (flags.Any | flags.Unknown | flags.BigIntLike)) !== 0,
    };
  }

  private strategyOf(type: NativeType): EmissionStrategy {
    const { flags } = this.native;
    if (type.flags & flags.NumberLike) return STATIC_NUMBER;
    if (type.flags & flags.StringLike) return STATIC_STRING;
    if (type.flags & flags.BooleanLike) return STATIC_BOOL;
    if (!(type.flags & flags.Union)) return DYNAMIC; // object, any, unknown, void
    // A union is only static if all its members are the same primitive
    let strategy = this.unions.get(type.id);
    if (!strategy) {
      const members = type.getTypes().map(member => this.strategyOf(member));
      strategy = members.length > 0 && members.every(m => m === members[0]) ? members[0] : DYNAMIC;
      this.unions.set(type.id, strategy);
    }
    return strategy;
  }

  /** The node of TypeScript 7's tree that stands for this one; none where the two parse differently, and the type is then unknown */
  private nativeNode(node: ts.Node): NativeNode | undefined {
    const file = rooted(node.getSourceFile().fileName);
    const kind = this.native.kinds[ts.SyntaxKind[node.kind]];
    const find = (parent: NativeNode): NativeNode | undefined => parent.forEachChild(child =>
      child.pos > node.pos || child.end < node.end ? undefined
        : child.kind === kind && child.pos === node.pos && child.end === node.end ? child : find(child));
    const root = this.project.program.getSourceFile(file);
    return root && find(root);
  }

  /** The node of our own tree behind a declaration; undefined if it is in a file that is not compiled */
  private ownNode(handle: NativeHandle | undefined): ts.Node | undefined {
    // Where file names ignore case, the path of a handle is in lower case
    const file = handle && (this.files.get(handle.path) ?? this.filesByLowerCase.get(handle.path));
    if (!file) return undefined;
    const { kind, pos, end } = handle.resolve();
    const find = (parent: ts.Node): ts.Node | undefined => ts.forEachChild(parent, child =>
      child.pos > pos || child.end < end ? undefined
        : this.native.kinds[ts.SyntaxKind[child.kind]] === kind && child.pos === pos && child.end === end ? child : find(child));
    return find(file);
  }
}
