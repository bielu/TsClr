namespace TsClr.Runtime.CilBinding;

/// <summary>
/// Closure environment: holds captured variables as an indexed array.
/// Shared between the outer scope and inner functions for mutation visibility.
/// Spec reference: 03-runtime-library.md §4
/// </summary>
public class ClosureEnv
{
    private readonly JSValue[] _slots;
    public ClosureEnv? Parent { get; }

    public ClosureEnv(int slotCount, ClosureEnv? parent = null)
    {
        _slots = new JSValue[slotCount];
        for (int i = 0; i < slotCount; i++)
            _slots[i] = JSValue.Undefined;
        Parent = parent;
    }

    public JSValue Get(int index) => _slots[index];
    public void Set(int index, JSValue value) => _slots[index] = value;

    /// <summary>
    /// Thread-local stack of active closure environments.
    /// When a function with a closure env is called, its env is pushed here.
    /// The function body reads it via Current.
    /// </summary>
    [ThreadStatic]
    private static Stack<ClosureEnv>? _envStack;

    private static Stack<ClosureEnv> EnvStack => _envStack ??= new Stack<ClosureEnv>();

    public static ClosureEnv? Current =>
        EnvStack.Count > 0 ? EnvStack.Peek() : null;

    public static void Push(ClosureEnv env) => EnvStack.Push(env);
    public static void Pop() { if (EnvStack.Count > 0) EnvStack.Pop(); }
}
