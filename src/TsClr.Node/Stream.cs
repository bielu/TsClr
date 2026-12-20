using System.IO;
using TsClr.Runtime.CilBinding;
using TsClr.Runtime.Environment;

namespace TsClr.Node;

/// <summary>
/// Node.js stream module — EventEmitter-based streams backed by System.IO.Stream.
/// </summary>

[JSExport("Stream", Module = "stream")]
public class NodeStream : EventEmitter { }

/// <summary>
/// Readable stream backed by a MemoryStream for buffering.
/// Data pushed via Push()/PushBytes() is buffered; consumers
/// read via events (flowing mode) or Read() (paused mode).
/// </summary>
[JSExport("Readable", Module = "stream")]
public class NodeReadable : EventEmitter
{
    private readonly Queue<JSValue> _buffer = new();
    private readonly List<JSValue> _pipeDestinations = new();
    private bool _ended;
    private bool _flowing;
    private bool _destroyed;
    private string _encoding = "utf-8";

    public NodeReadable() => DefineMethod(JSSymbol.AsyncIterator.PropertyKey, (_, _) => JSValue.FromObject(ReadableIterator.Of(this)), 0);

    public bool Readable => !_ended && !_destroyed;
    public bool ReadableEnded => _ended;
    public bool ReadableFlowing => _flowing;
    public double ReadableLength => _buffer.Count;

    public JSValue Read(JSValue[] args)
    {
        return _buffer.Count == 0 ? JSValue.Null : _buffer.Dequeue();
    }

    public override EventEmitter On(string eventName, JSValue fn)
    {
        base.On(eventName, fn);
        if (eventName == "data")
        {
            _flowing = true;
            FlushBuffer();
        }
        // If stream already ended and buffer is drained, fire end for late subscribers
        if (eventName == "end" && _ended && _buffer.Count == 0)
        {
            Emit([JSValue.FromString("end")]);
        }
        return this;
    }

    public new EventEmitter AddListener(string eventName, JSValue fn) => On(eventName, fn);

    public NodeReadable Pause()
    {
        _flowing = false;
        Emit([JSValue.FromString("pause")]);
        return this;
    }

    public NodeReadable Resume()
    {
        _flowing = true;
        Emit([JSValue.FromString("resume")]);
        FlushBuffer();
        return this;
    }

    public NodeReadable SetEncoding(string encoding) { _encoding = encoding; return this; }

    public NodeReadable Unpipe(JSValue[] args)
    {
        if (args.Length > 0 && !args[0].IsNullOrUndefined)
        {
            var dest = args[0];
            if (_pipeDestinations.Remove(dest))
                dest.TsClrGet("emit").Call(dest, [JSValue.FromString("unpipe"), JSValue.FromObject(this)]);
        }
        else
        {
            foreach (var dest in _pipeDestinations.ToArray())
                dest.TsClrGet("emit").Call(dest, [JSValue.FromString("unpipe"), JSValue.FromObject(this)]);
            _pipeDestinations.Clear();
        }
        return this;
    }

    public NodeReadable Pipe(JSValue[] args)
    {
        var dest = args.Length > 0 ? args[0] : JSValue.Undefined;
        _pipeDestinations.Add(dest);

        On("data", JSValue.FromObject(new JSNativeFunction((_, a) =>
        {
            if (!_pipeDestinations.Contains(dest)) return JSValue.Undefined;
            var chunk = a.Length > 0 ? a[0] : JSValue.Undefined;
            var writeFn = dest.TsClrGet("write");
            if (writeFn.IsCallable)
            {
                var canContinue = writeFn.Call(dest, [chunk]);
                if (canContinue.Type == JSType.Boolean && !canContinue.ToBoolean())
                    Pause();
            }
            return JSValue.Undefined;
        })));

        On("end", JSValue.FromObject(new JSNativeFunction((_, _a) =>
        {
            if (!_pipeDestinations.Contains(dest)) return JSValue.Undefined;
            var endFn = dest.TsClrGet("end");
            if (endFn.IsCallable) endFn.Call(dest);
            return JSValue.Undefined;
        })));

        var resumeFn = JSValue.FromObject(new JSNativeFunction((_, _a) => { Resume(); return JSValue.Undefined; }));
        dest.TsClrGet("on").Call(dest, [JSValue.FromString("drain"), resumeFn]);
        dest.TsClrGet("emit").Call(dest, [JSValue.FromString("pipe"), JSValue.FromObject(this)]);
        return this;
    }

