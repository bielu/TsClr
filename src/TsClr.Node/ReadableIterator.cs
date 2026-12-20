using TsClr.Runtime.Async;
using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;

namespace TsClr.Node;

/// <summary>for await (const chunk of readable): hands out the chunks in order, and ends or throws as the stream does</summary>
internal static class ReadableIterator
{
    public static JSObject Of(NodeReadable stream)
    {
        var chunks = new Queue<JSValue>();
        var waiting = new Queue<JSPromise>();
        var ended = false;
        JSValue? error = null;

        static JSValue Result(JSValue value, bool done)
        {
            var result = Realm.Current.CreateObject();
            result.TsClrSet("value", value);
            result.TsClrSet("done", done);
            return result;
        }

        void Settle(JSPromise next)
        {
            if (chunks.Count > 0) next.Resolve(Result(chunks.Dequeue(), false));
            else if (error is { } reason)
            {
                error = null;
                next.Reject(reason);
            }
            else next.Resolve(Result(JSValue.Undefined, true));
        }

        void Listen(string name, Action<JSValue> action) => stream.On(name, JSValue.FromObject(new JSNativeFunction((_, args) =>
        {
            action(args.Length > 0 ? args[0] : JSValue.Undefined);
            while (waiting.Count > 0 && (chunks.Count > 0 || ended)) Settle(waiting.Dequeue());
            return JSValue.Undefined;
        })));

        Listen("error", reason =>
        {
            if (!ended) error = reason;
            ended = true;
        });
        Listen("data", chunk =>
        {
            if (!ended) chunks.Enqueue(chunk);
        });
        Listen("end", _ => ended = true);
        Listen("close", _ => ended = true);

        var iterator = Realm.Current.CreateObject();
        iterator.DefineMethod("next", (_, _) =>
        {
            var next = new JSPromise();
            if (chunks.Count > 0 || ended) Settle(next);
            else waiting.Enqueue(next);
            return JSValue.FromObject(next);
        }, 0);
        iterator.DefineMethod("return", (_, args) =>
        {
            ended = true;
            chunks.Clear();
            stream.Destroy([]);
            return JSValue.FromObject(JSPromise.Resolved(Result(args.Length > 0 ? args[0] : JSValue.Undefined, true)));
        }, 0);
        iterator.DefineMethod(JSSymbol.AsyncIterator.PropertyKey, (self, _) => self, 0);
        return iterator;
    }
}
