namespace TsClr.Runtime.Builtins;

/// <summary>
/// Error, TypeError, RangeError, ReferenceError constructors.
/// Spec reference: 08-standard-library.md §3.15
/// </summary>
public static class ErrorConstructor
{
    public static void Install(Environment.Realm realm)
    {
        var errorProto = CreateErrorPrototype(realm, "Error");
        _errorPrototype = errorProto;
        var typeErrorProto = CreateErrorPrototype(realm, "TypeError");
        typeErrorProto.Prototype = errorProto;
        var rangeErrorProto = CreateErrorPrototype(realm, "RangeError");
        rangeErrorProto.Prototype = errorProto;
        var refErrorProto = CreateErrorPrototype(realm, "ReferenceError");
        refErrorProto.Prototype = errorProto;
        var syntaxErrorProto = CreateErrorPrototype(realm, "SyntaxError");
        syntaxErrorProto.Prototype = errorProto;

        InstallConstructor(realm, "Error", errorProto);
        InstallConstructor(realm, "TypeError", typeErrorProto);
        InstallConstructor(realm, "RangeError", rangeErrorProto);
        InstallConstructor(realm, "ReferenceError", refErrorProto);
        InstallConstructor(realm, "SyntaxError", syntaxErrorProto);
    }

    private static JSObject CreateErrorPrototype(Environment.Realm realm, string name)
    {
        var proto = realm.CreateObject();
        proto.Set(new JSString("name"), new JSString(name));
        proto.Set(new JSString("message"), new JSString(""));

        proto.DefineMethod("toString", (thisArg, _) =>
        {
            var errorName = thisArg.Get(new JSString("name")).ToStringJS();
            var message = thisArg.Get(new JSString("message")).ToStringJS();
            if (message.Length == 0) return new JSString(errorName);
            return new JSString($"{errorName}: {message}");
        });

        return proto;
    }

    private static JSObject? _errorPrototype;

    internal static JSObject? ErrorPrototype => _errorPrototype;

    private static void InstallConstructor(Environment.Realm realm, string name, JSObject proto)
    {
        var ctor = new JSFunction(
            callTarget: (thisArg, args) =>
            {
                // When called as a function (not new), still create an error object
                var obj = realm.CreateObject();
                obj.Prototype = proto;
                var message = args.Length > 0 && !args[0].IsNullOrUndefined
                    ? args[0].ToStringJS() : "";
                obj.Set(new JSString("message"), new JSString(message));
                if (args.Length > 1)
                {
                    var options = args[1];
                    if (options.Type == JSType.Object)
                    {
                        var cause = options.Get(new JSString("cause"));
                        if (!cause.IsNullOrUndefined)
                            obj.Set(new JSString("cause"), cause);
                    }
                }
                obj.Set(new JSString("stack"), new JSString(BuildStack(name, message)));
                return obj;
            },
            constructTarget: (args, newTarget) =>
            {
                var obj = realm.CreateObject();
                obj.Prototype = proto;
                var message = args.Length > 0 && !args[0].IsNullOrUndefined
                    ? args[0].ToStringJS() : "";
                obj.Set(new JSString("message"), new JSString(message));
                if (args.Length > 1)
                {
                    var options = args[1];
                    if (options.Type == JSType.Object)
                    {
                        var cause = options.Get(new JSString("cause"));
                        if (!cause.IsNullOrUndefined)
                            obj.Set(new JSString("cause"), cause);
                    }
                }
                obj.Set(new JSString("stack"), new JSString(BuildStack(name, message)));
                return obj;
            },
            name: name,
            length: 1
        );

        ctor.Set(new JSString("prototype"), proto);
        proto.Set(new JSString("constructor"), ctor);

        // Error.isError — only on the base Error constructor
        if (name == "Error")
        {
            ctor.DefineMethod("isError", (_, args) =>
            {
                if (args.Length == 0) return JSValue.False;
                var val = args[0];
                if (val is not JSObject obj) return JSValue.False;
                // Walk prototype chain looking for Error.prototype
                var current = obj.Prototype;
                while (current is JSObject currentObj)
                {
                    if (ReferenceEquals(currentObj, _errorPrototype))
                        return JSValue.True;
                    current = currentObj.Prototype;
                }
                return JSValue.False;
            }, 1);
        }

        realm.GlobalObject.Set(new JSString(name), ctor);
    }

    /// <summary>
    /// Build a JS-style stack trace from the .NET call stack,
    /// mapping compiled method names back to TypeScript function names.
    /// </summary>
    private static string BuildStack(string errorName, string message)
    {
        var sb = new System.Text.StringBuilder();
        sb.AppendLine($"{errorName}: {message}");

        var trace = new System.Diagnostics.StackTrace(true);
        foreach (var frame in trace.GetFrames())
        {
            var method = frame.GetMethod();
            if (method == null) continue;
            var declaringType = method.DeclaringType?.FullName ?? "";

            // Only include frames from compiled TypeScript modules
            if (!declaringType.StartsWith("TsClr.Modules.")) continue;

            var funcName = method.Name;
            var displayName = funcName == "$Initialize" ? "<module>" : funcName;
            if (displayName.StartsWith("$")) displayName = displayName.TrimStart('$');

            // Look up source location from compiled source map
            var sourceLoc = SourceMapRegistry.Lookup(declaringType, funcName);
            if (sourceLoc != null)
                sb.AppendLine($"    at {displayName} ({sourceLoc})");
            else
                sb.AppendLine($"    at {displayName} ({declaringType.Replace("TsClr.Modules.", "")})");
        }

        return sb.ToString().TrimEnd();
    }
}