    public void Destroy(JSValue[] args)
    {
        if (_destroyed) return;
        _destroyed = true;
        _buffer.Clear();
        if (args.Length > 0)
            Emit([JSValue.FromString("error"), args[0]]);
        Emit([JSValue.FromString("close")]);
    }

    /// <summary>Push a JSValue chunk. Push null to signal end of stream.</summary>
    public void Push(JSValue chunk)
    {
        if (chunk.IsNull)
        {
            _ended = true;
            if (_flowing) FlushBuffer();
            Emit([JSValue.FromString("end")]);
            return;
        }

        if (_flowing)
        {
            Emit([JSValue.FromString("data"), chunk]);
        }
        else
        {
            _buffer.Enqueue(chunk);
            Emit([JSValue.FromString("readable")]);
        }
    }

    /// <summary>Push raw bytes as a Buffer into the readable stream.</summary>
    [JSIgnore]
    public void PushBytes(byte[] data, int offset, int count)
    {
        var buf = new NodeBuffer(data, offset, count);
        Push(JSValue.FromObject(buf));
    }

    /// <summary>Wrap a .NET Stream as a NodeReadable, reading chunks asynchronously.</summary>
    [JSIgnore]
    public static NodeReadable FromStream(Stream stream, int bufferSize = 16384)
    {
        var readable = new NodeReadable();
        var loop = Runtime.Async.EventLoop.Current;

        Task.Run(async () =>
        {
            var buffer = new byte[bufferSize];
            try
            {
                int bytesRead;
                while ((bytesRead = await stream.ReadAsync(buffer, 0, buffer.Length)) > 0)
                {
                    var chunk = new byte[bytesRead];
                    Buffer.BlockCopy(buffer, 0, chunk, 0, bytesRead);
                    loop?.EnqueueMicrotask(() => readable.PushBytes(chunk, 0, chunk.Length)); // bytesRead has changed by then
                }
                loop?.EnqueueMicrotask(() => readable.Push(JSValue.Null));
            }
            catch (Exception ex)
            {
                loop?.EnqueueMicrotask(() =>
                    readable.Emit([JSValue.FromString("error"), JSValue.FromString(ex.Message)]));
            }
        });

        return readable;
    }

    /// <summary>Readable.from(iterable) — create a Readable from an array of values.</summary>
    public static NodeReadable From(JSValue[] args)
    {
        var readable = new NodeReadable();
        if (args.Length > 0 && args[0].AsArray() is { } arr)
        {
            for (var i = 0; i < arr.ArrayLength; i++)
                readable.Push(arr.GetIndex(i));
        }
        readable.Push(JSValue.Null);
        return readable;
    }

    private void FlushBuffer()
    {
        while (_buffer.Count > 0 && _flowing)
        {
            var chunk = _buffer.Dequeue();
            Emit([JSValue.FromString("data"), chunk]);
        }
    }
}

/// <summary>
/// Writable stream — base class for write destinations.
/// Subclasses override DoWrite for actual I/O.
/// Supports cork/uncork, backpressure, and callbacks.
/// </summary>
[JSExport("Writable", Module = "stream")]
public class NodeWritable : EventEmitter
{
    private bool _ended;
    private bool _finished;
    private bool _destroyed;
    private bool _corked;
    private readonly Queue<(JSValue chunk, JSValue callback)> _corkedQueue = new();
    private int _highWaterMark = 65536;
    private int _pendingBytes;

