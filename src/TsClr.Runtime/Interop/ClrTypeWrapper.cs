using System.Reflection;
using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;

namespace TsClr.Runtime.Interop;

/// <summary>
/// Wraps a .NET System.Type as a callable JSFunction with static members.
/// new WrappedType(...) creates an instance, WrappedType.StaticMethod() calls static methods.
/// </summary>
public static class ClrTypeWrapper
{
    private static readonly Dictionary<Type, JSValue> _typeCache = new();

    public static JSValue Wrap(Type type)
    {
        if (_typeCache.TryGetValue(type, out var cached))
            return cached;

        var result = WrapType(type);
        _typeCache[type] = result;
        return result;
    }

    private static JSValue WrapType(Type type)
    {
        if (type.IsEnum)
            return WrapEnum(type);

        // Create a constructor function that wraps .NET constructors
        var ctor = new JSFunction(
            (thisArg, args) => CallStaticOrFallback(type, args),
            (args, newTarget) => Construct(type, args),
            type.Name,
            0
        );

        // Install static members on the constructor
        InstallStaticMembers(ctor, type);

        return JSValue.FromObject(ctor);
    }

    private static JSValue WrapEnum(Type enumType)
    {
        var obj = new JSObject();
        foreach (var name in Enum.GetNames(enumType))
        {
            var value = Convert.ToDouble(Enum.Parse(enumType, name));
            obj.TsClrSet(name, JSValue.FromDouble(value));
        }
        return JSValue.FromObject(obj);
    }

    /// <summary>
    /// When called without 'new': try static methods or return the type itself.
    /// For types like Convert.ToString(255, 16), the type acts as a namespace of static methods.
    /// </summary>
    private static JSValue CallStaticOrFallback(Type type, JSValue[] args)
    {
        // If no args, return the type wrapper itself (for typeof checks etc.)
        return JSValue.Undefined;
    }

    /// <summary>
    /// When called with 'new': invoke the .NET constructor.
    /// </summary>
    private static JSObject Construct(Type type, JSValue[] args)
    {
        try
        {
            var ctors = type.GetConstructors(BindingFlags.Public | BindingFlags.Instance);
            var best = SelectBestOverload(ctors.Select(c => (MethodBase)c).ToArray(), args);

            object? instance;
            if (best != null)
            {
                var clrArgs = MarshalArguments(best.GetParameters(), args);
                instance = ((ConstructorInfo)best).Invoke(clrArgs);
            }
            else if (args.Length == 0)
            {
                // Try parameterless constructor or Activator
                instance = Activator.CreateInstance(type);
            }
            else
            {
                throw new JSTypeError($"No matching constructor found for {type.Name} with {args.Length} arguments");
            }

            return ClrObjectWrapper.Wrap(instance!, type);
        }
        catch (TargetInvocationException ex)
        {
            throw new JSTypeError(ex.InnerException?.Message ?? ex.Message);
        }
    }

    private static void InstallStaticMembers(JSFunction target, Type type)
    {
        var flags = BindingFlags.Public | BindingFlags.Static | BindingFlags.FlattenHierarchy;

        // Static methods — group by name for overload resolution
        var methodGroups = type.GetMethods(flags)
            .Where(m => !m.IsSpecialName) // skip property getters/setters
            .GroupBy(m => m.Name);

        foreach (var group in methodGroups)
        {
            var methods = group.ToArray();
            var name = group.Key;

            target.DefineMethod(name, (_, args) =>
            {
                return InvokeStaticMethod(type, methods, args);
            });
        }

        // Static properties — install as getter-based property descriptors
        foreach (var prop in type.GetProperties(flags))
        {
            if (prop.GetMethod != null)
            {
                var propInfo = prop; // capture for closure
                var getter = new JSNativeFunction((_, _) =>
                {
                    try
                    {
                        var value = propInfo.GetValue(null);
                        return MarshalToJS(value, propInfo.PropertyType);
                    }
                    catch (TargetInvocationException ex)
                    {
                        throw new JSTypeError(ex.InnerException?.Message ?? ex.Message);
                    }
                });
                target.DefineOwnProperty(prop.Name, new PropertyDescriptor
                {
                    Getter = getter,
                    Enumerable = true,
                    Configurable = true,
                });
            }
        }

        // Static fields (constants, readonly)
        foreach (var field in type.GetFields(flags))
        {
            if (field.IsLiteral || field.IsInitOnly)
            {
                var value = field.GetValue(null);
                target.TsClrSet(field.Name, MarshalToJS(value, field.FieldType));
            }
        }

        // Nested types (e.g., Environment.SpecialFolder)
        foreach (var nested in type.GetNestedTypes(BindingFlags.Public))
        {
            target.TsClrSet(nested.Name, Wrap(nested));
        }
    }

    private static JSValue InvokeStaticMethod(Type type, MethodInfo[] overloads, JSValue[] args)
    {
        try
        {
            var best = SelectBestOverload(overloads.Select(m => (MethodBase)m).ToArray(), args);
            if (best == null)
                throw new JSTypeError($"No matching overload for {type.Name}.{overloads[0].Name} with {args.Length} arguments");

            var clrArgs = MarshalArguments(best.GetParameters(), args);
            var result = ((MethodInfo)best).Invoke(null, clrArgs);
            return MarshalToJS(result, ((MethodInfo)best).ReturnType);
        }
        catch (TargetInvocationException ex)
        {
            throw new JSTypeError(ex.InnerException?.Message ?? ex.Message);
        }
    }

    // === Overload Resolution ===

