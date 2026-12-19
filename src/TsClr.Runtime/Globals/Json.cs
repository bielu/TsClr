using System.Globalization;
using System.Text;
using System.Text.Json;
using TsClr.Runtime.CilBinding;

namespace TsClr.Runtime.Globals;

/// <summary>
/// JSON object bindings — stringify and parse.
/// Registered via [JSExport("JSON")] — automatically installed by JSBindingRegistry.
/// </summary>
[JSExport("JSON")]
public static class Json
{
    [JSExport("stringify")]
    public static JSValue StringifyExport(JSValue[] args)
    {
        if (args.Length == 0) return JSValue.Undefined;
        var state = new StringifyState();
        var replacer = args.Length > 1 ? args[1] : JSValue.Undefined;
        if (replacer.IsCallable)
        {
            state.ReplacerFunction = replacer;
        }
        else if (replacer.AsArray() is { } list)
        {
            // Only these keys, once each, in this order
            state.PropertyList = new List<string>();
            for (var i = 0; i < list.ArrayLength; i++)
            {
                var item = list.GetIndex(i);
                string? name = null;
                if (item.Type == JSType.String) name = item.AsString();
                else if (item.Type == JSType.Number) name = item.ToStringJS();
                else if (item.Type == JSType.Object && item.AsObject() is { } wrapper && wrapper.HasInternalSlot("[[PrimitiveValue]]"))
                    name = item.ToStringJS();
                if (name != null && !state.PropertyList.Contains(name)) state.PropertyList.Add(name);
            }
        }

        var space = args.Length > 2 ? args[2] : JSValue.Undefined;
        if (space.Type == JSType.Object && space.AsObject() is { } boxed && boxed.HasInternalSlot("[[PrimitiveValue]]"))
            space = space.ToNumber() is var n && !double.IsNaN(n) && JSValueIsNumberWrapper(space) ? JSValue.FromDouble(n) : JSValue.FromString(space.ToStringJS());
        if (space.Type == JSType.Number)
            state.Gap = new string(' ', (int)System.Math.Max(0, System.Math.Min(10, System.Math.Truncate(space.AsNumber()))));
        else if (space.Type == JSType.String)
            state.Gap = space.AsString().Length > 10 ? space.AsString()[..10] : space.AsString();

        var wrapperHolder = Environment.Realm.Current.CreateObject();
        wrapperHolder.TsClrSet("", args[0]);
        var result = SerializeProperty(state, wrapperHolder, "", args[0]);
        return result == null ? JSValue.Undefined : new JSString(result);
    }

    private static bool JSValueIsNumberWrapper(JSValue value) => value.AsObject()?.GetInternalSlot<object>("[[PrimitiveValue]]") is JSValue { Type: JSType.Number };

    private sealed class StringifyState
    {
        public JSValue ReplacerFunction;
        public List<string>? PropertyList;
        public string Gap = "";
        public string Indent = "";
        public readonly List<JSObject> Stack = new();
    }

    // ES §25.5.2.2 SerializeJSONProperty; null means undefined (the property is left out)
    private static string? SerializeProperty(StringifyState state, JSObject holder, string key, JSValue value)
    {
        if (value.Type == JSType.Object || value.Type == JSType.BigInt)
        {
            var toJson = JSValue.GetProp(value, "toJSON");
            if (toJson.IsCallable) value = JSValue.CallFunc(toJson, value, new[] { JSValue.FromString(key) });
        }

        if (state.ReplacerFunction.IsCallable)
            value = JSValue.CallFunc(state.ReplacerFunction, JSValue.FromObject(holder), new[] { JSValue.FromString(key), value });

        if (value.Type == JSType.Object && value.AsObject() is { } wrapper && wrapper.HasInternalSlot("[[PrimitiveValue]]"))
        {
            var primitive = wrapper.GetInternalSlot<object>("[[PrimitiveValue]]");
            if (primitive is JSValue p && p.Type is JSType.Number or JSType.String or JSType.Boolean)
                value = p.Type == JSType.Number ? JSValue.FromDouble(value.ToNumber()) : p.Type == JSType.String ? JSValue.FromString(value.ToStringJS()) : p;
        }

        switch (value.Type)
        {
            case JSType.Null: return "null";
            case JSType.Boolean: return value.ToBoolean() ? "true" : "false";
            case JSType.String: return EscapeString(value.AsString());
            case JSType.Number:
                var num = value.AsNumber();
                return double.IsNaN(num) || double.IsInfinity(num) ? "null" : value.ToStringJS();
            case JSType.BigInt: throw new JSTypeError("Do not know how to serialize a BigInt");
            case JSType.Object when !value.IsCallable:
                return value.AsObject() is JSArray or { } && value.AsArray() != null
                    ? SerializeArray(state, value.AsArray()!)
                    : SerializeObject(state, value.AsObject()!);
            default: return null; // undefined, symbols and functions
        }
    }

    private static void Enter(StringifyState state, JSObject obj)
    {
        if (state.Stack.Contains(obj)) throw new JSTypeError("Converting circular structure to JSON");
        state.Stack.Add(obj);
    }

