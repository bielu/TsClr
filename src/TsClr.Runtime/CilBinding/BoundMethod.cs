using System.Reflection;

namespace TsClr.Runtime.CilBinding;

/// <summary>
/// Calls the C# members behind built-in objects (Map.set, AbortSignal.aborted) through typed delegates. Reflection costs
/// several times as much, for the call and for the boxed result. A delegate is made on the first call, since most members are never used.
/// </summary>
internal static class BoundMethod
{
    /// <summary>The method as a function of its object and the script's arguments, or null when it does not take them as JSValue[]</summary>
    public static Func<object, JSValue[], JSValue>? ForArguments(MethodInfo method)
    {
        if (method.IsStatic || method.DeclaringType!.IsValueType || method.ContainsGenericParameters) return null;
        if (method.GetParameters() is not [{ ParameterType: var parameter }] || parameter != typeof(JSValue[])) return null;

        Func<object, JSValue[], JSValue>? call = null;
        return (target, args) => (call ??= Make<Func<object, JSValue[], JSValue>>(
            method.ReturnType == typeof(void) ? nameof(WithoutResult) : nameof(WithResult), method))(target, args);
    }

    /// <summary>A property as a function of its object</summary>
    public static Func<object, JSValue> Getter(PropertyInfo property)
    {
        var method = property.GetMethod!;
        if (method.IsStatic || method.DeclaringType!.IsValueType || method.ContainsGenericParameters)
            return target => JSBindingRegistry.ConvertToJSValue(property.GetValue(target));

        Func<object, JSValue>? get = null;
        return target => (get ??= Make<Func<object, JSValue>>(nameof(Property), method))(target);
    }

    /// <summary>A constructor as a function of the script's arguments, each converted to the type of its parameter</summary>
    /// <summary>Constructors that scripts call often, called directly: reflection boxes, copies the arguments and costs a lot more</summary>
    private static readonly Dictionary<Type, Func<JSValue[], object>> Direct = new()
    {
        [typeof(Builtins.Set)] = args => new Builtins.Set(args),
        [typeof(Builtins.Map)] = args => new Builtins.Map(args),
        [typeof(Builtins.Date)] = args => new Builtins.Date(args),
        [typeof(Builtins.Error)] = args => new Builtins.Error(args),
        [typeof(Builtins.TypeError)] = args => new Builtins.TypeError(args),
        [typeof(Builtins.RangeError)] = args => new Builtins.RangeError(args),
        [typeof(Builtins.ReferenceError)] = args => new Builtins.ReferenceError(args),
        [typeof(Builtins.SyntaxError)] = args => new Builtins.SyntaxError(args),
    };

    public static Func<JSValue[], object> Constructor(ConstructorInfo constructor)
    {
        if (constructor.GetParameters() is [{ ParameterType: var only }] && only == typeof(JSValue[])
            && Direct.TryGetValue(constructor.DeclaringType!, out var direct)) return direct;
        var parameters = Array.ConvertAll(constructor.GetParameters(), p => p.ParameterType);
        ConstructorInvoker? invoker = null;
        return args =>
        {
            var converted = new object?[parameters.Length];
            for (var i = 0; i < converted.Length; i++)
                converted[i] = JSBindingRegistry.ConvertFromJSValue(i < args.Length ? args[i] : JSValue.Undefined, parameters[i], args, i);
            return (invoker ??= ConstructorInvoker.Create(constructor)).Invoke(converted.AsSpan());
        };
    }

    private static T Make<T>(string shape, MethodInfo method) where T : Delegate
    {
        var types = shape == nameof(WithoutResult) ? new[] { method.DeclaringType! } : [method.DeclaringType!, method.ReturnType];
        return (T)typeof(BoundMethod).GetMethod(shape, BindingFlags.NonPublic | BindingFlags.Static)!
            .MakeGenericMethod(types).Invoke(null, [method])!;
    }

    private static Func<object, JSValue[], JSValue> WithResult<TTarget, TResult>(MethodInfo method) where TTarget : class
    {
        var call = method.CreateDelegate<Func<TTarget, JSValue[], TResult>>();
        return (target, args) => Convert(call((TTarget)target, args));
    }

    private static Func<object, JSValue[], JSValue> WithoutResult<TTarget>(MethodInfo method) where TTarget : class
    {
        var call = method.CreateDelegate<Action<TTarget, JSValue[]>>();
        return (target, args) =>
        {
            call((TTarget)target, args);
            return JSValue.Undefined;
        };
    }

    private static Func<object, JSValue> Property<TTarget, TResult>(MethodInfo getter) where TTarget : class
    {
        var call = getter.CreateDelegate<Func<TTarget, TResult>>();
        return target => Convert(call((TTarget)target));
    }

    /// <summary>The compiler settles these tests for each value type, so nothing is boxed</summary>
    private static JSValue Convert<T>(T value)
    {
        if (typeof(T) == typeof(JSValue)) return (JSValue)(object)value!;
        if (typeof(T) == typeof(bool)) return JSValue.FromBool((bool)(object)value!);
        if (typeof(T) == typeof(double)) return JSValue.FromDouble((double)(object)value!);
        if (typeof(T) == typeof(int)) return JSValue.FromDouble((int)(object)value!);
        return JSBindingRegistry.ConvertToJSValue(value);
    }
}
