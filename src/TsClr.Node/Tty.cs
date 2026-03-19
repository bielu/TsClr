using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;

namespace TsClr.Node;

/// <summary>
/// Minimal tty module — enough for debug and chalk to work.
/// </summary>
[JSExport(Module = "tty")]
public static class Tty
{
    public static bool IsatTTY(double fd) => false; // Not a terminal in AOT mode

    [JSExport("isatty")]
    public static bool IsAtty(double fd) => false;

    public static JSValue ReadStream => JSValue.Undefined;
    public static JSValue WriteStream => JSValue.Undefined;
}
