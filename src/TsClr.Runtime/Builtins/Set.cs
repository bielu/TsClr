using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;

namespace TsClr.Runtime.Builtins;

/// <summary>
///   const s = new Set([]);
///   s.add("value");
///   s.has("value")  // true
/// </summary>
[JSExport("Set")]
public class Set : JSObject
{
    private readonly HashSet<JSValue> _store = new(JSValueEqualityComparer.Instance);

    public Set(JSValue[] args)
    {
        // new Set(iterable) — add all elements from the iterable
        if (args.Length > 0 && !args[0].IsNullOrUndefined)
        {
            if (args[0].AsArray() is { } arr)
            {
                for (int i = 0; i < arr.ArrayLength; i++)
                    _store.Add(arr.GetIndex(i));
            }
            else if (args[0].Type == JSType.Object)
            {
                // Try iterator protocol
                try
                {
                    var iter = Operations.JSRuntime.GetIterator(args[0]);
                    while (true)
                    {
                        var next = iter.Call(JSValue.Undefined, []);
                        if (CilBinding.JSValue.ToBool(next.TsClrGet("done"))) break;
                        _store.Add(next.TsClrGet("value"));
                    }
                }
                catch { }
            }
        }
    }

    public int Size => _store.Count;

    public Set Add(JSValue[] args)
    {
        var val = args.Length > 0 ? args[0] : JSValue.Undefined;
        _store.Add(val);
        return this;
    }

    public bool Has(JSValue[] args)
    {
        var val = args.Length > 0 ? args[0] : JSValue.Undefined;
        return _store.Contains(val);
    }

    [JSExport("delete")]
    public bool Remove(JSValue[] args)
    {
        var val = args.Length > 0 ? args[0] : JSValue.Undefined;
        return _store.Remove(val);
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
        foreach (var val in _store)
            callback.Call(JSValue.Undefined, [val, val, thisWrapped]);
        return JSValue.Undefined;
    }

    public JSObject Entries(JSValue[] args)
    {
        var realm = Realm.Current;
        var items = _store.ToList();
        return IteratorHelpers.CreateIterator(realm, items, v =>
        {
            var pair = realm.CreateArray();
            pair.Push(v);
            pair.Push(v);
            return pair;
        });
    }

    public JSObject Keys(JSValue[] args)
    {
        var realm = Realm.Current;
        var items = _store.ToList();
        return IteratorHelpers.CreateIterator(realm, items, v => v);
    }

    public JSObject Values(JSValue[] args)
    {
        var realm = Realm.Current;
        var items = _store.ToList();
        return IteratorHelpers.CreateIterator(realm, items, v => v);
    }

    public Set Union(JSValue[] args)
    {
        var other = GetOtherStore(args);
        var result = new Set([]);
        foreach (var v in _store) result._store.Add(v);
        foreach (var v in other) result._store.Add(v);
        return result;
    }

    public Set Intersection(JSValue[] args)
    {
        var other = GetOtherStore(args);
        var result = new Set([]);
        foreach (var v in _store)
            if (other.Contains(v)) result._store.Add(v);
        return result;
    }

    public Set Difference(JSValue[] args)
    {
        var other = GetOtherStore(args);
        var result = new Set([]);
        foreach (var v in _store)
            if (!other.Contains(v)) result._store.Add(v);
        return result;
    }

    public Set SymmetricDifference(JSValue[] args)
    {
        var other = GetOtherStore(args);
        var result = new Set([]);
        foreach (var v in _store)
            if (!other.Contains(v)) result._store.Add(v);
        foreach (var v in other)
            if (!_store.Contains(v)) result._store.Add(v);
        return result;
    }

    public bool IsSubsetOf(JSValue[] args)
    {
        var other = GetOtherStore(args);
        foreach (var v in _store)
            if (!other.Contains(v)) return false;
        return true;
    }

    public bool IsSupersetOf(JSValue[] args)
    {
        var other = GetOtherStore(args);
        foreach (var v in other)
            if (!_store.Contains(v)) return false;
        return true;
    }

    public bool IsDisjointFrom(JSValue[] args)
    {
        var other = GetOtherStore(args);
        foreach (var v in _store)
            if (other.Contains(v)) return false;
        return true;
    }

    [JSIgnore]
    public HashSet<JSValue> GetStore() => _store;

    private static HashSet<JSValue> GetOtherStore(JSValue[] args)
    {
        if (args.Length == 0) return new HashSet<JSValue>(JSValueEqualityComparer.Instance);
        var arg = args[0];
        if (arg.Type == JSType.Object && arg.AsObject() is JSObject obj)
        {
            var backing = obj.GetInternalSlot<object>("[[Backing]]");
            if (backing is Set sb) return sb._store;
        }
        return new HashSet<JSValue>(JSValueEqualityComparer.Instance);
    }
}
