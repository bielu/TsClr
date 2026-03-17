namespace TsClr.Runtime;

/// <summary>
/// JavaScript Symbol primitive type.
/// Spec reference: 02-type-system.md, 08-standard-library.md §3.6
/// </summary>
public class JSSymbol : JSValue
{
    private static long _nextId;
    private readonly long _id;
    public string? Description { get; }
    public long SymbolId => _id;

    public JSSymbol(string? description = null)
    {
        _id = System.Threading.Interlocked.Increment(ref _nextId);
        Description = description;
    }

    public override JSType Type => JSType.Symbol;
    public override bool ToBoolean() => true;
    public override double ToNumber() => throw new JSTypeError("Cannot convert a Symbol value to a number");
    public override string ToStringJS() => Description != null ? $"Symbol({Description})" : "Symbol()";

    // Well-known symbols
    public static readonly JSSymbol Iterator = new("Symbol.iterator");
    public static readonly JSSymbol AsyncIterator = new("Symbol.asyncIterator");
    public static readonly JSSymbol HasInstance = new("Symbol.hasInstance");
    public static new readonly JSSymbol ToPrimitive = new("Symbol.toPrimitive");
    public static readonly JSSymbol ToStringTag = new("Symbol.toStringTag");
    public static readonly JSSymbol Dispose = new("Symbol.dispose");
    public static readonly JSSymbol AsyncDispose = new("Symbol.asyncDispose");

    // Global registry
    private static readonly Dictionary<string, JSSymbol> _registry = new();

    public static JSSymbol For(string key)
    {
        if (!_registry.TryGetValue(key, out var sym))
        {
            sym = new JSSymbol(key);
            _registry[key] = sym;
        }
        return sym;
    }

    public static JSValue? KeyFor(JSSymbol sym)
    {
        foreach (var kv in _registry)
            if (ReferenceEquals(kv.Value, sym))
                return new JSString(kv.Key);
        return Undefined;
    }
}
