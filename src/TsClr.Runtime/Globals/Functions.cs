using System.Globalization;
using TsClr.Runtime.CilBinding;

namespace TsClr.Runtime.Globals;

/// <summary>
/// Global functions: eval, isNaN, isFinite, parseInt, parseFloat,
/// encodeURIComponent, decodeURIComponent, encodeURI, decodeURI, escape, unescape.
/// Registered via [JSExport] — automatically installed by JSBindingRegistry.
/// </summary>
[JSExport]
public static class Functions
{
    [JSExport("eval")]
    public static JSValue Eval(JSValue value)
    {
        if (value.Type == JSType.String)
            throw new JSSyntaxError("eval is not supported in TsClr AOT compilation");
        return value;
    }

    [JSExport("isNaN")]
    public static bool IsNaN(double x) => double.IsNaN(x);

    [JSExport("isFinite")]
    public static bool IsFinite(double x) => !double.IsNaN(x) && !double.IsInfinity(x);

    private static bool IsJsWhiteSpace(char c) => char.IsWhiteSpace(c) || c == '﻿';

    /// <summary>ES §19.2.5 parseInt: the longest run of digits of the radix, after an optional sign and (for radix 16) 0x</summary>
    [JSExport("parseInt")]
    public static double ParseInt(string str, double radix = 0)
    {
        var i = 0;
        while (i < str.Length && IsJsWhiteSpace(str[i])) i++;
        var negative = false;
        if (i < str.Length && (str[i] == '+' || str[i] == '-')) { negative = str[i] == '-'; i++; }
        var r = double.IsNaN(radix) || double.IsInfinity(radix) ? 0 : (int)(long)System.Math.Truncate(radix);
        var stripPrefix = true;
        if (r != 0)
        {
            if (r is < 2 or > 36) return double.NaN;
            if (r != 16) stripPrefix = false;
        }
        else r = 10;
        if (stripPrefix && i + 1 < str.Length && str[i] == '0' && (str[i + 1] == 'x' || str[i + 1] == 'X')) { i += 2; r = 16; }
        var start = i;
        double value = 0;
        for (; i < str.Length; i++)
        {
            var c = str[i];
            var digit = c is >= '0' and <= '9' ? c - '0' : c is >= 'a' and <= 'z' ? c - 'a' + 10 : c is >= 'A' and <= 'Z' ? c - 'A' + 10 : 99;
            if (digit >= r) break;
            value = value * r + digit;
        }
        if (i == start) return double.NaN;
        return negative ? -value : value;
    }

    /// <summary>ES §19.2.4 parseFloat: the longest prefix that reads as a decimal number (so "-1e" is -1 and "1.5px" is 1.5)</summary>
    [JSExport("parseFloat")]
    public static double ParseFloat(string str)
    {
        var i = 0;
        while (i < str.Length && IsJsWhiteSpace(str[i])) i++;
        var start = i;
        if (i < str.Length && (str[i] == '+' || str[i] == '-')) i++;
        if (string.CompareOrdinal(str, i, "Infinity", 0, 8) == 0)
            return str[start] == '-' ? double.NegativeInfinity : double.PositiveInfinity;
        var digits = 0;
        while (i < str.Length && str[i] is >= '0' and <= '9') { i++; digits++; }
        if (i < str.Length && str[i] == '.')
        {
            var afterPoint = i + 1;
            var fraction = 0;
            while (afterPoint < str.Length && str[afterPoint] is >= '0' and <= '9') { afterPoint++; fraction++; }
            if (digits > 0 || fraction > 0) { i = afterPoint; digits += fraction; }
        }
        if (digits == 0) return double.NaN;
        if (i < str.Length && (str[i] == 'e' || str[i] == 'E'))
        {
            var j = i + 1;
            if (j < str.Length && (str[j] == '+' || str[j] == '-')) j++;
            var exponent = j;
            while (j < str.Length && str[j] is >= '0' and <= '9') j++;
            if (j > exponent) i = j; // an exponent with no digits is left out
        }
        return double.Parse(str.AsSpan(start, i - start), NumberStyles.Float, CultureInfo.InvariantCulture);
    }

    [JSExport("encodeURIComponent")]
    public static string EncodeURIComponent(string str) => Uri.EscapeDataString(str);

    [JSExport("decodeURIComponent")]
    public static string DecodeURIComponent(string str) => Uri.UnescapeDataString(str);

