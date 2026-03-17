namespace TsClr.Runtime;

public sealed class JSUndefined : JSValue
{
    public static readonly JSUndefined Instance = new();
    private JSUndefined() { }

    public override JSType Type => JSType.Undefined;
    public override bool ToBoolean() => false;
    public override double ToNumber() => double.NaN;
    public override string ToStringJS() => "undefined";
}
