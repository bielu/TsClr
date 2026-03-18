using System.Text.RegularExpressions;

namespace TsClr.Runtime.CilBinding;

/// <summary>
/// JavaScript RegExp object wrapping .NET Regex.
/// </summary>
public class JSRegExp : JSObject
{
    public Regex DotNetRegex { get; }
    public string Pattern { get; }
    public string Flags { get; }
    private int _lastIndex;
    private bool _global;
    private bool _sticky;

    public JSRegExp(string pattern, string flags = "")
    {
        Pattern = pattern;
        Flags = flags;
        _global = flags.Contains('g');
        _sticky = flags.Contains('y');

        var options = RegexOptions.None;
        if (flags.Contains('i')) options |= RegexOptions.IgnoreCase;
        if (flags.Contains('m')) options |= RegexOptions.Multiline;
        if (flags.Contains('s')) options |= RegexOptions.Singleline;

        DotNetRegex = new Regex(pattern, options);

        // lastIndex as getter/setter
        DefineOwnProperty("lastIndex", new PropertyDescriptor
        {
            Getter = new JSNativeFunction((_, __) => JSNumber.Create(_lastIndex)),
            Setter = new JSNativeFunction((_, args) =>
            {
                _lastIndex = args.Length > 0 ? (int)args[0].ToNumber() : 0;
                return JSValue.Undefined;
            }),
            Enumerable = false,
            Configurable = false
        });

        // Install methods
        DefineMethod("test", (thisArg, args) =>
        {
            var input = args.Length > 0 ? args[0].ToStringJS() : "";
            if (_global || _sticky)
            {
                var match = DotNetRegex.Match(input, Math.Min(_lastIndex, input.Length));
                if (match.Success && (!_sticky || match.Index == _lastIndex))
                {
                    _lastIndex = match.Index + match.Length;
                    return JSValue.True;
                }
                _lastIndex = 0;
                return JSValue.False;
            }
            return JSValue.FromBool(DotNetRegex.IsMatch(input));
        }, 1);

        DefineMethod("exec", (thisArg, args) =>
        {
            var input = args.Length > 0 ? args[0].ToStringJS() : "";
            Match match;
            if (_global || _sticky)
            {
                var startAt = Math.Min(_lastIndex, input.Length);
                match = DotNetRegex.Match(input, startAt);
                if (!match.Success || (_sticky && match.Index != _lastIndex))
                {
                    _lastIndex = 0;
                    return JSValue.Null;
                }
                _lastIndex = match.Index + match.Length;
            }
            else
            {
                match = DotNetRegex.Match(input);
                if (!match.Success) return JSValue.Null;
            }

            var realm = Environment.Realm.Current;
            var result = realm.CreateArray();
            result.Push(new JSString(match.Value));
            for (int i = 1; i < match.Groups.Count; i++)
                result.Push(match.Groups[i].Success ? new JSString(match.Groups[i].Value) : JSValue.Undefined);
            result.Set(new JSString("index"), JSNumber.Create(match.Index));
            result.Set(new JSString("input"), new JSString(input));

            // Named groups -> result.groups object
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
            result.Set(new JSString("groups"), hasNamedGroups ? (JSValue)groups : JSValue.Undefined);
            return result;
        }, 1);

        Set(new JSString("source"), new JSString(pattern));
        Set(new JSString("flags"), new JSString(flags));
        Set(new JSString("global"), JSValue.FromBool(_global));
        Set(new JSString("ignoreCase"), JSValue.FromBool(flags.Contains('i')));
        Set(new JSString("multiline"), JSValue.FromBool(flags.Contains('m')));
        Set(new JSString("sticky"), JSValue.FromBool(_sticky));
    }

    public override string ToStringJS() => $"/{Pattern}/{Flags}";
}
