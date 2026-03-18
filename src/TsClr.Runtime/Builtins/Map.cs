using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;

namespace TsClr.Runtime.Builtins;

/// <summary>
///   const m = new Map();
///   m.set("key", "value");
///   m.get("key")  // "value"
/// </summary>
[JSExport("Map")]
public class Map
{
    private readonly Dictionary<string, JSValue> _store = new();

    public int Size => _store.Count;

    public JSValue Get(JSValue[] args)
    {
        var key = args.Length > 0 ? args[0].ToStringJS() : "undefined";
        return _store.TryGetValue(key, out var val) ? val : JSValue.Undefined;
    }

    public Map Set(JSValue[] args)
    {
        var key = args.Length > 0 ? args[0].ToStringJS() : "undefined";
        var value = args.Length > 1 ? args[1] : JSValue.Undefined;
        _store[key] = value;
        return this;
    }

    public bool Has(JSValue[] args)
    {
        var key = args.Length > 0 ? args[0].ToStringJS() : "undefined";
        return _store.ContainsKey(key);
    }

    [JSExport("delete")]
    public bool Remove(JSValue[] args)
    {
        var key = args.Length > 0 ? args[0].ToStringJS() : "undefined";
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
        var thisWrapped = JSBindingRegistry.Wrap(Realm.Current, this);
        foreach (var kv in _store)
            callback.Call(JSValue.Undefined, [kv.Value, new JSString(kv.Key), thisWrapped]);
        return JSValue.Undefined;
    }

    public JSObject Entries(JSValue[] args)
    {
        var realm = Realm.Current;
        var entries = _store.ToList();
        return IteratorHelpers.CreateIterator(realm, entries, kv =>
        {
            var pair = realm.CreateArray();
            pair.Push(new JSString(kv.Key));
            pair.Push(kv.Value);
            return pair;
        });
    }

    public JSObject Keys(JSValue[] args)
    {
        var realm = Realm.Current;
        var entries = _store.ToList();
        return IteratorHelpers.CreateIterator(realm, entries, kv => new JSString(kv.Key));
    }

    public JSObject Values(JSValue[] args)
    {
        var realm = Realm.Current;
        var entries = _store.ToList();
        return IteratorHelpers.CreateIterator(realm, entries, kv => kv.Value);
    }

    public static JSValue GroupBy(JSValue[] args)
    {
        var iterable = args.Length > 0 ? args[0] : JSValue.Undefined;
        var keyFn = args.Length > 1 ? args[1] : JSValue.Undefined;
        var mapBinding = new Map();

        if (iterable.Type == JSType.Object && iterable.AsObject() is JSArray arr)
        {
            for (int i = 0; i < arr.ArrayLength; i++)
            {
                var elem = arr.GetIndex(i);
                var key = keyFn.Call(JSValue.Undefined, [elem, JSNumber.Create(i)]).ToStringJS();
                if (!mapBinding._store.TryGetValue(key, out var group))
                {
                    group = Realm.Current.CreateArray();
                    mapBinding._store[key] = group;
                }
                ((JSArray)group.AsObject()).Push(elem);
            }
        }

        return JSBindingRegistry.Wrap(Realm.Current, mapBinding);
    }
}
