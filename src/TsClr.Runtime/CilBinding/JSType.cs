namespace TsClr.Runtime.CilBinding;

/// <summary>
/// ECMAScript language type tags (ES §6.1).
/// </summary>
public enum JSType : byte
{
    Undefined = 0,
    Null = 1,
    Boolean = 2,
    Number = 3,
    String = 4,
    Symbol = 5,
    BigInt = 6,
    Object = 7,
}
