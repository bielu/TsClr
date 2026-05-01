# CLR Interop — Accessing .NET from TypeScript

TsClr lets you import .NET types directly from TypeScript using `clr:` import specifiers. No wrapper code, no bindings, no ceremony — just import and use.

## Quick Start

```typescript
import { DateTime, TimeSpan } from 'clr:System';
import { File, Directory, Path } from 'clr:System.IO';
import HttpClient from 'clr:System.Net.Http/HttpClient';

// Use .NET types like regular TypeScript objects
const now = DateTime.Now;
console.log(now.ToString("yyyy-MM-dd HH:mm:ss"));

const files = Directory.GetFiles("/tmp");
for (const f of files) {
  console.log(Path.GetFileName(f));
}
```

## Import Syntax

There are two forms:

### Namespace import — import multiple types from a namespace

```typescript
import { DateTime, Guid, TimeSpan } from 'clr:System';
import { File, Directory, Path } from 'clr:System.IO';
import { List, Dictionary } from 'clr:System.Collections.Generic';
import { Regex, Match } from 'clr:System.Text.RegularExpressions';
import { JsonSerializer } from 'clr:System.Text.Json';
```

Each named import resolves to the .NET type `Namespace.TypeName` (e.g., `System.DateTime`, `System.IO.File`).

### Type import — import a single type by fully qualified path

```typescript
import HttpClient from 'clr:System.Net.Http/HttpClient';
import StringBuilder from 'clr:System.Text/StringBuilder';
```

The default import resolves to `Namespace.TypeName` where the part after `/` is the type name.

### Namespace wildcard — import an entire namespace as an object

```typescript
import * as IO from 'clr:System.IO';

IO.File.WriteAllText("/tmp/hello.txt", "Hello from TsClr!");
const exists = IO.File.Exists("/tmp/hello.txt");
```

## How Types Map to JavaScript

| .NET Concept | JavaScript Equivalent |
|---|---|
| Static method | Function on the namespace/type object |
| Static property | Getter/setter on the namespace/type object |
| Constructor (`new Type(...)`) | `new Type(...)` — calls the .NET constructor |
| Instance method | Method on the constructed object |
| Instance property | Property on the constructed object |
| `string` return | JavaScript string |
| `int`, `double`, `float` | JavaScript number |
| `bool` | JavaScript boolean |
| `null` | JavaScript null |
| `void` | JavaScript undefined |
| Enum values | Numbers (or accessed as `EnumType.ValueName`) |

## Type Marshalling

Values are automatically marshalled between JavaScript and .NET:

```typescript
import { File } from 'clr:System.IO';
import { Convert } from 'clr:System';

// JS string → .NET string (automatic)
File.WriteAllText("/tmp/test.txt", "hello");

// .NET string → JS string (automatic)
const content: string = File.ReadAllText("/tmp/test.txt");

// JS number → .NET int/double (automatic)
const hex = Convert.ToString(255, 16);  // "ff"

// .NET bool → JS boolean (automatic)
const exists: boolean = File.Exists("/tmp/test.txt");
```

## Assembly References

By default, `clr:` imports resolve types from the standard .NET runtime assemblies (System.Runtime, System.Collections, etc.) which are always available.

For types in other assemblies, add an `assemblyReferences` map to your `package.json`:

```json
{
  "name": "my-app",
  "tsclr": {
    "assemblyReferences": {
      "System.Net.Http": "System.Net.Http.dll",
      "System.Text.Json": "System.Text.Json.dll",
      "MyCompany.MyLib": "./lib/MyCompany.MyLib.dll"
    }
  }
}
```

The key is the namespace prefix, the value is the DLL path (resolved relative to the project directory, or from the .NET shared framework).

Common assemblies that are always available (no config needed):
- `System` (System.Runtime.dll)
- `System.IO` (System.Runtime.dll)
- `System.Collections.Generic` (System.Collections.dll)
- `System.Text` (System.Runtime.dll)
- `System.Linq` (System.Linq.dll)
- `System.Console` (System.Console.dll)

## Examples

### File I/O

```typescript
import { File, Directory, Path } from 'clr:System.IO';

// Write a file
File.WriteAllText("output.txt", "Hello from TypeScript on .NET!");

// Read it back
const content = File.ReadAllText("output.txt");
console.log(content);

// List directory
const files = Directory.GetFiles(".");
for (const f of files) {
  console.log(Path.GetFileName(f));
}
```

### JSON Serialization

```typescript
import { JsonSerializer } from 'clr:System.Text.Json';

const data = { name: "TsClr", version: 1 };
const json = JsonSerializer.Serialize(data);
console.log(json);  // {"name":"TsClr","version":1}
```

### GUID Generation

```typescript
import { Guid } from 'clr:System';

const id = Guid.NewGuid();
console.log(id.ToString());  // e.g., "3f2504e0-4f89-11d3-9a0c-0305e82c3301"
```

### Environment Access

```typescript
import { Environment } from 'clr:System';

console.log("OS:", Environment.OSVersion.ToString());
console.log("Machine:", Environment.MachineName);
console.log(".NET:", Environment.Version.ToString());
console.log("Processors:", Environment.ProcessorCount);
```

### Collections

```typescript
import { List } from 'clr:System.Collections.Generic';

const list = new List();
list.Add("hello");
list.Add("world");
console.log(list.Count);      // 2
console.log(list.get_Item(0)); // "hello"
```

## Limitations

- **Generics**: Generic type parameters are not currently supported in import specifiers. Use non-generic equivalents or raw `List`/`Dictionary` (resolved as `List<object>`).
- **Overload resolution**: When a .NET type has overloaded methods, TsClr selects the best match based on argument count and types. Ambiguous calls may need explicit casting.
- **ref/out parameters**: Not currently supported. Use alternative APIs that return values directly.
- **Events**: .NET events are not yet exposed. Use polling or callback patterns instead.
- **Extension methods**: Not automatically discovered. Call them as static methods on the defining class.
