using System.Text.RegularExpressions;

namespace TsClr.Runtime.CilBinding;

/// <summary>
/// JavaScript RegExp object wrapping .NET Regex.
/// </summary>
public class JSRegExp : JSObject
{
    public Regex DotNetRegex { get; }
    public string Pattern { get; }
    public string Source => Pattern;
    public string Flags { get; }
    private int _lastIndex;
    private readonly bool _global;
    private readonly bool _sticky;

    /// <summary>
    /// The .NET regex of a pattern and its flags, made once: a regex literal makes a new RegExp each time it is evaluated, and
    /// parsing the pattern again each time cost more than all the rest. A .NET Regex is immutable and can be shared.
    /// </summary>
    private static readonly System.Collections.Concurrent.ConcurrentDictionary<(string Pattern, string Flags), Regex> TranslatedCache = new();

    private const int TranslatedCacheLimit = 1024;

    private static Regex Translated(string pattern, string flags, bool unicode, RegexOptions options)
    {
        if (TranslatedCache.TryGetValue((pattern, flags), out var cached)) return cached;
        var regex = new Regex(TranslatePattern(unicode ? TranslateCodePoints(pattern) : pattern), options);
        if (TranslatedCache.Count < TranslatedCacheLimit) TranslatedCache.TryAdd((pattern, flags), regex);
        return regex;
    }

