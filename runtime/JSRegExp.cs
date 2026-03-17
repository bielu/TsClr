using System.Text.RegularExpressions;

namespace TsClr.Runtime;

/// <summary>
/// JavaScript RegExp object wrapping .NET Regex.
/// </summary>
public class JSRegExp : JSObject
{
    public Regex DotNetRegex { get; }
    public string Pattern { get; }
    public string Flags { get; }

    public JSRegExp(string pattern, string flags = "")
    {
        Pattern = pattern;
        Flags = flags;

        var options = RegexOptions.None;
        if (flags.Contains('i')) options |= RegexOptions.IgnoreCase;
        if (flags.Contains('m')) options |= RegexOptions.Multiline;
        if (flags.Contains('s')) options |= RegexOptions.Singleline;

        DotNetRegex = new Regex(pattern, options);

        // Install methods
        DefineMethod("test", (thisArg, args) =>
        {
            var input = args.Length > 0 ? args[0].ToStringJS() : "";
            return JSValue.FromBool(DotNetRegex.IsMatch(input));
        }, 1);

        DefineMethod("exec", (thisArg, args) =>
        {
            var input = args.Length > 0 ? args[0].ToStringJS() : "";
            var match = DotNetRegex.Match(input);
            if (!match.Success) return JSValue.Null;
            var realm = Environment.Realm.Current;
            var result = realm.CreateArray();
            result.Push(new JSString(match.Value));
            for (int i = 1; i < match.Groups.Count; i++)
                result.Push(match.Groups[i].Success ? new JSString(match.Groups[i].Value) : Undefined);
            result.Set(new JSString("index"), new JSNumber(match.Index));
            result.Set(new JSString("input"), new JSString(input));

            // Named groups → result.groups object
            var hasNamedGroups = false;
            var groups = Environment.Realm.Current.CreateObject();
            foreach (var groupName in DotNetRegex.GetGroupNames())
            {
                if (int.TryParse(groupName, out _)) continue; // skip numeric groups
                var group = match.Groups[groupName];
                if (group.Success)
                {
                    groups.Set(new JSString(groupName), new JSString(group.Value));
                    hasNamedGroups = true;
                }
            }
            result.Set(new JSString("groups"), hasNamedGroups ? (JSValue)groups : Undefined);
            return result;
        }, 1);

        Set(new JSString("source"), new JSString(pattern));
        Set(new JSString("flags"), new JSString(flags));
        Set(new JSString("global"), JSValue.FromBool(flags.Contains('g')));
        Set(new JSString("ignoreCase"), JSValue.FromBool(flags.Contains('i')));
        Set(new JSString("multiline"), JSValue.FromBool(flags.Contains('m')));
    }

    public override string ToStringJS() => $"/{Pattern}/{Flags}";
}