    internal static MethodBase? SelectBestOverload(MethodBase[] candidates, JSValue[] args)
    {
        // Filter by parameter count (allowing params arrays)
        var matching = candidates
            .Where(m =>
            {
                var ps = m.GetParameters();
                var required = ps.Count(p => !p.IsOptional && !p.HasDefaultValue && !IsParamsArray(p));
                var total = ps.Length;
                var hasParams = ps.Length > 0 && IsParamsArray(ps[^1]);
                if (hasParams) return args.Length >= required;
                return args.Length >= required && args.Length <= total;
            })
            .OrderBy(m =>
            {
                // Prefer exact parameter count match
                var ps = m.GetParameters();
                return Math.Abs(ps.Length - args.Length) * 10 + ScoreOverload(ps, args);
            })
            .ToArray();

        return matching.FirstOrDefault();
    }

    private static int ScoreOverload(ParameterInfo[] parameters, JSValue[] args)
    {
        var score = 0;
        for (var i = 0; i < Math.Min(parameters.Length, args.Length); i++)
        {
            var paramType = parameters[i].ParameterType;
            var arg = args[i];

            // Exact type matches score 0, conversions score higher
            if (paramType == typeof(string) && arg.IsString) score += 0;
            else if (paramType == typeof(int) && arg.Type == JSType.Number) score += 0;
            else if (paramType == typeof(double) && arg.Type == JSType.Number) score += 0;
            else if (paramType == typeof(bool) && arg.Type == JSType.Boolean) score += 0;
            else if (paramType == typeof(object)) score += 1; // Generic object param
            else score += 2; // Needs conversion
        }
        return score;
    }

    private static bool IsParamsArray(ParameterInfo p)
        => p.GetCustomAttribute<ParamArrayAttribute>() != null;

    // === Marshalling ===

    internal static object?[] MarshalArguments(ParameterInfo[] parameters, JSValue[] args)
    {
        var result = new object?[parameters.Length];
        for (var i = 0; i < parameters.Length; i++)
        {
            if (i < args.Length)
                result[i] = MarshalToClr(args[i], parameters[i].ParameterType);
            else if (parameters[i].HasDefaultValue)
                result[i] = parameters[i].DefaultValue;
            else
                result[i] = GetDefault(parameters[i].ParameterType);
        }
        return result;
    }

    internal static object? MarshalToClr(JSValue value, Type targetType)
    {
        if (value.IsNullOrUndefined)
            return targetType.IsValueType ? Activator.CreateInstance(targetType) : null;

        // Unwrap CLR object wrappers
        if (value.Type == JSType.Object && value.AsObject() is ClrObjectWrapper wrapper)
            return wrapper.ClrObject;

        if (targetType == typeof(string))
            return value.ToStringJS();
        if (targetType == typeof(int))
            return (int)value.ToNumber();
        if (targetType == typeof(long))
            return (long)value.ToNumber();
        if (targetType == typeof(double))
            return value.ToNumber();
        if (targetType == typeof(float))
            return (float)value.ToNumber();
        if (targetType == typeof(bool))
            return value.ToBoolean();
        if (targetType == typeof(byte))
            return (byte)value.ToNumber();
        if (targetType == typeof(char))
        {
            var s = value.ToStringJS();
            return s.Length > 0 ? s[0] : '\0';
        }
        if (targetType == typeof(object))
        {
            // Best-effort: return the most natural CLR type
            return value.Type switch
            {
                JSType.Number => (object)value.ToNumber(),
                JSType.String => value.ToStringJS(),
                JSType.Boolean => value.ToBoolean(),
                JSType.Null => null,
                JSType.Undefined => null,
                _ => value.ToStringJS(),
            };
        }
        if (targetType.IsEnum)
        {
            if (value.Type == JSType.Number)
                return Enum.ToObject(targetType, (int)value.ToNumber());
            if (value.IsString)
                return Enum.Parse(targetType, value.ToStringJS());
        }
        if (targetType.IsArray && targetType.GetElementType() is { } elemType)
        {
            if (value.AsArray() is { } jsArr)
            {
                var arr = Array.CreateInstance(elemType, jsArr.ArrayLength);
                for (var i = 0; i < jsArr.ArrayLength; i++)
                    arr.SetValue(MarshalToClr(jsArr.GetIndex(i), elemType), i);
                return arr;
            }
        }

        // Last resort: try ToString
        return value.ToStringJS();
    }

    internal static JSValue MarshalToJS(object? value, Type declaredType)
    {
        if (value == null)
            return declaredType == typeof(void) ? JSValue.Undefined : JSValue.Null;

        var type = value.GetType();

        if (type == typeof(string))
            return JSValue.FromString((string)value);
        if (type == typeof(bool))
            return JSValue.FromBool((bool)value);
        if (type == typeof(int))
            return JSValue.FromDouble((int)value);
        if (type == typeof(long))
            return JSValue.FromDouble((long)value);
        if (type == typeof(double))
            return JSValue.FromDouble((double)value);
        if (type == typeof(float))
            return JSValue.FromDouble((float)value);
        if (type == typeof(byte))
            return JSValue.FromDouble((byte)value);
        if (type == typeof(char))
            return JSValue.FromString(value.ToString()!);
        if (type == typeof(decimal))
            return JSValue.FromDouble((double)(decimal)value);

        // Enums → number
        if (type.IsEnum)
            return JSValue.FromDouble(Convert.ToDouble(value));

        // Arrays → JSArray
        if (value is Array array)
        {
            var jsArr = new JSArray();
            foreach (var item in array)
                jsArr.Push(MarshalToJS(item, typeof(object)));
            return JSValue.FromObject(jsArr);
        }

        // Everything else → wrap as CLR object
        return JSValue.FromObject(ClrObjectWrapper.Wrap(value, type));
    }

    private static object? GetDefault(Type type)
        => type.IsValueType ? Activator.CreateInstance(type) : null;
}
