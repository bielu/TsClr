namespace TsClr.Runtime;

public sealed class JSBoolean : JSValue
{
    public new static readonly JSBoolean True = new(true);
    public new static readonly JSBoolean False = new(false);

    public bool Value { get; }

    private JSBoolean(bool value) => Value = value;

    public override JSType Type => JSType.Boolean;
    public override bool ToBoolean() => Value;
    public override double ToNumber() => Value ? 1.0 : 0.0;
    public override string ToStringJS() => Value ? "true" : "false";
}
