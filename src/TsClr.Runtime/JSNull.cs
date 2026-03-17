namespace TsClr.Runtime;

public sealed class JSNull : JSValue
{
    public static readonly JSNull Instance = new();
    private JSNull() { }

    public override JSType Type => JSType.Null;
    public override bool ToBoolean() => false;
    public override double ToNumber() => 0;
    public override string ToStringJS() => "null";
}
