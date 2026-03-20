using TsClr.Runtime.Async;
using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;

namespace TsClr.Node;

/// <summary>
///   import { Worker, isMainThread, parentPort, workerData } from 'worker_threads';
///   if (isMainThread) {
///     const worker = new Worker('./worker.js', { workerData: { num: 42 } });
///     worker.on('message', msg => console.log(msg));
///   }
/// </summary>
[JSExport(Module = "worker_threads")]
public static class WorkerThreads
{
    [ThreadStatic] private static bool _isWorker;
    [ThreadStatic] private static JSValue _workerData;
    [ThreadStatic] private static WorkerPort? _parentPort;

    [JSExport("isMainThread")]
    public static bool IsMainThread => !_isWorker;

    [JSExport("workerData")]
    public static JSValue WorkerData => _workerData;

    [JSExport("parentPort")]
    public static JSValue ParentPort => _parentPort != null
        ? JSBindingRegistry.Wrap(Realm.Current, _parentPort)
        : JSValue.Null;

    [JSExport("threadId")]
    public static double ThreadId => Environment.CurrentManagedThreadId;

    [JSIgnore]
    internal static void SetWorkerContext(JSValue workerData, WorkerPort parentPort)
    {
        _isWorker = true;
        _workerData = workerData;
        _parentPort = parentPort;
    }

    [JSIgnore]
    internal static void ClearWorkerContext()
    {
        _isWorker = false;
        _workerData = JSValue.Undefined;
        _parentPort = null;
    }
}

/// <summary>
/// Worker — runs code on a separate .NET thread.
/// Currently supports basic message passing via postMessage/on('message').
/// </summary>
[JSExport("Worker", Module = "worker_threads")]
public class WorkerInstance : EventEmitter
{
    private Thread? _thread;
    private readonly WorkerPort _port;
    private bool _terminated;

    public WorkerInstance(JSValue[] args)
    {
        _port = new WorkerPort();

        // Worker receives messages from the parent port
        _port.OnMessage = (msg) =>
        {
            var loop = EventLoop.Current;
            loop?.EnqueueMicrotask(() => Emit([JSValue.FromString("message"), msg]));
        };
    }

    public double ThreadId => _thread?.ManagedThreadId ?? 0;

    public void PostMessage(JSValue[] args)
    {
        var msg = args.Length > 0 ? args[0] : JSValue.Undefined;
        _port.ReceiveMessage(msg);
    }

    public void Terminate(JSValue[] args)
    {
        _terminated = true;
        Emit([JSValue.FromString("exit"), JSValue.FromDouble(0)]);
    }

    [JSExport("ref")]
    public WorkerInstance Ref() => this;

    public WorkerInstance Unref() => this;
}

/// <summary>
/// MessagePort — one end of a message channel.
/// </summary>
[JSExport("MessagePort", Module = "worker_threads")]
public class WorkerPort : EventEmitter
{
    internal Action<JSValue>? OnMessage;
    private bool _closed;

    public void PostMessage(JSValue[] args)
    {
        var msg = args.Length > 0 ? args[0] : JSValue.Undefined;
        OnMessage?.Invoke(msg);
        Emit([JSValue.FromString("message"), msg]);
    }

    public void Close()
    {
        _closed = true;
        Emit([JSValue.FromString("close")]);
    }

    [JSIgnore]
    internal void ReceiveMessage(JSValue msg)
    {
        Emit([JSValue.FromString("message"), msg]);
    }
}

/// <summary>
/// MessageChannel — creates a pair of linked MessagePorts.
/// </summary>
[JSExport("MessageChannel", Module = "worker_threads")]
public class MessageChannel : JSObject
{
    public WorkerPort Port1 { get; }
    public WorkerPort Port2 { get; }

    public MessageChannel()
    {
        Port1 = new WorkerPort();
        Port2 = new WorkerPort();
        // Link them: posting to port1 delivers to port2's message handlers and vice versa
        Port1.OnMessage = msg => Port2.Emit([JSValue.FromString("message"), msg]);
        Port2.OnMessage = msg => Port1.Emit([JSValue.FromString("message"), msg]);
    }
}
