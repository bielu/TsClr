using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Globals;
using Math = System.Math;

namespace TsClr.Runtime.WebApis;

/// <summary>
/// URL Web API — wraps System.Uri.
/// </summary>
[JSExport("URL")]
public class UrlBinding
{
    private Uri _uri;

    public UrlBinding(JSValue[] args)
    {
        var urlStr = args.Length > 0 ? args[0].ToStringJS() : "";
        var baseStr = args.Length > 1 && !args[1].IsNullOrUndefined ? args[1].ToStringJS() : null;

        try
        {
            _uri = baseStr != null ? new Uri(new Uri(baseStr), urlStr) : new Uri(urlStr);
        }
        catch
        {
            throw new JSTypeError($"Invalid URL: {urlStr}");
        }
    }

    public string Href => _uri.ToString();
    public string Protocol => _uri.Scheme + ":";
    public string Host => _uri.IsDefaultPort ? _uri.Host : $"{_uri.Host}:{_uri.Port}";
    public string Hostname => _uri.Host;
    public string Port => _uri.IsDefaultPort ? "" : _uri.Port.ToString();
    public string Pathname => _uri.AbsolutePath;
    public string Search => _uri.Query;
    public string Hash => _uri.Fragment;
    public string Origin => $"{_uri.Scheme}://{(_uri.IsDefaultPort ? _uri.Host : $"{_uri.Host}:{_uri.Port}")}";
    public string Username => Uri.UnescapeDataString(_uri.UserInfo.Split(':')[0]);
    public string Password => _uri.UserInfo.Contains(':') ? Uri.UnescapeDataString(_uri.UserInfo.Split(':')[1]) : "";

    public UrlSearchParams SearchParams => new(_uri.Query.TrimStart('?'));

    [JSExport("toString")] public string ToUrlString() => Href;
    [JSExport("toJSON")] public string ToJSON() => Href;
}

/// <summary>
/// URLSearchParams Web API.
/// </summary>
[JSExport("URLSearchParams")]
public class UrlSearchParams
{
    private readonly List<(string Key, string Value)> _entries = new();

    public UrlSearchParams(JSValue[] args)
    {
        if (args.Length > 0 && !args[0].IsNullOrUndefined)
        {
            var init = args[0];
            if (init.Type == JSType.String)
            {
                ParseQueryString(init.AsString());
            }
            else if (init.Type == JSType.Object && init.AsObject() is JSObject initObj)
            {
                foreach (var key in initObj.OwnPropertyKeys())
                {
                    var val = initObj.Get(key).ToStringJS();
                    _entries.Add((key, val));
                }
            }
        }
    }

    internal UrlSearchParams(string init)
    {
        ParseQueryString(init);
    }

    public JSValue Get(string key)
    {
        var found = _entries.Find(p => p.Key == key);
        return found.Key != null ? new JSString(found.Value) : JSValue.Null;
    }

    public JSValue GetAll(string key)
    {
        var realm = Environment.Realm.Current;
        var arr = realm.CreateArray();
        foreach (var p in _entries.Where(p => p.Key == key))
            arr.Push(new JSString(p.Value));
        return arr;
    }

    public bool Has(string key) => _entries.Any(p => p.Key == key);

    public void Set(string key, string value)
    {
        var idx = _entries.FindIndex(p => p.Key == key);
        if (idx >= 0)
        {
            _entries.RemoveAll(p => p.Key == key);
            _entries.Insert(Math.Min(idx, _entries.Count), (key, value));
        }
        else
        {
            _entries.Add((key, value));
        }
    }

    public void Append(string key, string value) => _entries.Add((key, value));

    public void Delete(string key) => _entries.RemoveAll(p => p.Key == key);

    public void Sort() => _entries.Sort((a, b) => string.Compare(a.Key, b.Key, StringComparison.Ordinal));

    public JSValue Entries()
    {
        var realm = Environment.Realm.Current;
        var arr = realm.CreateArray();
        foreach (var p in _entries)
        {
            var entry = realm.CreateArray();
            entry.Push(new JSString(p.Key));
            entry.Push(new JSString(p.Value));
            arr.Push(entry);
        }
        return arr;
    }

    public JSValue Keys()
    {
        var realm = Environment.Realm.Current;
        var arr = realm.CreateArray();
        foreach (var p in _entries) arr.Push(new JSString(p.Key));
        return arr;
    }

    public JSValue Values()
    {
        var realm = Environment.Realm.Current;
        var arr = realm.CreateArray();
        foreach (var p in _entries) arr.Push(new JSString(p.Value));
        return arr;
    }

    public void ForEach(JSValue[] args)
    {
        var callback = args.Length > 0 ? args[0] : JSValue.Undefined;
        if (!callback.IsCallable) return;

        // Use a snapshot to allow mutation during iteration
        foreach (var p in _entries.ToArray())
            callback.Call(JSValue.Undefined, [new JSString(p.Value), new JSString(p.Key)]);
    }

    [JSExport("toString")]
    public string ToSearchString() =>
        string.Join("&", _entries.Select(p => $"{Uri.EscapeDataString(p.Key)}={Uri.EscapeDataString(p.Value)}"));

    private void ParseQueryString(string qs)
    {
        if (qs.StartsWith("?")) qs = qs.Substring(1);
        if (string.IsNullOrEmpty(qs)) return;

        foreach (var part in qs.Split('&'))
        {
            var eq = part.IndexOf('=');
            if (eq >= 0)
                _entries.Add((Uri.UnescapeDataString(part.Substring(0, eq)), Uri.UnescapeDataString(part.Substring(eq + 1))));
            else
                _entries.Add((Uri.UnescapeDataString(part), ""));
        }
    }
}