    /// <summary>The legacy <c>escape</c> (Annex B): code units below 256 become %XX, the others %uXXXX.</summary>
    [JSExport("escape")]
    public static string Escape(string str)
    {
        const string unescaped = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789@*_+-./";
        var result = new System.Text.StringBuilder(str.Length);
        foreach (var unit in str)
        {
            if (unescaped.Contains(unit)) result.Append(unit);
            else if (unit < 256) result.Append('%').Append(((int)unit).ToString("X2", CultureInfo.InvariantCulture));
            else result.Append("%u").Append(((int)unit).ToString("X4", CultureInfo.InvariantCulture));
        }

        return result.ToString();
    }

    /// <summary>The legacy <c>unescape</c> (Annex B): reads %XX and %uXXXX, and leaves anything else as it is.</summary>
    [JSExport("unescape")]
    public static string Unescape(string str)
    {
        var result = new System.Text.StringBuilder(str.Length);
        for (var i = 0; i < str.Length; i++)
        {
            if (str[i] == '%')
            {
                if (i + 5 < str.Length && str[i + 1] == 'u' && int.TryParse(str.AsSpan(i + 2, 4), NumberStyles.AllowHexSpecifier, CultureInfo.InvariantCulture, out var wide))
                {
                    result.Append((char)wide);
                    i += 5;
                    continue;
                }

                if (i + 2 < str.Length && int.TryParse(str.AsSpan(i + 1, 2), NumberStyles.AllowHexSpecifier, CultureInfo.InvariantCulture, out var narrow))
                {
                    result.Append((char)narrow);
                    i += 2;
                    continue;
                }
            }

            result.Append(str[i]);
        }

        return result.ToString();
    }

    [JSExport("encodeURI")]
    public static string EncodeURI(string str)
    {
        var encoded = Uri.EscapeDataString(str);
        encoded = encoded
            .Replace("%3B", ";").Replace("%2C", ",").Replace("%2F", "/")
            .Replace("%3F", "?").Replace("%3A", ":").Replace("%40", "@")
            .Replace("%26", "&").Replace("%3D", "=").Replace("%2B", "+")
            .Replace("%24", "$").Replace("%23", "#")
            .Replace("%21", "!").Replace("%27", "'").Replace("%28", "(").Replace("%29", ")").Replace("%2A", "*");
        return encoded;
    }

    [JSExport("decodeURI")]
    public static string DecodeURI(string str) => Uri.UnescapeDataString(str);

    /// <summary>
    /// CommonJS require() — delegates to ModuleResolver for native and compiled modules.
    /// Supports: require("fs"), require("path"), require("node:http"), etc.
    /// </summary>
    [JSExport("require")]
    public static JSValue Require(string specifier)
    {
        try
        {
            var resolver = ModuleResolver.Current;

            // 1. Try native modules first (built-in Node APIs take precedence)
            var resolved = resolver.Resolve(specifier);
            if (!resolved.IsNullOrUndefined)
            {
                // CJS convention: if module has a "default" export, return it as the
                // module value. But also copy named exports onto it so callers can
                // do require('pkg').namedExport — matching Node.js CJS behavior.
                if (resolved.IsObject && resolved.AsObject() is { } ns)
                {
                    var defaultExport = ns.TsClrGet("default");
                    if (defaultExport is { IsNullOrUndefined: false, IsObject: true })
                    {
                        // Copy named exports onto the default export object
                        foreach (var key in ns.OwnPropertyKeys())
                        {
                            if (key == "default") continue;
                            var val = ns.TsClrGet(key);
                            if (!val.IsNullOrUndefined)
                                defaultExport.AsObject()?.TsClrSet(key, val);
                        }
                        return defaultExport;
                    }
                    else if (!defaultExport.IsNullOrUndefined)
                    {
                        return defaultExport;
                    }
                }
                return resolved;
            }

            // 2. Try compiled npm package DLLs (npmref-{name}-*.dll)
            var npmResult = resolver.ResolveNpmPackage(specifier);
            if (!npmResult.IsNullOrUndefined)
            {
                if (npmResult.IsObject)
                {
                    var defaultExport = npmResult.AsObject().TsClrGet("default");
                    if (!defaultExport.IsNullOrUndefined)
                        return defaultExport;
                }
                return npmResult;
            }

            throw new JSTypeError($"Cannot find module '{specifier}'");
        }
        catch (InvalidOperationException)
        {
            throw new JSTypeError($"Cannot find module '{specifier}' (no module resolver available)");
        }
    }
}