    private static string SerializeObject(StringifyState state, JSObject obj)
    {
        Enter(state, obj);
        var stepback = state.Indent;
        state.Indent += state.Gap;
        var keys = state.PropertyList ?? obj.OwnPropertyEntries()
            .Where(e => e.Value.Enumerable && !e.Key.StartsWith("@@sym:", StringComparison.Ordinal)).Select(e => e.Key).ToList();
        var parts = new List<string>();
        foreach (var key in keys)
        {
            var text = SerializeProperty(state, obj, key, obj.TsClrGet(key));
            if (text == null) continue;
            parts.Add(EscapeString(key) + (state.Gap.Length > 0 ? ": " : ":") + text);
        }
        string result;
        if (parts.Count == 0) result = "{}";
        else if (state.Gap.Length == 0) result = "{" + string.Join(",", parts) + "}";
        else result = "{\n" + state.Indent + string.Join(",\n" + state.Indent, parts) + "\n" + stepback + "}";
        state.Stack.RemoveAt(state.Stack.Count - 1);
        state.Indent = stepback;
        return result;
    }

    private static string SerializeArray(StringifyState state, JSArray arr)
    {
        Enter(state, arr);
        var stepback = state.Indent;
        state.Indent += state.Gap;
        var parts = new List<string>();
        for (var i = 0; i < arr.ArrayLength; i++)
            parts.Add(SerializeProperty(state, arr, i.ToString(CultureInfo.InvariantCulture), arr.GetIndex(i)) ?? "null");
        string result;
        if (parts.Count == 0) result = "[]";
        else if (state.Gap.Length == 0) result = "[" + string.Join(",", parts) + "]";
        else result = "[\n" + state.Indent + string.Join(",\n" + state.Indent, parts) + "\n" + stepback + "]";
        state.Stack.RemoveAt(state.Stack.Count - 1);
        state.Indent = stepback;
        return result;
    }

    [JSExport("parse")]
    public static JSValue ParseExport(JSValue[] args)
    {
        var text = args.Length > 0 ? args[0].ToStringJS() : "undefined";
        JSValue result;
        try
        {
            using var doc = JsonDocument.Parse(text, new JsonDocumentOptions { MaxDepth = 10000 });
            result = ConvertJsonElement(doc.RootElement);
        }
        catch (JsonException e)
        {
            throw new JSSyntaxError($"Unexpected token in JSON: {e.Message}");
        }

        if (args.Length > 1 && args[1].IsCallable)
        {
            var root = Environment.Realm.Current.CreateObject();
            root.TsClrSet("", result);
            return Revive(args[1], root, "");
        }
        return result;
    }

    // ES §25.5.1.1 InternalizeJSONProperty
    private static JSValue Revive(JSValue reviver, JSObject holder, string key)
    {
        var value = holder.TsClrGet(key);
        if (value.Type == JSType.Object && value.AsObject() is { } obj)
        {
            if (value.AsArray() is { } arr)
            {
                for (var i = 0; i < arr.ArrayLength; i++)
                {
                    var name = i.ToString(CultureInfo.InvariantCulture);
                    var revived = Revive(reviver, arr, name);
                    if (revived.Type == JSType.Undefined) arr.TsClrDelete(name); else arr.TsClrSet(name, revived);
                }
            }
            else
            {
                foreach (var name in obj.OwnPropertyEntries().Where(e => e.Value.Enumerable).Select(e => e.Key).ToList())
                {
                    var revived = Revive(reviver, obj, name);
                    if (revived.Type == JSType.Undefined) obj.TsClrDelete(name); else obj.TsClrSet(name, revived);
                }
            }
        }
        return JSValue.CallFunc(reviver, JSValue.FromObject(holder), new[] { JSValue.FromString(key), value });
    }

    private static string EscapeString(string s)
    {
        var sb = new StringBuilder("\"");
        for (var i = 0; i < s.Length; i++)
        {
            var c = s[i];
            switch (c)
            {
                case '"': sb.Append("\\\""); break;
                case '\\': sb.Append("\\\\"); break;
                case '\b': sb.Append("\\b"); break;
                case '\f': sb.Append("\\f"); break;
                case '\n': sb.Append("\\n"); break;
                case '\r': sb.Append("\\r"); break;
                case '\t': sb.Append("\\t"); break;
                default:
                    if (char.IsHighSurrogate(c) && i + 1 < s.Length && char.IsLowSurrogate(s[i + 1]))
                        sb.Append(c).Append(s[++i]);
                    else if (c < 0x20 || char.IsSurrogate(c)) // half of a surrogate pair is escaped, as it has no UTF-8 form
                        sb.Append($"\\u{(int)c:x4}");
                    else
                        sb.Append(c);
                    break;
            }
        }
        sb.Append('"');
        return sb.ToString();
    }

    private static JSValue ConvertJsonElement(JsonElement element)
    {
        var realm = Environment.Realm.Current;
        switch (element.ValueKind)
        {
            case JsonValueKind.Null:
                return JSValue.Null;
            case JsonValueKind.True:
                return JSValue.True;
            case JsonValueKind.False:
                return JSValue.False;
            case JsonValueKind.Number:
                return JSValue.FromDouble(element.GetDouble());
            case JsonValueKind.String:
                return JSValue.FromString(element.GetString() ?? "");
            case JsonValueKind.Array:
                var arr = realm.CreateArray();
                foreach (var item in element.EnumerateArray())
                    arr.Push(ConvertJsonElement(item));
                return arr;
            case JsonValueKind.Object:
                var obj = realm.CreateObject();
                foreach (var prop in element.EnumerateObject())
                    obj.TsClrSet(prop.Name, ConvertJsonElement(prop.Value));
                return obj;
            default:
                return JSValue.Undefined;
        }
    }
}
