using TsClr.Runtime.Globals;
using System.Diagnostics;

namespace TsClr.Runtime.WebApis;

/// <summary>
/// Performance API bindings — provides high-resolution timing, marks, and measures.
/// Instance-based because it holds Stopwatch state and mark/measure dictionaries.
///
/// Registration:
///   var perf = new PerformanceBindings();
///   JSBindingRegistry.Install(realm, perf);
/// </summary>
[JSExport("performance", AsScope = true)]
public class PerformanceBindings
{
    private readonly long _startTimestamp;
    private readonly double _startEpochMs;
    private readonly Dictionary<string, double> _marks = new();

    public PerformanceBindings()
    {
        _startTimestamp = Stopwatch.GetTimestamp();
        _startEpochMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
    }

    [JSExport("timeOrigin")]
    public double TimeOrigin => _startEpochMs;

    [JSExport("now")]
    public double Now()
    {
        var elapsed = Stopwatch.GetTimestamp() - _startTimestamp;
        return (double)elapsed / Stopwatch.Frequency * 1000.0;
    }

    [JSExport("mark")]
    public JSValue Mark(string name)
    {
        var now = Now();
        _marks[name] = now;

        var entry = new JSObject();
        entry.Set("name", name);
        entry.Set("entryType", "mark");
        entry.Set("startTime", now);
        entry.Set("duration", 0);
        return JSValue.FromObject(entry);
    }

    [JSExport("measure")]
    public JSValue Measure(JSValue[] args)
    {
        var name = args.Length > 0 ? args[0].ToStringJS() : "";
        var startMark = args.Length > 1 ? args[1].ToStringJS() : null;
        var endMark = args.Length > 2 ? args[2].ToStringJS() : null;

        var startTime = startMark != null && _marks.TryGetValue(startMark, out var s) ? s : 0;
        var endTime = endMark != null && _marks.TryGetValue(endMark, out var e) ? e : Now();

        var entry = new JSObject();
        entry.Set("name", name);
        entry.Set("entryType", "measure");
        entry.Set("startTime", startTime);
        entry.Set("duration", endTime - startTime);
        return JSValue.FromObject(entry);
    }
}
