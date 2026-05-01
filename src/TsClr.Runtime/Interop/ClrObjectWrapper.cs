using System.Reflection;
using TsClr.Runtime.CilBinding;

namespace TsClr.Runtime.Interop;

/// <summary>
/// Wraps a .NET object instance as a JSObject with instance methods and properties.
/// Property access on the wrapper delegates to the .NET object via reflection.
/// </summary>
public class ClrObjectWrapper : JSObject
{
    public object ClrObject { get; }
    public Type ClrType { get; }

    private static readonly Dictionary<Type, Dictionary<string, MemberInfo[]>> _memberCache = new();

    private ClrObjectWrapper(object obj, Type type)
    {
        ClrObject = obj;
        ClrType = type;
        InstallMembers(type);
    }

    public static ClrObjectWrapper Wrap(object obj, Type type)
    {
        return new ClrObjectWrapper(obj, type);
    }

    /// <summary>
    /// Override property access to delegate to the CLR object.
    /// </summary>
    public override JSValue TsClrGet(string key)
    {
        // Check JS-side properties first (methods we installed)
        var jsValue = base.TsClrGet(key);
        if (!jsValue.IsNullOrUndefined) return jsValue;

        // Try CLR property
        var prop = ClrType.GetProperty(key, BindingFlags.Public | BindingFlags.Instance | BindingFlags.IgnoreCase);
        if (prop?.GetMethod != null)
        {
            try
            {
                var value = prop.GetValue(ClrObject);
                return ClrTypeWrapper.MarshalToJS(value, prop.PropertyType);
            }
            catch (TargetInvocationException ex)
            {
                throw new JSTypeError(ex.InnerException?.Message ?? ex.Message);
            }
        }

        // Try CLR field
        var field = ClrType.GetField(key, BindingFlags.Public | BindingFlags.Instance | BindingFlags.IgnoreCase);
        if (field != null)
        {
            var value = field.GetValue(ClrObject);
            return ClrTypeWrapper.MarshalToJS(value, field.FieldType);
        }

        return JSValue.Undefined;
    }

    /// <summary>
    /// Override property write to delegate to the CLR object.
    /// </summary>
    public override bool TsClrSet(string key, JSValue value)
    {
        var prop = ClrType.GetProperty(key, BindingFlags.Public | BindingFlags.Instance | BindingFlags.IgnoreCase);
        if (prop?.SetMethod != null)
        {
            try
            {
                prop.SetValue(ClrObject, ClrTypeWrapper.MarshalToClr(value, prop.PropertyType));
                return true;
            }
            catch { }
        }

        var field = ClrType.GetField(key, BindingFlags.Public | BindingFlags.Instance | BindingFlags.IgnoreCase);
        if (field != null && !field.IsInitOnly)
        {
            field.SetValue(ClrObject, ClrTypeWrapper.MarshalToClr(value, field.FieldType));
            return true;
        }

        // Fall through to JS-side property storage
        return base.TsClrSet(key, value);
    }

    public override string ToStringJS()
    {
        try { return ClrObject.ToString() ?? "[object ClrObject]"; }
        catch { return "[object ClrObject]"; }
    }

    private void InstallMembers(Type type)
    {
        var flags = BindingFlags.Public | BindingFlags.Instance;

        // Instance methods — group by name for overload resolution
        var methodGroups = type.GetMethods(flags)
            .Where(m => !m.IsSpecialName && m.DeclaringType != typeof(object))
            .GroupBy(m => m.Name);

        foreach (var group in methodGroups)
        {
            var methods = group.ToArray();
            var name = group.Key;
            var clrObj = ClrObject;
            var clrType = type;

            DefineMethod(name, (_, args) =>
            {
                try
                {
                    var best = ClrTypeWrapper.SelectBestOverload(
                        methods.Select(m => (MethodBase)m).ToArray(), args);
                    if (best == null)
                        throw new JSTypeError($"No matching overload for {clrType.Name}.{name} with {args.Length} arguments");

                    var clrArgs = ClrTypeWrapper.MarshalArguments(best.GetParameters(), args);
                    var result = ((MethodInfo)best).Invoke(clrObj, clrArgs);
                    return ClrTypeWrapper.MarshalToJS(result, ((MethodInfo)best).ReturnType);
                }
                catch (TargetInvocationException ex)
                {
                    throw new JSTypeError(ex.InnerException?.Message ?? ex.Message);
                }
            });
        }

        // ToString override
        DefineMethod("toString", (_, _) =>
        {
            try { return JSValue.FromString(ClrObject.ToString() ?? ""); }
            catch { return JSValue.FromString("[object ClrObject]"); }
        });
    }
}
