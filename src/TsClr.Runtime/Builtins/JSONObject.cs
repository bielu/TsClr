using System.Globalization;
using System.Text;
using System.Text.Json;

namespace TsClr.Runtime.Builtins;

/// <summary>
/// JSON.stringify and JSON.parse built-ins.
/// </summary>
public static class JSONObject
{
    public static JSObject Create()
    {
        var json = new JSObject();

        // JSON.stringify(value)
        json.DefineMethod("stringify", (_, args) =>
        {
            if (args.Length == 0) return JSValue.Undefined;
            var value = args[0];
            var result = Stringify(value);
            if (result == null) return JSValue.Undefined;
            return new JSString(result);
        }, 1);

        // JSON.parse(text)
        json.DefineMethod("parse", (_, args) =>
        {
            if (args.Length == 0)
                throw new JSException(JSValue.FromString("SyntaxError: Unexpected end of JSON input"));

            var text = args[0].ToStringJS();
            try
            {
                using var doc = JsonDocument.Parse(text);
                return ConvertJsonElement(doc.RootElement);
            }
            catch (JsonException)
            {
                throw new JSException(JSValue.FromString("SyntaxError: Unexpected token in JSON"));
            }
        }, 1);

        return json;
    }

    private static string? Stringify(JSValue value)
    {
        if (value.IsNullOrUndefined)
        {
            if (value.Type == JSType.Null) return "null";
            return null; // undefined returns undefined from stringify
        }

        if (value.Type == JSType.Boolean)
            return value.ToBoolean() ? "true" : "false";

        if (value.Type == JSType.Number)
        {
            var num = value.AsNumber();
            if (double.IsNaN(num) || double.IsInfinity(num))
                return "null";
            return num.ToString("G", CultureInfo.InvariantCulture);
        }

        if (value.Type == JSType.String)
            return EscapeString(value.AsString());

        if (value.Type == JSType.Object && value.AsObject() is JSArray arr)
        {
            var sb = new StringBuilder("[");
            for (int i = 0; i < arr.ArrayLength; i++)
            {
                if (i > 0) sb.Append(',');
                var elem = Stringify(arr.GetIndex(i));
                sb.Append(elem ?? "null");
            }
            sb.Append(']');
            return sb.ToString();
        }

        if (value.IsCallable)
            return null; // functions are omitted

        if (value.Type == JSType.Object && value.AsObject() is JSObject obj)
        {
            var sb = new StringBuilder("{");
            bool first = true;
            foreach (var entry in obj.OwnPropertyEntries())
            {
                if (!entry.Value.Enumerable) continue;
                var val = entry.Value.Value ?? JSValue.Undefined;
                if (val.IsCallable || val.Type == JSType.Undefined) continue;

                var stringified = Stringify(val);
                if (stringified == null) continue;

                if (!first) sb.Append(',');
                first = false;
                sb.Append(EscapeString(entry.Key));
                sb.Append(':');
                sb.Append(stringified);
            }
            sb.Append('}');
            return sb.ToString();
        }

        return null;
    }

    private static string EscapeString(string s)
    {
        var sb = new StringBuilder("\"");
        foreach (var c in s)
        {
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
                    if (c < 0x20)
                        sb.Append($"\\u{(int)c:X4}");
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
                    obj.Set(prop.Name, ConvertJsonElement(prop.Value));
                return obj;
            default:
                return JSValue.Undefined;
        }
    }
}
