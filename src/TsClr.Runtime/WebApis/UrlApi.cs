using TsClr.Runtime.CilBinding;
using Math = System.Math;

namespace TsClr.Runtime.WebApis;

/// <summary>
/// URL Web API — wraps System.Uri.
/// </summary>
[JSExport("URL")]
public class UrlBinding : JSObject
{
    private Uri _uri;
    private UrlSearchParams? _searchParams;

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

    public static bool CanParse(JSValue[] args) => !Parse(args).IsNull;

    /// <summary>The URL, or null if it is not valid</summary>
    public static JSValue Parse(JSValue[] args)
    {
        try { return JSValue.FromObject(new UrlBinding(args)); }
        catch (JSTypeError) { return JSValue.Null; }
    }

    /// <summary>The schemes of the web: they always have a path, and an origin</summary>
    private bool IsSpecial => _uri.Scheme is "http" or "https" or "ws" or "wss" or "ftp";

    /// <summary>scheme://host of another scheme has no path, where .NET says "/"</summary>
    private bool HasEmptyPath
    {
        get
        {
            if (IsSpecial || _uri.AbsolutePath != "/") return false;
            var start = _uri.OriginalString.IndexOf("://", StringComparison.Ordinal);
            return start >= 0 && !_uri.OriginalString[(start + 3)..].Split('?', '#')[0].Contains('/');
        }
    }

    public string Href
    {
        get
        {
            if (!HasEmptyPath) return _uri.AbsoluteUri;
            var user = _uri.UserInfo.Length > 0 ? _uri.UserInfo + "@" : "";
            return $"{_uri.Scheme}://{user}{Host}{_uri.Query}{_uri.Fragment}";
        }
        set
        {
            if (!Uri.TryCreate(value, UriKind.Absolute, out var uri)) throw new JSTypeError("Invalid URL");
            _uri = uri;
            _searchParams?.Load(Search);
        }
    }

    public string Protocol { get => _uri.Scheme + ":"; set => Change(scheme: value.Split(':')[0]); }
    public string Host
    {
        get => _uri.IsDefaultPort ? _uri.Host : $"{_uri.Host}:{_uri.Port}";
        set
        {
            var port = value.LastIndexOf(':');
            if (port > value.LastIndexOf(']')) Change(host: value[..port], port: value[(port + 1)..]);
            else Change(host: value);
        }
    }
    public string Hostname { get => _uri.Host; set => Change(host: value); }
    public string Port { get => _uri.IsDefaultPort ? "" : _uri.Port.ToString(); set => Change(port: value); }
    public string Pathname { get => HasEmptyPath ? "" : _uri.AbsolutePath; set => Change(path: value.Replace("?", "%3F").Replace("#", "%23")); }
    public string Search
    {
        get => _uri.Query.Length > 1 ? _uri.Query : "";
        set
        {
            Change(query: value.Replace("#", "%23"));
            _searchParams?.Load(Search);
        }
    }
    public string Hash { get => _uri.Fragment.Length > 1 ? _uri.Fragment : ""; set => Change(hash: value); }
    public string Origin => IsSpecial ? $"{_uri.Scheme}://{Host}" : "null";
    // As they are in the URL, so percent-encoded
    public string Username { get => _uri.UserInfo.Split(':')[0]; set => Change(user: Uri.EscapeDataString(value)); }
    public string Password { get => _uri.UserInfo.Split(':', 2) is [_, var password] ? password : ""; set => Change(password: Uri.EscapeDataString(value)); }

    /// <summary>One object for as long as the URL lives: what is set on it changes the URL</summary>
    public UrlSearchParams SearchParams => _searchParams ??= new UrlSearchParams(Search) { Changed = query => Change(query: query) };

