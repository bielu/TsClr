namespace TsClr.Runtime;

/// <summary>
/// Root type for all JavaScript values at runtime.
/// Spec reference: 02-type-system.md §2
/// </summary>
public abstract class JSValue
{
    // === Singletons ===
    public static readonly JSValue Undefined = JSUndefined.Instance;
    public static readonly JSValue Null = JSNull.Instance;
    public static readonly JSValue True = JSBoolean.True;
    public static readonly JSValue False = JSBoolean.False;

    // === Type tag ===
    public abstract JSType Type { get; }

    // === Type conversions (ES §7.1) ===
    public abstract bool ToBoolean();
    public abstract double ToNumber();
    public abstract string ToStringJS();

    public virtual JSValue ToPrimitive(string hint = "default")
        => this; // primitives return themselves

    // === Property access (ES §7.3) ===
    public virtual JSValue Get(JSValue propertyKey)
        => Undefined;

    public virtual bool Set(JSValue propertyKey, JSValue value)
        => false;

    public virtual bool Delete(JSValue propertyKey)
        => true;

    public virtual bool Has(JSValue propertyKey)
        => false;

    // === Call / Construct ===
    public virtual JSValue Call(JSValue thisArg, JSValue[] args)
        => throw new JSTypeError($"{ToStringJS()} is not a function");

    public virtual JSValue Construct(JSValue[] args, JSValue? newTarget = null)
        => throw new JSTypeError($"{ToStringJS()} is not a constructor");

    // === Identity helpers ===
    public bool IsNullOrUndefined => Type == JSType.Undefined || Type == JSType.Null;
    public bool IsCallable => this is JSFunction;

    // === Boxing helpers ===
    public static JSValue FromBool(bool b) => b ? True : False;
    public static JSValue FromDouble(double d) => new JSNumber(d);
    public static JSValue FromString(string s) => new JSString(s);

    // === .NET interop ===
    public override string ToString() => ToStringJS();
}
