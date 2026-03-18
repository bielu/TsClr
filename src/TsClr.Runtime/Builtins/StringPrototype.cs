using System.Text.RegularExpressions;
using TsClr.Runtime.CilBinding;

namespace TsClr.Runtime.Builtins;

/// <summary>
/// String.prototype methods.
/// Spec reference: 08-standard-library.md §3.3
/// </summary>
public class StringPrototype : ICreatePrototype
{
    public static void Register(Environment.Realm realm)
    {
        var stringCtor = new JSFunction(StringConstructor, "String", 1);
        stringCtor.Set("prototype", realm.StringPrototype);
        stringCtor.DefineMethod("fromCharCode", FromCharCode, 1);
        stringCtor.DefineMethod("fromCodePoint", FromCodePoint, 1);
        realm.GlobalObject.Set("String", stringCtor);
    }

    public static JSValue StringConstructor(JSValue thisArg, JSValue[] args)
    {
        return new JSString(args.Length > 0 ? args[0].ToStringJS() : "");
    }

    public static JSValue FromCharCode(JSValue thisArg, JSValue[] args)
    {
        var chars = new char[args.Length];
        for (int i = 0; i < args.Length; i++)
            chars[i] = (char)(int)args[i].ToNumber();
        return new JSString(new string(chars));
    }

    public static JSValue FromCodePoint(JSValue thisArg, JSValue[] args)
    {
        var sb = new System.Text.StringBuilder();
        foreach (var arg in args)
        {
            var cp = (int)arg.ToNumber();
            sb.Append(char.ConvertFromUtf32(cp));
        }
        return new JSString(sb.ToString());
    }

    public static JSObject Create()
    {
        var proto = new JSObject();

        proto.DefineMethod("charAt", CharAt, 1);
        proto.DefineMethod("charCodeAt", CharCodeAt, 1);
        proto.DefineMethod("indexOf", IndexOf, 1);
        proto.DefineMethod("lastIndexOf", LastIndexOf, 1);
        proto.DefineMethod("includes", Includes, 1);
        proto.DefineMethod("startsWith", StartsWith, 1);
        proto.DefineMethod("endsWith", EndsWith, 1);
        proto.DefineMethod("slice", Slice, 2);
        proto.DefineMethod("substring", Substring, 2);
        proto.DefineMethod("toUpperCase", ToUpperCase);
        proto.DefineMethod("toLowerCase", ToLowerCase);
        proto.DefineMethod("trim", Trim);
        proto.DefineMethod("trimStart", TrimStart);
        proto.DefineMethod("trimEnd", TrimEnd);
        proto.DefineMethod("repeat", Repeat, 1);
        proto.DefineMethod("split", Split, 1);
        proto.DefineMethod("replace", Replace, 2);
        proto.DefineMethod("replaceAll", ReplaceAll, 2);
        proto.DefineMethod("padStart", PadStart, 1);
        proto.DefineMethod("padEnd", PadEnd, 1);
        proto.DefineMethod("concat", Concat);
        proto.DefineMethod("at", At, 1);
        proto.DefineMethod("toString", ToString);
        proto.DefineMethod("valueOf", ValueOf);
        proto.DefineMethod("match", Match, 1);
        proto.DefineMethod("search", Search, 1);
        proto.DefineMethod("codePointAt", CodePointAt, 1);
        proto.DefineMethod("normalize", Normalize, 0);
        proto.DefineMethod("matchAll", MatchAll, 1);

        // String.prototype[@@iterator] — for for-of on strings
        // We store it so the compiler can use Symbol.iterator lookup if needed

        return proto;
    }

    public static JSValue CharAt(JSValue thisArg, JSValue[] args)
    {
        var s = thisArg.ToStringJS();
        var idx = args.Length > 0 ? (int)args[0].ToNumber() : 0;
        if (idx < 0 || idx >= s.Length) return JSString.Empty;
        return new JSString(s[idx].ToString());
    }

    public static JSValue CharCodeAt(JSValue thisArg, JSValue[] args)
    {
        var s = thisArg.ToStringJS();
        var idx = args.Length > 0 ? (int)args[0].ToNumber() : 0;
        if (idx < 0 || idx >= s.Length) return JSNumber.NaN;
        return JSNumber.Create(s[idx]);
    }

    public static JSValue IndexOf(JSValue thisArg, JSValue[] args)
    {
        var s = thisArg.ToStringJS();
        var search = args.Length > 0 ? args[0].ToStringJS() : "undefined";
        var from = args.Length > 1 ? (int)args[1].ToNumber() : 0;
        return JSNumber.Create(s.IndexOf(search, Math.Max(0, from), StringComparison.Ordinal));
    }

    public static JSValue LastIndexOf(JSValue thisArg, JSValue[] args)
    {
        var s = thisArg.ToStringJS();
        var search = args.Length > 0 ? args[0].ToStringJS() : "undefined";
        return JSNumber.Create(s.LastIndexOf(search, StringComparison.Ordinal));
    }