    /// <summary>Replaces parts of the URL. A part that gives no valid URL is ignored, as the setters of URL do</summary>
    private void Change(string? scheme = null, string? user = null, string? password = null, string? host = null, string? port = null,
        string? path = null, string? query = null, string? hash = null)
    {
        user ??= Username;
        password ??= Password;
        port ??= Port;
        path ??= Pathname;
        query = (query ?? Search).TrimStart('?');
        hash ??= Hash;
        if (hash.StartsWith('#')) hash = hash[1..];
        var credentials = password.Length > 0 ? $"{user}:{password}@" : user.Length > 0 ? $"{user}@" : "";
        var text = $"{scheme ?? _uri.Scheme}://{credentials}{host ?? _uri.Host}{(port.Length > 0 ? ":" + port : "")}"
            + $"{(path.StartsWith('/') || (path.Length == 0 && !IsSpecial) ? path : "/" + path)}{(query.Length > 0 ? "?" + query : "")}{(hash.Length > 0 ? "#" + hash : "")}";
        if (Uri.TryCreate(text, UriKind.Absolute, out var uri)) _uri = uri;
    }

    [JSExport("toString")] public string ToUrlString() => Href;
    [JSExport("toJSON")] public string ToJSON() => Href;
}

/// <summary>
/// URLSearchParams Web API.
/// </summary>
[JSExport("URLSearchParams")]
public class UrlSearchParams : JSObject
{
    private readonly List<(string Key, string Value)> _entries = new();

    /// <summary>Told the new query when the parameters of a URL change</summary>
    internal Action<string>? Changed { get; init; }

    /// <summary>The URL has another query now</summary>
    internal void Load(string query)
    {
        _entries.Clear();
        ParseQueryString(query);
    }

    private void Notify() => Changed?.Invoke(ToSearchString());

    public UrlSearchParams(JSValue[] args)
    {
        if (args.Length > 0 && !args[0].IsNullOrUndefined)
        {
            var init = args[0];
            if (init.Type == JSType.String)
            {
                ParseQueryString(init.AsString());
            }
            else if (init.IsObject && init.AsObject() is UrlSearchParams other)
            {
                _entries.AddRange(other._entries);
            }
            else if (init.AsArray() is { } pairs)
            {
                for (var i = 0; i < pairs.ArrayLength; i++)
                    if (pairs.GetIndex(i).AsArray() is { ArrayLength: 2 } pair) _entries.Add((pair.GetIndex(0).ToStringJS(), pair.GetIndex(1).ToStringJS()));
                    else throw new JSTypeError("Each query pair must be an iterable [name, value] tuple");
            }
            else if (init.Type == JSType.Object && init.AsObject() is JSObject initObj)
            {
                foreach (var key in initObj.OwnPropertyKeys())
                {
                    var val = initObj.TsClrGet(key).ToStringJS();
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
        Notify();
    }

    public void Append(string key, string value)
    {
        _entries.Add((key, value));
        Notify();
    }

    public void Delete(string key)
    {
        _entries.RemoveAll(p => p.Key == key);
        Notify();
    }

    public void Sort()
    {
        // Stable, which List.Sort is not
        var sorted = _entries.OrderBy(p => p.Key, StringComparer.Ordinal).ToList();
        _entries.Clear();
        _entries.AddRange(sorted);
        Notify();
    }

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
        string.Join("&", _entries.Select(p => $"{Encode(p.Key)}={Encode(p.Value)}"));

    // application/x-www-form-urlencoded: a space is +
    private static string Encode(string text) => Uri.EscapeDataString(text).Replace("%20", "+").Replace("%2A", "*").Replace("~", "%7E");

    private static string Decode(string text) => Uri.UnescapeDataString(text.Replace('+', ' '));

    private void ParseQueryString(string qs)
    {
        if (qs.StartsWith("?")) qs = qs.Substring(1);
        if (string.IsNullOrEmpty(qs)) return;

        foreach (var part in qs.Split('&'))
        {
            var eq = part.IndexOf('=');
            if (eq >= 0)
                _entries.Add((Decode(part[..eq]), Decode(part[(eq + 1)..])));
            else if (part.Length > 0)
                _entries.Add((Decode(part), ""));
        }
    }
}
