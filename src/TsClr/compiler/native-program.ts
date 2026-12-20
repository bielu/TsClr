/** A program of TypeScript 7: the trees of its files, and the types the lowering asks for (see syntax.ts) */

import * as path from "node:path";
import { createFileSystemLayer } from "typescript/fs";
import type { Diagnostic, Project, Snapshot, Type, UnionType } from "typescript/sync";
import { TypeFlags } from "typescript/sync";
import * as ts from "../syntax";
import type { EmissionStrategy } from "../ir/nodes";
import { DYNAMIC, STATIC_BOOL, STATIC_NUMBER, STATIC_STRING } from "../ir/nodes";
import { TypeAnalyzer, type TypeFacts, type TypeSource } from "../lowering/type-analyzer";

const rooted = (file: string): string => path.resolve(file).split(path.sep).join("/");

/** Thrown while questions are collected, where the next question depends on an answer that is not there yet */
class Unanswered extends Error {}

export class NativeProgram implements TypeSource {
  /** By the name that was given for each */
  readonly files = new Map<string, ts.SourceFile>();
  private readonly snapshot: Snapshot;
  private readonly project: Project;
  private readonly facts = new Map<ts.Node, TypeFacts>();
  private readonly declarations = new Map<ts.Node, ts.Node | undefined>();
  private readonly unions = new Map<number, EmissionStrategy>();
  /** While collecting: what to ask next. Each question is a message to another process, so they are sent together */
  private wanted: { types: Set<ts.Node>; symbols: Set<ts.Identifier>; calls: Set<ts.CallExpression> } | undefined;

  /** The texts are what is compiled, also where they differ from the files on disk */
  constructor(texts: ReadonlyMap<string, string>, options: { strict: boolean }) {
    const entries = [...texts].map(([name, text]) => [rooted(name), text] as const);
    this.snapshot = ts.nativeApi().createSnapshot({
      fileSystem: createFileSystemLayer(entries),
      createPrograms: [{
        rootFiles: entries.map(([name]) => name),
        compilerOptions: {
          target: ts.ScriptTarget.Latest, module: 99 /* ESNext */, moduleResolution: 100 /* Bundler */,
          strict: options.strict,
          // Without it TypeScript collapses number | null to number, and a nullable value is then emitted as a double (null read as 0)
          strictNullChecks: true,
          noUncheckedIndexedAccess: true, // past the end of an array is undefined, not a number
          // Only with this option does it follow what is assigned to `let x` and `let x = []` in JavaScript
          noImplicitAny: true,
          noEmit: true, skipLibCheck: true, allowJs: true,
          types: ["*"], // every installed @types package
        },
      }],
    });
    this.project = this.snapshot.getProjects()[0];
    ts.keepByteOrderMarks(this.project.program);
    for (const name of texts.keys()) {
      const file = this.project.program.getSourceFile(rooted(name));
      if (file) this.files.set(name, file);
    }
  }

  dispose(): void { this.snapshot.dispose(); }

  /** Asks for everything the lowering of the files will need */
  collect(): void {
    const names: ts.Identifier[] = [];
    const visit = (node: ts.Node): void => {
      if ((ts.isVariableDeclaration(node) || ts.isParameter(node)) && ts.isIdentifier(node.name)) names.push(node.name);
      node.forEachChild(visit);
    };
    for (const file of this.files.values()) visit(file);
    this.askTypes(names);

    // Whether a number may be a BigInt follows its initializer, and the answer gives the next question
    for (let open = names.filter(name => this.facts.get(name)!.strategy === STATIC_NUMBER); open.length > 0;) {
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
    const text = (d: Diagnostic, depth = 0): string =>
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
    if (nodes.length === 0) return;
    const types = this.project.checker.getTypeAtLocation(nodes);
    nodes.forEach((node, i) => this.facts.set(node, this.factsOf(types[i])));
  }

  private askSymbols(nodes: ts.Identifier[]): void {
    if (nodes.length === 0) return;
    const symbols = this.project.checker.getSymbolAtLocation(nodes);
    nodes.forEach((node, i) => this.declarations.set(node, symbols[i]?.valueDeclaration?.resolve(this.project)));
  }

  private askSignature(node: ts.CallExpression): void {
    this.declarations.set(node, this.project.checker.getResolvedSignature(node)?.declaration?.resolve(this.project));
  }

  private factsOf(type: Type): TypeFacts {
    return {
      strategy: this.strategyOf(type),
      isNumber: (type.flags & TypeFlags.NumberLike) !== 0,
      unknown: (type.flags & (TypeFlags.Any | TypeFlags.Unknown | TypeFlags.BigIntLike)) !== 0,
    };
  }

  private strategyOf(type: Type): EmissionStrategy {
    if (type.flags & TypeFlags.NumberLike) return STATIC_NUMBER;
    if (type.flags & TypeFlags.StringLike) return STATIC_STRING;
    if (type.flags & TypeFlags.BooleanLike) return STATIC_BOOL;
    if (!(type.flags & TypeFlags.Union)) return DYNAMIC; // object, any, unknown, void
    // A union is only static if all its members are the same primitive
    let strategy = this.unions.get(type.id);
    if (!strategy) {
      const members = (type as UnionType).getTypes().map(member => this.strategyOf(member));
      strategy = members.length > 0 && members.every(m => m === members[0]) ? members[0] : DYNAMIC;
      this.unions.set(type.id, strategy);
    }
    return strategy;
  }
}