    public static JSValue Includes(JSValue thisArg, JSValue[] args)
    {
        var s = thisArg.ToStringJS();
        var search = args.Length > 0 ? args[0].ToStringJS() : "undefined";
        return JSValue.FromBool(s.Contains(search, StringComparison.Ordinal));
    }

    public static JSValue StartsWith(JSValue thisArg, JSValue[] args)
    {
        var s = thisArg.ToStringJS();
        var search = args.Length > 0 ? args[0].ToStringJS() : "undefined";
        return JSValue.FromBool(s.StartsWith(search, StringComparison.Ordinal));
    }

    public static JSValue EndsWith(JSValue thisArg, JSValue[] args)
    {
        var s = thisArg.ToStringJS();
        var search = args.Length > 0 ? args[0].ToStringJS() : "undefined";
        return JSValue.FromBool(s.EndsWith(search, StringComparison.Ordinal));
    }

    public static JSValue Slice(JSValue thisArg, JSValue[] args)
    {
        var s = thisArg.ToStringJS();
        var start = args.Length > 0 ? (int)args[0].ToNumber() : 0;
        if (start < 0) start = Math.Max(s.Length + start, 0);

        int end;
        if (args.Length > 1 && !args[1].IsNullOrUndefined)
        {
            end = (int)args[1].ToNumber();
            if (end < 0) end = Math.Max(s.Length + end, 0);
        }
        else
        {
            end = s.Length;
        }

        if (start >= end || start >= s.Length) return JSString.Empty;
        end = Math.Min(end, s.Length);
        return new JSString(s[start..end]);
    }

    public static JSValue Substring(JSValue thisArg, JSValue[] args)
    {
        var s = thisArg.ToStringJS();
        var start = args.Length > 0 ? Math.Max(0, (int)args[0].ToNumber()) : 0;
        var end = args.Length > 1 ? Math.Max(0, (int)args[1].ToNumber()) : s.Length;
        if (start > end) (start, end) = (end, start);
        start = Math.Min(start, s.Length);
        end = Math.Min(end, s.Length);
        return new JSString(s[start..end]);
    }

    public static JSValue ToUpperCase(JSValue thisArg, JSValue[] args)
    {
        return new JSString(thisArg.ToStringJS().ToUpperInvariant());
    }

    public static JSValue ToLowerCase(JSValue thisArg, JSValue[] args)
    {
        return new JSString(thisArg.ToStringJS().ToLowerInvariant());
    }

    public static JSValue Trim(JSValue thisArg, JSValue[] args)
    {
        return new JSString(thisArg.ToStringJS().Trim());
    }

    public static JSValue TrimStart(JSValue thisArg, JSValue[] args)
    {
        return new JSString(thisArg.ToStringJS().TrimStart());
    }

    public static JSValue TrimEnd(JSValue thisArg, JSValue[] args)
    {
        return new JSString(thisArg.ToStringJS().TrimEnd());
    }

    public static JSValue Repeat(JSValue thisArg, JSValue[] args)
    {
        var s = thisArg.ToStringJS();
        var count = args.Length > 0 ? (int)args[0].ToNumber() : 0;
        if (count <= 0) return JSString.Empty;
        return new JSString(string.Concat(Enumerable.Repeat(s, count)));
    }

    public static JSValue Split(JSValue thisArg, JSValue[] args)
    {
        var s = thisArg.ToStringJS();
        var separator = args.Length > 0 ? args[0].ToStringJS() : "undefined";
        var parts = s.Split(separator);
        var realm = Environment.Realm.Current;
        var arr = realm.CreateArray();
        foreach (var part in parts)
            arr.Push(new JSString(part));
        return arr;
    }

    public static JSValue Replace(JSValue thisArg, JSValue[] args)
    {
        var s = thisArg.ToStringJS();
        var search = args.Length > 0 ? args[0].ToStringJS() : "undefined";
        var replacement = args.Length > 1 ? args[1].ToStringJS() : "undefined";
        var idx = s.IndexOf(search, StringComparison.Ordinal);
        if (idx < 0) return new JSString(s);
        return new JSString(s[..idx] + replacement + s[(idx + search.Length)..]);
    }

    public static JSValue ReplaceAll(JSValue thisArg, JSValue[] args)
    {
        var s = thisArg.ToStringJS();
        var search = args.Length > 0 ? args[0].ToStringJS() : "undefined";
        var replacement = args.Length > 1 ? args[1].ToStringJS() : "undefined";
        return new JSString(s.Replace(search, replacement, StringComparison.Ordinal));
    }

    public static JSValue PadStart(JSValue thisArg, JSValue[] args)
    {
        var s = thisArg.ToStringJS();
        var targetLen = args.Length > 0 ? (int)args[0].ToNumber() : 0;
        var padStr = args.Length > 1 ? args[1].ToStringJS() : " ";
        while (s.Length < targetLen)
        {
            s = padStr + s;
        }
        if (s.Length > targetLen) s = s[(s.Length - targetLen)..];
        return new JSString(s);
    }

