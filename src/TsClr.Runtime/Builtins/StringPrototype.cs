using System.Text.RegularExpressions;
using TsClr.Runtime.CilBinding;

namespace TsClr.Runtime.Builtins;

/// <summary>
/// String.prototype methods.
/// Spec reference: 08-standard-library.md §3.3
/// </summary>
public static class StringPrototype
{
    public static JSObject Create()
    {
        var proto = new JSObject();

        proto.DefineMethod("charAt", (thisArg, args) =>
        {
            var s = thisArg.ToStringJS();
            var idx = args.Length > 0 ? (int)args[0].ToNumber() : 0;
            if (idx < 0 || idx >= s.Length) return JSString.Empty;
            return new JSString(s[idx].ToString());
        }, 1);

        proto.DefineMethod("charCodeAt", (thisArg, args) =>
        {
            var s = thisArg.ToStringJS();
            var idx = args.Length > 0 ? (int)args[0].ToNumber() : 0;
            if (idx < 0 || idx >= s.Length) return JSNumber.NaN;
            return JSNumber.Create(s[idx]);
        }, 1);

        proto.DefineMethod("indexOf", (thisArg, args) =>
        {
            var s = thisArg.ToStringJS();
            var search = args.Length > 0 ? args[0].ToStringJS() : "undefined";
            var from = args.Length > 1 ? (int)args[1].ToNumber() : 0;
            return JSNumber.Create(s.IndexOf(search, Math.Max(0, from), StringComparison.Ordinal));
        }, 1);

        proto.DefineMethod("lastIndexOf", (thisArg, args) =>
        {
            var s = thisArg.ToStringJS();
            var search = args.Length > 0 ? args[0].ToStringJS() : "undefined";
            return JSNumber.Create(s.LastIndexOf(search, StringComparison.Ordinal));
        }, 1);

        proto.DefineMethod("includes", (thisArg, args) =>
        {
            var s = thisArg.ToStringJS();
            var search = args.Length > 0 ? args[0].ToStringJS() : "undefined";
            return JSValue.FromBool(s.Contains(search, StringComparison.Ordinal));
        }, 1);

        proto.DefineMethod("startsWith", (thisArg, args) =>
        {
            var s = thisArg.ToStringJS();
            var search = args.Length > 0 ? args[0].ToStringJS() : "undefined";
            return JSValue.FromBool(s.StartsWith(search, StringComparison.Ordinal));
        }, 1);

        proto.DefineMethod("endsWith", (thisArg, args) =>
        {
            var s = thisArg.ToStringJS();
            var search = args.Length > 0 ? args[0].ToStringJS() : "undefined";
            return JSValue.FromBool(s.EndsWith(search, StringComparison.Ordinal));
        }, 1);

        proto.DefineMethod("slice", (thisArg, args) =>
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
        }, 2);

        proto.DefineMethod("substring", (thisArg, args) =>
        {
            var s = thisArg.ToStringJS();
            var start = args.Length > 0 ? Math.Max(0, (int)args[0].ToNumber()) : 0;
            var end = args.Length > 1 ? Math.Max(0, (int)args[1].ToNumber()) : s.Length;
            if (start > end) (start, end) = (end, start);
            start = Math.Min(start, s.Length);
            end = Math.Min(end, s.Length);
            return new JSString(s[start..end]);
        }, 2);

        proto.DefineMethod("toUpperCase", (thisArg, _) =>
            new JSString(thisArg.ToStringJS().ToUpperInvariant()));

        proto.DefineMethod("toLowerCase", (thisArg, _) =>
            new JSString(thisArg.ToStringJS().ToLowerInvariant()));

        proto.DefineMethod("trim", (thisArg, _) =>
            new JSString(thisArg.ToStringJS().Trim()));

        proto.DefineMethod("trimStart", (thisArg, _) =>
            new JSString(thisArg.ToStringJS().TrimStart()));

        proto.DefineMethod("trimEnd", (thisArg, _) =>
            new JSString(thisArg.ToStringJS().TrimEnd()));

        proto.DefineMethod("repeat", (thisArg, args) =>
        {
            var s = thisArg.ToStringJS();
            var count = args.Length > 0 ? (int)args[0].ToNumber() : 0;
            if (count <= 0) return JSString.Empty;
            return new JSString(string.Concat(Enumerable.Repeat(s, count)));
        }, 1);

        proto.DefineMethod("split", (thisArg, args) =>
        {
            var s = thisArg.ToStringJS();
            var separator = args.Length > 0 ? args[0].ToStringJS() : "undefined";
            var parts = s.Split(separator);
            var realm = Environment.Realm.Current;
            var arr = realm.CreateArray();
            foreach (var part in parts)
                arr.Push(new JSString(part));
            return arr;
        }, 1);

        proto.DefineMethod("replace", (thisArg, args) =>
        {
            var s = thisArg.ToStringJS();
            var search = args.Length > 0 ? args[0].ToStringJS() : "undefined";
            var replacement = args.Length > 1 ? args[1].ToStringJS() : "undefined";
            var idx = s.IndexOf(search, StringComparison.Ordinal);
            if (idx < 0) return new JSString(s);
            return new JSString(s[..idx] + replacement + s[(idx + search.Length)..]);
        }, 2);

        proto.DefineMethod("replaceAll", (thisArg, args) =>
        {
            var s = thisArg.ToStringJS();
            var search = args.Length > 0 ? args[0].ToStringJS() : "undefined";
            var replacement = args.Length > 1 ? args[1].ToStringJS() : "undefined";
            return new JSString(s.Replace(search, replacement, StringComparison.Ordinal));
        }, 2);

        proto.DefineMethod("padStart", (thisArg, args) =>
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
        }, 1);

        proto.DefineMethod("padEnd", (thisArg, args) =>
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
        }, 1);

        proto.DefineMethod("concat", (thisArg, args) =>
        {
            var result = thisArg.ToStringJS();
            foreach (var a in args)
                result += a.ToStringJS();
            return new JSString(result);
        });

        proto.DefineMethod("at", (thisArg, args) =>
        {
            var s = thisArg.ToStringJS();
            var index = args.Length > 0 ? (int)args[0].ToNumber() : 0;
            if (index < 0) index = s.Length + index;
            if (index < 0 || index >= s.Length) return JSValue.Undefined;
            return new JSString(s[index].ToString());
        }, 1);

        proto.DefineMethod("toString", (thisArg, _) => new JSString(thisArg.ToStringJS()));
        proto.DefineMethod("valueOf", (thisArg, _) => thisArg);

        proto.DefineMethod("match", (thisArg, args) =>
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
        }, 1);

        proto.DefineMethod("search", (thisArg, args) =>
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
        }, 1);

        // codePointAt(pos)
        proto.DefineMethod("codePointAt", (thisArg, args) =>
        {
            var s = thisArg.ToStringJS();
            var pos = args.Length > 0 ? (int)args[0].ToNumber() : 0;
            if (pos < 0 || pos >= s.Length) return JSValue.Undefined;
            return JSNumber.Create(char.ConvertToUtf32(s, pos));
        }, 1);

        // normalize(form?)
        proto.DefineMethod("normalize", (thisArg, args) =>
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
        }, 0);

        // matchAll(regexp) — basic implementation returning an array of match arrays
        proto.DefineMethod("matchAll", (thisArg, args) =>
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
            foreach (Match m in matches)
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
        }, 1);

        // String.prototype[@@iterator] — for for-of on strings
        // We store it so the compiler can use Symbol.iterator lookup if needed

        return proto;
    }
}
