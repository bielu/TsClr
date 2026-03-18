using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;
using TsClr.Runtime.Globals;

namespace TsClr.Runtime.WebApis;

/// <summary>
///   const fd = new FormData();
///   fd.append("key", "value");
///   fd.get("key")  // "value"
/// </summary>
[JSExport("FormData")]
public class FormData
{
    private readonly List<(string key, JSValue value)> _entries = new();

    public void Append(string key, JSValue value) => _entries.Add((key, value));

    public void Set(string key, JSValue value)
    {
        _entries.RemoveAll(e => e.key == key);
        _entries.Add((key, value));
    }

    public JSValue Get(string key)
    {
        var entry = _entries.FirstOrDefault(e => e.key == key);
        return entry.key != null ? entry.value : JSValue.Null;
    }

    public JSValue GetAll(string key)
    {
        var result = Realm.Current.CreateArray();
        foreach (var e in _entries.Where(e => e.key == key)) result.Push(e.value);
        return JSValue.FromObject(result);
    }

    public bool Has(string key) => _entries.Any(e => e.key == key);

    [JSExport("delete")]
    public void Remove(string key) => _entries.RemoveAll(e => e.key == key);

    public JSValue Entries()
    {
        var result = Realm.Current.CreateArray();
        foreach (var e in _entries)
        {
            var pair = Realm.Current.CreateArray();
            pair.Push(JSValue.FromString(e.key));
            pair.Push(e.value);
            result.Push(JSValue.FromObject(pair));
        }
        return JSValue.FromObject(result);
    }

    public JSValue Keys()
    {
        var result = Realm.Current.CreateArray();
        foreach (var e in _entries) result.Push(JSValue.FromString(e.key));
        return JSValue.FromObject(result);
    }

    public JSValue Values()
    {
        var result = Realm.Current.CreateArray();
        foreach (var e in _entries) result.Push(e.value);
        return JSValue.FromObject(result);
    }

    public void ForEach(JSValue callback)
    {
        var self = JSBindingRegistry.Wrap(Realm.Current, this);
        foreach (var e in _entries)
            callback.Call(JSValue.Undefined, [e.value, JSValue.FromString(e.key), self]);
    }
}