    public static JSValue PadEnd(JSValue thisArg, JSValue[] args)
    {
        var s = thisArg.ToStringJS();
        var targetLen = args.Length > 0 ? (int)args[0].ToNumber() : 0;
        var padStr = args.Length > 1 ? args[1].ToStringJS() : " ";
        while (s.Length < targetLen)
        {
            s = s + padStr;
        }
        if (s.Length > targetLen) s = s[..targetLen];
        return new JSString(s);
    }

    public static JSValue Concat(JSValue thisArg, JSValue[] args)
    {
        var result = thisArg.ToStringJS();
        foreach (var a in args)
            result += a.ToStringJS();
        return new JSString(result);
    }

    public static JSValue At(JSValue thisArg, JSValue[] args)
    {
        var s = thisArg.ToStringJS();
        var index = args.Length > 0 ? (int)args[0].ToNumber() : 0;
        if (index < 0) index = s.Length + index;
        if (index < 0 || index >= s.Length) return JSValue.Undefined;
        return new JSString(s[index].ToString());
    }

    public static JSValue ToString(JSValue thisArg, JSValue[] args)
    {
        return new JSString(thisArg.ToStringJS());
    }

    public static JSValue ValueOf(JSValue thisArg, JSValue[] args)
    {
        return thisArg;
    }

    public static JSValue Match(JSValue thisArg, JSValue[] args)
    {
        var s = thisArg.ToStringJS();
        if (args.Length == 0) return JSValue.Null;
        if (args[0].Type == JSType.Object && args[0].AsObject() is JSRegExp regex)
        {
            return regex.Get("exec").Call(regex, [new JSString(s)]);
        }
        var pattern = args[0].ToStringJS();
        var re = new JSRegExp(pattern);
        return re.Get("exec").Call(re, [new JSString(s)]);
    }

    public static JSValue Search(JSValue thisArg, JSValue[] args)
    {
        var s = thisArg.ToStringJS();
        if (args.Length == 0) return JSNumber.Create(-1);
        if (args[0].Type == JSType.Object && args[0].AsObject() is JSRegExp regex)
        {
            var match = regex.DotNetRegex.Match(s);
            return JSNumber.Create(match.Success ? match.Index : -1);
        }
        var pattern = args[0].ToStringJS();
        var idx = s.IndexOf(pattern, StringComparison.Ordinal);
        return JSNumber.Create(idx);
    }

    public static JSValue CodePointAt(JSValue thisArg, JSValue[] args)
    {
        var s = thisArg.ToStringJS();
        var pos = args.Length > 0 ? (int)args[0].ToNumber() : 0;
        if (pos < 0 || pos >= s.Length) return JSValue.Undefined;
        return JSNumber.Create(char.ConvertToUtf32(s, pos));
    }

    public static JSValue Normalize(JSValue thisArg, JSValue[] args)
    {
        var s = thisArg.ToStringJS();
        var form = args.Length > 0 && !args[0].IsNullOrUndefined ? args[0].ToStringJS() : "NFC";
        var normForm = form switch
        {
            "NFC" => System.Text.NormalizationForm.FormC,
            "NFD" => System.Text.NormalizationForm.FormD,
            "NFKC" => System.Text.NormalizationForm.FormKC,
            "NFKD" => System.Text.NormalizationForm.FormKD,
            _ => throw new JSRangeError($"The normalization form should be one of NFC, NFD, NFKC, NFKD")
        };
        return new JSString(s.Normalize(normForm));
    }

    public static JSValue MatchAll(JSValue thisArg, JSValue[] args)
    {
        var s = thisArg.ToStringJS();
        if (args.Length == 0) throw new JSTypeError("matchAll requires an argument");

        Regex dotnetRegex;
        if (args[0].Type == JSType.Object && args[0].AsObject() is JSRegExp jsRegex)
        {
            // matchAll requires the global flag
            var flags = jsRegex.Flags;
            if (!flags.Contains('g'))
                throw new JSTypeError("String.prototype.matchAll called with a non-global RegExp argument");
            dotnetRegex = jsRegex.DotNetRegex;
        }
        else
        {
            var pattern = args[0].ToStringJS();
            dotnetRegex = new Regex(Regex.Escape(pattern));
        }

        var realm = Environment.Realm.Current;
        var result = realm.CreateArray();
        var matches = dotnetRegex.Matches(s);
        foreach (System.Text.RegularExpressions.Match m in matches)
        {
            var matchArr = realm.CreateArray();
            matchArr.Push(new JSString(m.Value));
            for (int i = 1; i < m.Groups.Count; i++)
                matchArr.Push(m.Groups[i].Success ? new JSString(m.Groups[i].Value) : JSValue.Undefined);
            matchArr.Set("index", m.Index);
            matchArr.Set("input", s);
            result.Push(matchArr);
        }
        return result;
    }
}
