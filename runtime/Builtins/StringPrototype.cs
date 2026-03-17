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
            return new JSNumber(s[idx]);
        }, 1);

        proto.DefineMethod("indexOf", (thisArg, args) =>
        {
            var s = thisArg.ToStringJS();
            var search = args.Length > 0 ? args[0].ToStringJS() : "undefined";
            var from = args.Length > 1 ? (int)args[1].ToNumber() : 0;
            return new JSNumber(s.IndexOf(search, Math.Max(0, from), StringComparison.Ordinal));
        }, 1);

        proto.DefineMethod("lastIndexOf", (thisArg, args) =>
        {
            var s = thisArg.ToStringJS();
            var search = args.Length > 0 ? args[0].ToStringJS() : "undefined";
            return new JSNumber(s.LastIndexOf(search, StringComparison.Ordinal));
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
            if (args[0] is JSRegExp regex)
            {
                return regex.Get(new JSString("exec")).Call(regex, [new JSString(s)]);
            }
            // If arg is a string, create a regex from it
            var pattern = args[0].ToStringJS();
            var re = new JSRegExp(pattern);
            return re.Get(new JSString("exec")).Call(re, [new JSString(s)]);
        }, 1);

        proto.DefineMethod("search", (thisArg, args) =>
        {
            var s = thisArg.ToStringJS();
            if (args.Length == 0) return new JSNumber(-1);
            if (args[0] is JSRegExp regex)
            {
                var match = regex.DotNetRegex.Match(s);
                return new JSNumber(match.Success ? match.Index : -1);
            }
            var pattern = args[0].ToStringJS();
            var idx = s.IndexOf(pattern, StringComparison.Ordinal);
            return new JSNumber(idx);
        }, 1);

        return proto;
    }
}
