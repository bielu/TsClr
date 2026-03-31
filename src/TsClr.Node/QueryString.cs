using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;

namespace TsClr.Node;

/// <summary>
///   import querystring from 'querystring';
///   querystring.parse("foo=bar&baz=qux")
///   querystring.stringify({ foo: "bar" })
/// </summary>
[JSExport(Module = "querystring")]
public static class QueryString
{
    public static JSValue Parse(JSValue[] args)
    {
        var str = args.Length > 0 ? args[0].ToStringJS() : "";
        var sep = args.Length > 1 && !args[1].IsNullOrUndefined ? args[1].ToStringJS() : "&";
        var eq = args.Length > 2 && !args[2].IsNullOrUndefined ? args[2].ToStringJS() : "=";

        var obj = Realm.Current.CreateObject();
        if (string.IsNullOrEmpty(str))
        {
            return obj;
        }

        foreach (var pair in str.Split(sep))
        {
            var eqIdx = pair.IndexOf(eq, StringComparison.Ordinal);
            string key, value;
            if (eqIdx >= 0)
            {
                key = Uri.UnescapeDataString(pair[..eqIdx].Replace('+', ' '));
                value = Uri.UnescapeDataString(pair[(eqIdx + eq.Length)..].Replace('+', ' '));
            }
            else
            {
                key = Uri.UnescapeDataString(pair.Replace('+', ' '));
                value = "";
            }

            var existing = obj.TsClrGet(key);
            if (!existing.IsNullOrUndefined)
            {
                // Multiple values — convert to array
                if (existing.IsArray)
                {
                    existing.AsArray()!.Push(JSValue.FromString(value));
                }
                else
                {
                    var arr = Realm.Current.CreateArray();
                    arr.Push(existing);
                    arr.Push(JSValue.FromString(value));
                    obj.TsClrSet(key, arr);
                }
            }
            else
            {
                obj.TsClrSet(key, value);
            }
        }
        return obj;
    }

    public static string Stringify(JSValue[] args)
    {
        if (args.Length == 0 || !args[0].IsObject)
        {
            return "";
        }
        var obj = args[0].AsObject();
        var sep = args.Length > 1 && !args[1].IsNullOrUndefined ? args[1].ToStringJS() : "&";
        var eq = args.Length > 2 && !args[2].IsNullOrUndefined ? args[2].ToStringJS() : "=";

        var parts = new List<string>();
        foreach (var key in obj.OwnPropertyKeys())
        {
            var val = obj.TsClrGet(key);
            if (val.IsArray)
            {
                var arr = val.AsArray()!;
                for (var i = 0; i < arr.ArrayLength; i++)
                {
                    parts.Add(Uri.EscapeDataString(key) + eq + Uri.EscapeDataString(arr.GetIndex(i).ToStringJS()));
                }
            }
            else
            {
                parts.Add(Uri.EscapeDataString(key) + eq + Uri.EscapeDataString(val.ToStringJS()));
            }
        }
        return string.Join(sep, parts);
    }

    public static string Escape(string str) => Uri.EscapeDataString(str);

    public static string Unescape(string str) => Uri.UnescapeDataString(str);

    // Aliases
    [JSExport("decode")] public static JSValue Decode(JSValue[] args) => Parse(args);
    [JSExport("encode")] public static string Encode(JSValue[] args) => Stringify(args);
}
