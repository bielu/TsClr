# Emitter Architecture

The CIL emitter converts TsClr-IR to `.il` text for ilasm.

## Design

The emitter uses **composition** — each logical responsibility is a focused handler
class that receives shared state. The orchestrator (`CILEmitter`) wires them together.

```
CILEmitter (orchestrator)
│
├── AssemblyWriter      — assembly headers, entry point, module class scaffolding
├── FunctionWriter      — function body setup, params, closures, $fast variants
├── StatementWriter     — control flow: if, while, for, switch, try/catch, var decls
├── ExpressionWriter    — literals, operators, calls, property access, objects, arrays
└── TypeOptimizer       — static/dynamic path, boxing/unboxing, typed locals, pure-numeric
```

All writers share an `EmitState` containing: ILWriter, locals, closures, module vars,
flags, and boundary conversion helpers.

## Files

| File | Responsibility |
|------|---------------|
| `emitter.ts` | Orchestrator — creates state, delegates to writers |
| `constants.ts` | CIL type reference constants |
| `il-writer.ts` | Low-level .il text builder + name sanitization |

## Status

Currently `emitter.ts` is monolithic (~2650 lines). The composition pattern is
documented here for incremental extraction. Each writer will be extracted as a
separate class when the method group is stable enough to move safely.