    public bool Writable => !_ended && !_destroyed;
    public bool WritableEnded => _ended;
    public bool WritableFinished => _finished;
    public double WritableLength => _pendingBytes;

    public bool Write(JSValue[] args)
    {
        if (_ended || _destroyed) return false;
        var chunk = args.Length > 0 ? args[0] : JSValue.Undefined;
        var callback = args.Length > 1 && args[^1].IsCallable ? args[^1] : JSValue.Undefined;
        if (args.Length == 1 && chunk.IsCallable) { callback = chunk; chunk = JSValue.Undefined; }

        if (_corked)
        {
            _corkedQueue.Enqueue((chunk, callback));
            return true;
        }

        var size = DoWrite(chunk);
        if (callback.IsCallable) callback.Call(JSValue.Undefined);

        _pendingBytes += size;
        if (_pendingBytes >= _highWaterMark)
            return false;
        return true;
    }

    public void End(JSValue[] args)
    {
        if (args.Length > 0 && !args[0].IsCallable)
            Write(args);
        _ended = true;
        if (_corked) Uncork();
        _finished = true;
        _pendingBytes = 0;
        Emit([JSValue.FromString("finish")]);
        Emit([JSValue.FromString("close")]);

        if (args.Length > 0 && args[^1].IsCallable)
            args[^1].Call(JSValue.Undefined);
    }

    public void Cork() { _corked = true; }

    public void Uncork()
    {
        _corked = false;
        while (_corkedQueue.Count > 0)
        {
            var (chunk, callback) = _corkedQueue.Dequeue();
            DoWrite(chunk);
            if (callback.IsCallable) callback.Call(JSValue.Undefined);
        }
        _pendingBytes = 0;
        Emit([JSValue.FromString("drain")]);
    }

    public void Destroy(JSValue[] args)
    {
        if (_destroyed) return;
        _destroyed = true;
        _corkedQueue.Clear();
        if (args.Length > 0)
            Emit([JSValue.FromString("error"), args[0]]);
        Emit([JSValue.FromString("close")]);
    }

    /// <summary>Override in subclasses. Returns estimated byte size written.</summary>
    [JSIgnore]
    protected virtual int DoWrite(JSValue chunk)
    {
        var buf = NodeBuffer.Extract(chunk);
        if (buf != null) return buf.Length;
        if (chunk.IsString) return chunk.ToStringJS().Length;
        return 0;
    }

    /// <summary>Wrap a .NET Stream as a NodeWritable, writing chunks directly.</summary>
    [JSIgnore]
    public static NodeWritable FromStream(Stream stream)
    {
        return new StreamBackedWritable(stream);
    }

    private class StreamBackedWritable : NodeWritable
    {
        private readonly Stream _stream;
        internal StreamBackedWritable(Stream stream) { _stream = stream; }

        protected override int DoWrite(JSValue chunk)
        {
            var buf = NodeBuffer.Extract(chunk);
            if (buf != null)
            {
                _stream.Write(buf.Data, buf.Offset, buf.Length);
                return buf.Length;
            }
            if (chunk.IsString)
            {
                var bytes = System.Text.Encoding.UTF8.GetBytes(chunk.ToStringJS());
                _stream.Write(bytes);
                return bytes.Length;
            }
            return 0;
        }
    }
}

/// <summary>Duplex stream — readable + writable in one object.</summary>
[JSExport("Duplex", Module = "stream")]
public class NodeDuplex : NodeWritable
{
    private readonly NodeReadable _readSide;

