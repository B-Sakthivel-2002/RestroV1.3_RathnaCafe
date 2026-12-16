namespace FoodApiService.Service;

// A bill paid by two modes: payment mode "cash+upi", "cash+card" or "upi+card", with the amount paid by
// the first mode in Billheader.Firstpart (the rest went by the second). Reports count each part under its own mode.
public static class PaymentSplit
{
    public static readonly string[] Modes = { "cash+upi", "cash+card", "upi+card" };

    public static bool IsSplit(string? mode) => Modes.Contains(mode?.Trim().ToLowerInvariant());

    // The bill's amount by payment mode: (mode, amount). A split bill with its first part gives the two parts
    // (first part kept between 0 and the amount); any other bill gives its own mode, lower case.
    public static IEnumerable<(string? Mode, decimal Amount)> Parts(string? mode, decimal? firstPart, decimal amount)
    {
        var m = string.IsNullOrWhiteSpace(mode) ? null : mode.Trim().ToLowerInvariant();
        if (!IsSplit(m) || firstPart is not decimal first)
        {
            yield return (m, amount);
            yield break;
        }
        var modes = m!.Split('+');
        first = Math.Clamp(first, 0m, Math.Max(amount, 0m));
        yield return (modes[0], first);
        yield return (modes[1], amount - first);
    }
}
