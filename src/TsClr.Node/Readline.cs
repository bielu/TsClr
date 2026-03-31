using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;

namespace TsClr.Node;

/// <summary>
///   import readline from 'readline';
///   const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
///   rl.question("Name? ", (answer) => { console.log(answer); rl.close(); });
/// </summary>
[JSExport(Module = "readline")]
public static class Readline
{
    public static ReadlineInterface CreateInterface(JSValue[] args) => new();
}

[JSExport]
public class ReadlineInterface : JSObject
{
    private bool _closed;

    public void Question(JSValue[] args)
    {
        var prompt = args.Length > 0 ? args[0].ToStringJS() : "";
        var callback = args.Length > 1 ? args[1] : JSValue.Undefined;

        Console.Write(prompt);
        var answer = Console.ReadLine() ?? "";

        if (callback.IsCallable)
        {
            callback.Call(JSValue.Undefined, [JSValue.FromString(answer)]);
        }
    }

    public void Close()
    {
        _closed = true;
    }

    public ReadlineInterface On(string eventName, JSValue fn)
    {
        // Stub — basic event support
        return this;
    }
}