    public NodeDuplex()
    {
        _readSide = new NodeReadable();
        // Forward data/end/readable events from read side to this duplex object
        _readSide.On("data", JSValue.FromObject(new JSNativeFunction((_, a) =>
        {
            var emitArgs = new JSValue[a.Length + 1];
            emitArgs[0] = JSValue.FromString("data");
            Array.Copy(a, 0, emitArgs, 1, a.Length);
            Emit(emitArgs);
            return JSValue.Undefined;
        })));
        _readSide.On("end", JSValue.FromObject(new JSNativeFunction((_, a) =>
        {
            var emitArgs = new JSValue[a.Length + 1];
            emitArgs[0] = JSValue.FromString("end");
            Array.Copy(a, 0, emitArgs, 1, a.Length);
            Emit(emitArgs);
            return JSValue.Undefined;
        })));
        _readSide.On("readable", JSValue.FromObject(new JSNativeFunction((_, a) =>
        {
            var emitArgs = new JSValue[a.Length + 1];
            emitArgs[0] = JSValue.FromString("readable");
            Array.Copy(a, 0, emitArgs, 1, a.Length);
            Emit(emitArgs);
            return JSValue.Undefined;
        })));
    }

    public bool Readable => _readSide.Readable;
    public bool ReadableEnded => _readSide.ReadableEnded;

    public override EventEmitter On(string eventName, JSValue fn)
    {
        base.On(eventName, fn);
        // If subscribing to data, put the read side into flowing mode
        if (eventName == "data")
            _readSide.Resume();
        return this;
    }

    public JSValue Read(JSValue[] args) => _readSide.Read(args);
    public NodeReadable Pause() => _readSide.Pause();
    public NodeReadable Resume() => _readSide.Resume();
    public NodeReadable Pipe(JSValue[] args) => _readSide.Pipe(args);
    public NodeReadable Unpipe(JSValue[] args) => _readSide.Unpipe(args);

    [JSIgnore] public void Push(JSValue chunk) => _readSide.Push(chunk);
    [JSIgnore] public void PushBytes(byte[] data, int offset, int count) => _readSide.PushBytes(data, offset, count);
}

/// <summary>Transform stream — writes are transformed and pushed to the readable side.</summary>
[JSExport("Transform", Module = "stream")]
public class NodeTransform : NodeDuplex
{
    protected override int DoWrite(JSValue chunk)
    {
        Push(chunk);
        var buf = NodeBuffer.Extract(chunk);
        return buf?.Length ?? (chunk.IsString ? chunk.ToStringJS().Length : 0);
    }
}

/// <summary>PassThrough stream — data passes through unchanged (same as Transform with no transform logic).</summary>
[JSExport("PassThrough", Module = "stream")]
public class NodePassThrough : NodeTransform { }

[JSExport(Module = "stream")]
public static class StreamUtils
{
    public static void Pipeline(JSValue[] args)
    {
        if (args.Length < 2) return;
        var callback = args[^1].IsCallable ? args[^1] : JSValue.Undefined;
        var streams = callback.IsCallable ? args[..^1] : args;

        for (var i = 0; i < streams.Length - 1; i++)
            streams[i].TsClrGet("pipe").Call(streams[i], [streams[i + 1]]);

        var errorHandler = JSValue.FromObject(new JSNativeFunction((_, a) =>
        {
            if (callback.IsCallable) callback.Call(JSValue.Undefined, a);
            return JSValue.Undefined;
        }));
        foreach (var s in streams)
            s.TsClrGet("on").Call(s, [JSValue.FromString("error"), errorHandler]);

        streams[^1].TsClrGet("on").Call(streams[^1], [JSValue.FromString("finish"), JSValue.FromObject(new JSNativeFunction((_, _a) =>
        {
            if (callback.IsCallable) callback.Call(JSValue.Undefined);
            return JSValue.Undefined;
        }))]);
    }

    public static void Finished(JSValue[] args)
    {
        if (args.Length < 2) return;
        var stream = args[0];
        var callback = args[1];
        stream.TsClrGet("on").Call(stream, [JSValue.FromString("end"), callback]);
        stream.TsClrGet("on").Call(stream, [JSValue.FromString("finish"), callback]);
        stream.TsClrGet("on").Call(stream, [JSValue.FromString("error"), callback]);
    }
}
