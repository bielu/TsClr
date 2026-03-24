namespace TsClr.Runtime.CilBinding;

/// <summary>
/// JavaScript Symbol primitive type.
/// No longer extends JSValue — wrapped via JSValue.FromSymbol().
/// </summary>
public class JSSymbol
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

    public bool ToBoolean() => true;
    public double ToNumber() => throw new JSTypeError("Cannot convert a Symbol value to a number");
    public string ToStringJS() => Description != null ? $"Symbol({Description})" : "Symbol()";

    // Well-known symbols
    public static readonly JSSymbol Iterator = new("Symbol.iterator");
    public static readonly JSSymbol AsyncIterator = new("Symbol.asyncIterator");
    public static readonly JSSymbol HasInstance = new("Symbol.hasInstance");
    public static readonly JSSymbol ToPrimitive = new("Symbol.toPrimitive");
    public static readonly JSSymbol ToStringTag = new("Symbol.toStringTag");
    public static readonly JSSymbol Dispose = new("Symbol.dispose");
    public static readonly JSSymbol AsyncDispose = new("Symbol.asyncDispose");

    // ID-based lookup for well-known symbols (used by getOwnPropertySymbols)
    private static readonly Dictionary<long, JSSymbol> _wellKnown = new()
    {
        [Iterator.SymbolId] = Iterator,
        [AsyncIterator.SymbolId] = AsyncIterator,
        [HasInstance.SymbolId] = HasInstance,
        [ToPrimitive.SymbolId] = ToPrimitive,
        [ToStringTag.SymbolId] = ToStringTag,
        [Dispose.SymbolId] = Dispose,
        [AsyncDispose.SymbolId] = AsyncDispose,
    };

    /// <summary>Look up a symbol by its numeric ID. Returns null if not a well-known or registered symbol.</summary>
    public static JSSymbol? GetById(long id)
    {
        if (_wellKnown.TryGetValue(id, out var sym)) return sym;
        foreach (var kv in _registry)
            if (kv.Value.SymbolId == id) return kv.Value;
        return null;
    }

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

    public static JSValue KeyFor(JSSymbol sym)
    {
        foreach (var kv in _registry)
            if (ReferenceEquals(kv.Value, sym))
                return JSValue.FromString(kv.Key);
        return JSValue.Undefined;
    }
}