    public JSRegExp(string pattern, string flags = "")
    {
        Pattern = pattern;
        Flags = flags;
        _global = flags.Contains('g');
        _sticky = flags.Contains('y');

        // Set prototype chain to RegExp.prototype
        var realm = Environment.Realm.Current;
        if (realm != null)
        {
            var regExpCtor = realm.GlobalObject.TsClrGet("RegExp");
            if (regExpCtor.IsCallable)
            {
                var proto = regExpCtor.TsClrGet("prototype");
                if (proto.IsObject) Prototype = proto.AsObject();
            }
        }

        var options = RegexOptions.None;
        if (flags.Contains('i')) options |= RegexOptions.IgnoreCase;
        if (flags.Contains('m')) options |= RegexOptions.Multiline;
        if (flags.Contains('s')) options |= RegexOptions.Singleline;

        var unicode = flags.Contains('u') || flags.Contains('v');
        DotNetRegex = Translated(pattern, flags, unicode, options);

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
            for (var i = 1; i < match.Groups.Count; i++)
                result.Push(match.Groups[i].Success ? new JSString(match.Groups[i].Value) : JSValue.Undefined);
            result.TsClrSet(new JSString("index"), JSNumber.Create(match.Index));
            result.TsClrSet(new JSString("input"), new JSString(input));

            // Named groups -> result.groups object
            var hasNamedGroups = false;
            var groups = Environment.Realm.Current.CreateObject();
            foreach (var groupName in DotNetRegex.GetGroupNames())
            {
                if (int.TryParse(groupName, out _)) continue; // skip numeric groups
                var group = match.Groups[groupName];
                if (group.Success)
                {
                    groups.TsClrSet(new JSString(groupName), new JSString(group.Value));
                    hasNamedGroups = true;
                }
            }
            result.TsClrSet(new JSString("groups"), hasNamedGroups ? (JSValue)groups : JSValue.Undefined);
            return result;
        }, 1);

        TsClrSet(new JSString("source"), new JSString(pattern));
        TsClrSet(new JSString("flags"), new JSString(flags));
        TsClrSet(new JSString("global"), JSValue.FromBool(_global));
        TsClrSet(new JSString("ignoreCase"), JSValue.FromBool(flags.Contains('i')));
        TsClrSet(new JSString("multiline"), JSValue.FromBool(flags.Contains('m')));
        TsClrSet(new JSString("sticky"), JSValue.FromBool(_sticky));
    }

    public bool Test(string input)
    {
        if (_global || _sticky)
        {
            var match = DotNetRegex.Match(input, Math.Min(_lastIndex, input.Length));
            if (match.Success && (!_sticky || match.Index == _lastIndex))
            {
                _lastIndex = match.Index + match.Length;
                return true;
            }
            _lastIndex = 0;
            return false;
        }
        return DotNetRegex.IsMatch(input);
    }

    public JSValue Exec(string input)
    {
        // Delegate to the instance "exec" method
        var execFn = TsClrGet("exec");
        if (execFn.IsCallable)
            return execFn.Call(this, [JSValue.FromString(input)]);
        return JSValue.Null;
    }

    public override string ToStringJS() => $"/{Pattern}/{Flags}";

    /// <summary>
    /// Translate JavaScript regex patterns to .NET-compatible equivalents.
    /// Handles Unicode property escapes and other JS-specific syntax.
    /// </summary>
    private static string TranslatePattern(string pattern)
    {
        pattern = TranslateClasses(pattern);

        // Unicode property escapes: \p{Name} and \P{Name}
        // JS uses Unicode property names that .NET may not recognize.
        // Map common ones to .NET equivalents.
        pattern = Regex.Replace(pattern, @"\\[pP]\{([^}]+)\}", match =>
        {
            var isNegated = match.Value[1] == 'P';
            var propName = match.Groups[1].Value;
            var replacement = TranslateUnicodeProperty(propName);
            if (replacement != null)
            {
                // If the replacement is a character class, wrap appropriately
                return isNegated ? $"[^{replacement}]" : $"[{replacement}]";
            }
            // Try as-is — .NET may support it (e.g. \p{L}, \p{N}, \p{Lu})
            return match.Value;
        });

        return pattern;
    }

    /// <summary>
    /// With the u or v flag, \u{X} is a code point. .NET spells those of one UTF-16 unit \uXXXX;
    /// code points beyond that are left as they are.
    /// </summary>
    /// <summary>
    /// A [ in a character class is only a character in JavaScript; after a - .NET takes it for the start of a class to subtract.
    /// [] matches nothing and [^] everything, where .NET takes the ] for a character of the class.
    /// </summary>
    private static string TranslateClasses(string pattern)
    {
        if (!pattern.Contains('[')) return pattern;
        var result = new System.Text.StringBuilder(pattern.Length + 8);
        var inClass = false;
        for (var i = 0; i < pattern.Length; i++)
        {
            var c = pattern[i];
            if (c == '\\' && i + 1 < pattern.Length) result.Append(c).Append(pattern[++i]);
            else if (inClass)
            {
                if (c == '[') result.Append('\\');
                else if (c == ']') inClass = false;
                result.Append(c);
            }
            else if (c == '[' && pattern.AsSpan(i + 1).StartsWith("]")) { result.Append("(?!)"); i++; }
            else if (c == '[' && pattern.AsSpan(i + 1).StartsWith("^]")) { result.Append(@"[\s\S]"); i += 2; }
            else
            {
                inClass = c == '[';
                result.Append(c);
            }
        }
        return result.ToString();
    }

    private static string TranslateCodePoints(string pattern)
        => Regex.Replace(pattern, @"(?<!\\)((?:\\\\)*)\\u\{0*([0-9a-fA-F]{1,4})\}",
            match => match.Groups[1].Value + @"\u" + match.Groups[2].Value.PadLeft(4, '0'));

    private static string? TranslateUnicodeProperty(string propName)
    {
        return propName switch
        {
            // Unicode identifier properties (used by JS parsers, content-type, etc.)
            "ID_Start" => @"\p{L}\p{Nl}",
            "ID_Continue" => @"\p{L}\p{Nl}\p{Mn}\p{Mc}\p{Nd}\p{Pc}\u200C\u200D",

            // General categories that need mapping
            "Uppercase_Letter" => @"\p{Lu}",
            "Lowercase_Letter" => @"\p{Ll}",
            "Titlecase_Letter" => @"\p{Lt}",
            "Cased_Letter" => @"\p{Lu}\p{Ll}\p{Lt}",
            "Modifier_Letter" => @"\p{Lm}",
            "Other_Letter" => @"\p{Lo}",
            "Letter" => @"\p{L}",
            "Nonspacing_Mark" => @"\p{Mn}",
            "Spacing_Mark" => @"\p{Mc}",
            "Enclosing_Mark" => @"\p{Me}",
            "Mark" => @"\p{M}",
            "Decimal_Number" => @"\p{Nd}",
            "Letter_Number" => @"\p{Nl}",
            "Other_Number" => @"\p{No}",
            "Number" => @"\p{N}",
            "Connector_Punctuation" => @"\p{Pc}",
            "Dash_Punctuation" => @"\p{Pd}",
            "Open_Punctuation" => @"\p{Ps}",
            "Close_Punctuation" => @"\p{Pe}",
            "Initial_Punctuation" => @"\p{Pi}",
            "Final_Punctuation" => @"\p{Pf}",
            "Other_Punctuation" => @"\p{Po}",
            "Punctuation" => @"\p{P}",
            "Math_Symbol" => @"\p{Sm}",
            "Currency_Symbol" => @"\p{Sc}",
            "Modifier_Symbol" => @"\p{Sk}",
            "Other_Symbol" => @"\p{So}",
            "Symbol" => @"\p{S}",
            "Space_Separator" => @"\p{Zs}",
            "Line_Separator" => @"\p{Zl}",
            "Paragraph_Separator" => @"\p{Zp}",
            "Separator" => @"\p{Z}",
            "Control" => @"\p{Cc}",
            "Format" => @"\p{Cf}",
            "Surrogate" => @"\p{Cs}",
            "Private_Use" => @"\p{Co}",
            "Unassigned" => @"\p{Cn}",

            // Script names — .NET supports these via \p{IsScriptName}
            "ASCII" => @"\x00-\x7F",
            "Emoji" => @"\p{So}", // approximation

            _ => null, // Unknown — let .NET try it as-is
        };
    }
}
