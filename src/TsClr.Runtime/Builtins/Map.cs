using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;

namespace TsClr.Runtime.Builtins;

/// <summary>
///   const m = new Map();
///   m.set("key", "value");
///   m.get("key")  // "value"
/// </summary>
[JSExport("Map")]
public class Map : JSObject
{
    private readonly Dictionary<JSValue, JSValue> _store = new(JSValueEqualityComparer.Instance);

    public Map(JSValue[] args)
    {
        // new Map(iterable) — iterable of [key, value] pairs
        if (args.Length > 0 && !args[0].IsNullOrUndefined && args[0].AsArray() is { } arr)
        {
            for (int i = 0; i < arr.ArrayLength; i++)
            {
                var pair = arr.GetIndex(i);
                if (pair.AsArray() is { } pairArr && pairArr.ArrayLength >= 2)
                    _store[pairArr.GetIndex(0)] = pairArr.GetIndex(1);
            }
        }
    }

    public int Size => _store.Count;

    public JSValue Get(JSValue[] args)
    {
        var key = args.Length > 0 ? args[0] : JSValue.Undefined;
        return _store.TryGetValue(key, out var val) ? val : JSValue.Undefined;
    }

    public Map Set(JSValue[] args)
    {
        var key = args.Length > 0 ? args[0] : JSValue.Undefined;
        var value = args.Length > 1 ? args[1] : JSValue.Undefined;
        _store[key] = value;
        return this;
    }

    public bool Has(JSValue[] args)
    {
        var key = args.Length > 0 ? args[0] : JSValue.Undefined;
        return _store.ContainsKey(key);
    }

    [JSExport("delete")]
    public bool Remove(JSValue[] args)
    {
        var key = args.Length > 0 ? args[0] : JSValue.Undefined;
        return _store.Remove(key);
    }

    public JSValue Clear(JSValue[] args)
    {
        _store.Clear();
        return JSValue.Undefined;
    }

    public JSValue ForEach(JSValue[] args)
    {
        var callback = args.Length > 0 ? args[0] : JSValue.Undefined;
        var thisWrapped = JSValue.FromObject(this);
        foreach (var kv in _store)
            callback.Call(JSValue.Undefined, [kv.Value, kv.Key, thisWrapped]);
        return JSValue.Undefined;
    }

    public JSObject Entries(JSValue[] args)
    {
        var realm = Realm.Current;
        var entries = _store.ToList();
        return IteratorHelpers.CreateIterator(realm, entries, kv =>
        {
            var pair = realm.CreateArray();
            pair.Push(kv.Key);
            pair.Push(kv.Value);
            return pair;
        });
    }

    public JSObject Keys(JSValue[] args)
    {
        var realm = Realm.Current;
        var entries = _store.ToList();
        return IteratorHelpers.CreateIterator(realm, entries, kv => kv.Key);
    }

    public JSObject Values(JSValue[] args)
    {
        var realm = Realm.Current;
        var entries = _store.ToList();
        return IteratorHelpers.CreateIterator(realm, entries, kv => kv.Value);
    }

    /// <summary>TS6/ES2025: Map.prototype.getOrInsert(key, defaultValue)</summary>
    public JSValue GetOrInsert(JSValue[] args)
    {
        var key = args.Length > 0 ? args[0] : JSValue.Undefined;
        var defaultValue = args.Length > 1 ? args[1] : JSValue.Undefined;
        if (_store.TryGetValue(key, out var val)) return val;
        _store[key] = defaultValue;
        return defaultValue;
    }

    /// <summary>TS6/ES2025: Map.prototype.getOrInsertComputed(key, callbackFn)</summary>
    public JSValue GetOrInsertComputed(JSValue[] args)
    {
        var key = args.Length > 0 ? args[0] : JSValue.Undefined;
        var callbackFn = args.Length > 1 ? args[1] : JSValue.Undefined;
        if (_store.TryGetValue(key, out var val)) return val;
        var computed = callbackFn.Call(JSValue.Undefined, [key]);
        _store[key] = computed;
        return computed;
    }

    public static JSValue GroupBy(JSValue[] args)
    {
        var iterable = args.Length > 0 ? args[0] : JSValue.Undefined;
        var keyFn = args.Length > 1 ? args[1] : JSValue.Undefined;
        var mapBinding = new Map([]);

        if (iterable.AsArray() is { } arr)
        {
            for (int i = 0; i < arr.ArrayLength; i++)
            {
                var elem = arr.GetIndex(i);
                var key = keyFn.Call(JSValue.Undefined, [elem, JSNumber.Create(i)]);
                if (!mapBinding._store.TryGetValue(key, out var group))
                {
                    group = Realm.Current.CreateArray();
                    mapBinding._store[key] = group;
                }
                ((JSArray)group.AsObject()).Push(elem);
            }
        }

        return JSValue.FromObject(mapBinding);
    }
}
