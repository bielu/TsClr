using TsClr.Runtime.Globals;
using System.Diagnostics;
using TsClr.Runtime.CilBinding;

namespace TsClr.Runtime.WebApis;

/// <summary>
///   performance.now()
///   performance.mark("start")
///   performance.measure("test", "start", "end")
/// </summary>
[JSExport("performance", AsScope = true)]
public class PerformanceBindings
{
    private readonly long _startTimestamp = Stopwatch.GetTimestamp();
    private readonly double _startEpochMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
    private readonly Dictionary<string, double> _marks = new();

    public double TimeOrigin => _startEpochMs;

    public double Now() => (double)(Stopwatch.GetTimestamp() - _startTimestamp) / Stopwatch.Frequency * 1000.0;

    public PerformanceEntry Mark(string name)
    {
        var now = Now();
        _marks[name] = now;
        return new PerformanceEntry(name, "mark", now, 0);
    }

    public PerformanceEntry Measure(JSValue[] args)
    {
        var name = args.Length > 0 ? args[0].ToStringJS() : "";
        var startMark = args.Length > 1 ? args[1].ToStringJS() : null;
        var endMark = args.Length > 2 ? args[2].ToStringJS() : null;

        var startTime = startMark != null && _marks.TryGetValue(startMark, out var s) ? s : 0;
        var endTime = endMark != null && _marks.TryGetValue(endMark, out var e) ? e : Now();

        return new PerformanceEntry(name, "measure", startTime, endTime - startTime);
    }
}

/// <summary>
/// A performance entry (mark or measure result).
/// </summary>
[JSExport]
public record PerformanceEntry(string Name, string EntryType, double StartTime, double Duration);
