/**
 * IL text emitter - generates .il source files for ilasm
 * Targets .NET 10 (System.Runtime / System.Console)
 */

export class ILAssembly {
  private assemblyName: string;
  private classes: ILClass[] = [];

  constructor(assemblyName: string) {
    this.assemblyName = assemblyName;
  }

  addClass(cls: ILClass): void {
    this.classes.push(cls);
  }

  emit(): string {
    const lines: string[] = [];

    // Assembly references
    lines.push(`.assembly extern System.Runtime`);
    lines.push(`{`);
    lines.push(`  .publickeytoken = (B0 3F 5F 7F 11 D5 0A 3A)`);
    lines.push(`}`);
    lines.push(``);
    lines.push(`.assembly extern System.Console`);
    lines.push(`{`);
    lines.push(`  .publickeytoken = (B0 3F 5F 7F 11 D5 0A 3A)`);
    lines.push(`}`);
    lines.push(``);

    // Assembly declaration
    lines.push(`.assembly ${this.assemblyName}`);
    lines.push(`{`);
    lines.push(`  .ver 1:0:0:0`);
    lines.push(`}`);
    lines.push(``);
    lines.push(`.module ${this.assemblyName}.dll`);
    lines.push(``);

    // Classes
    for (const cls of this.classes) {
      lines.push(cls.emit());
    }

    return lines.join("\n");
  }
}

export class ILClass {
  private name: string;
  private namespace: string;
  private methods: ILMethod[] = [];

  constructor(name: string, namespace: string = "") {
    this.name = name;
    this.namespace = namespace;
  }

  addMethod(method: ILMethod): void {
    this.methods.push(method);
  }

  emit(): string {
    const lines: string[] = [];
    const fullName = this.namespace ? `${this.namespace}.${this.name}` : this.name;

    lines.push(`.class public auto ansi beforefieldinit ${fullName}`);
    lines.push(`  extends [System.Runtime]System.Object`);
    lines.push(`{`);

    for (const method of this.methods) {
      lines.push(method.emit("  "));
    }

    lines.push(`}`);
    return lines.join("\n");
  }
}

export class ILMethod {
  private name: string;
  private isStatic: boolean;
  private isEntryPoint: boolean;
  private returnType: string;
  private params: string;
  private instructions: ILInstruction[] = [];
  private maxStack: number = 8;
  private locals: string[] = [];

  constructor(
    name: string,
    options: {
      isStatic?: boolean;
      isEntryPoint?: boolean;
      returnType?: string;
      params?: string;
    } = {}
  ) {
    this.name = name;
    this.isStatic = options.isStatic ?? true;
    this.isEntryPoint = options.isEntryPoint ?? false;
    this.returnType = options.returnType ?? "void";
    this.params = options.params ?? "";
  }

  addInstruction(instruction: ILInstruction): void {
    this.instructions.push(instruction);
  }

  addLocal(type: string): number {
    this.locals.push(type);
    return this.locals.length - 1;
  }

  setMaxStack(n: number): void {
    this.maxStack = n;
  }

  emit(indent: string = ""): string {
    const lines: string[] = [];
    const staticKw = this.isStatic ? "static " : "";

    lines.push(
      `${indent}.method public hidebysig ${staticKw}${this.returnType} ${this.name}(${this.params}) cil managed`
    );
    lines.push(`${indent}{`);

    if (this.isEntryPoint) {
      lines.push(`${indent}  .entrypoint`);
    }
    lines.push(`${indent}  .maxstack ${this.maxStack}`);

    if (this.locals.length > 0) {
      const localDecls = this.locals
        .map((t, i) => `${t} V_${i}`)
        .join(", ");
      lines.push(`${indent}  .locals init (${localDecls})`);
    }

    lines.push(``);

    for (const instr of this.instructions) {
      lines.push(`${indent}  ${instr.emit()}`);
    }

    lines.push(`${indent}}`);
    return lines.join("\n");
  }
}

export class ILInstruction {
  private opcode: string;
  private operand: string;

  constructor(opcode: string, operand: string = "") {
    this.opcode = opcode;
    this.operand = operand;
  }

  emit(): string {
    if (this.operand) {
      return `${this.opcode} ${this.operand}`;
    }
    return this.opcode;
  }
}

// Helper factory functions for common instructions
export const IL = {
  ldstr(value: string): ILInstruction {
    // Escape the string for IL
    const escaped = value
      .replace(/\\/g, "\\\\")
      .replace(/"/g, '\\"')
      .replace(/\n/g, "\\n")
      .replace(/\r/g, "\\r")
      .replace(/\t/g, "\\t");
    return new ILInstruction("ldstr", `"${escaped}"`);
  },

  ldcI4(value: number): ILInstruction {
    if (value >= 0 && value <= 8) {
      return new ILInstruction(`ldc.i4.${value}`);
    }
    if (value === -1) {
      return new ILInstruction("ldc.i4.m1");
    }
    if (value >= -128 && value <= 127) {
      return new ILInstruction("ldc.i4.s", value.toString());
    }
    return new ILInstruction("ldc.i4", value.toString());
  },

  ldcR8(value: number): ILInstruction {
    return new ILInstruction("ldc.r8", value.toString());
  },

  call(returnType: string, target: string, params: string): ILInstruction {
    return new ILInstruction("call", `${returnType} ${target}(${params})`);
  },

  callvirt(
    returnType: string,
    target: string,
    params: string
  ): ILInstruction {
    return new ILInstruction("callvirt", `${returnType} ${target}(${params})`);
  },

  ret(): ILInstruction {
    return new ILInstruction("ret");
  },

  pop(): ILInstruction {
    return new ILInstruction("pop");
  },

  dup(): ILInstruction {
    return new ILInstruction("dup");
  },

  nop(): ILInstruction {
    return new ILInstruction("nop");
  },

  ldloc(index: number): ILInstruction {
    if (index <= 3) return new ILInstruction(`ldloc.${index}`);
    return new ILInstruction("ldloc", index.toString());
  },

  stloc(index: number): ILInstruction {
    if (index <= 3) return new ILInstruction(`stloc.${index}`);
    return new ILInstruction("stloc", index.toString());
  },

  ldarg(index: number): ILInstruction {
    if (index <= 3) return new ILInstruction(`ldarg.${index}`);
    return new ILInstruction("ldarg", index.toString());
  },

  add(): ILInstruction {
    return new ILInstruction("add");
  },
  sub(): ILInstruction {
    return new ILInstruction("sub");
  },
  mul(): ILInstruction {
    return new ILInstruction("mul");
  },
  div(): ILInstruction {
    return new ILInstruction("div");
  },

  newobj(target: string, params: string): ILInstruction {
    return new ILInstruction("newobj", `instance void ${target}(${params})`);
  },

  box(type: string): ILInstruction {
    return new ILInstruction("box", type);
  },

  label(name: string): ILInstruction {
    return new ILInstruction(`${name}:`);
  },

  br(label: string): ILInstruction {
    return new ILInstruction("br", label);
  },

  brfalse(label: string): ILInstruction {
    return new ILInstruction("brfalse", label);
  },

  brtrue(label: string): ILInstruction {
    return new ILInstruction("brtrue", label);
  },

  ceq(): ILInstruction {
    return new ILInstruction("ceq");
  },

  cgt(): ILInstruction {
    return new ILInstruction("cgt");
  },

  clt(): ILInstruction {
    return new ILInstruction("clt");
  },
};
