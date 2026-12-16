using System.Globalization;
using FoodApiService.Models;
using Microsoft.EntityFrameworkCore;

namespace FoodApiService.Service;

// appsettings "BillingSettings".
public class BillingSettings
{
    // No longer used: tax is item-wise (item.taxpercent / item.taxinclusive in the item master).
    public bool TaxInclusive { get; set; } = true;

    // true = Express Stall orders (branch.expressstall on, order type "Express Stall") get no tax at all;
    // every other order type is taxed as before. Off by default.
    public bool ExpressStallNoTax { get; set; } = false;
}

// One bill line for the tax: its amount (qty x price) and its item's tax.
public record BillLine(double Amount, double TaxPercent, bool TaxInclusive);

// The cashier's bill-wise discount, given at Settle with a manager's PIN: a percentage of the bill amount
// (after tax, like the automatic discounts) or a flat amount. Kept on the bill (billdiscounttype / value).
public record BillDiscount(string Type, double Value)
{
    public const string Percentage = "percentage";
    public const string Flat = "flat";

    // Null when there is no discount (no type, or a value of 0 or less).
    public static BillDiscount? From(string? type, decimal? value)
    {
        var t = type?.Trim().ToLowerInvariant();
        if ((t != Percentage && t != Flat) || value is not decimal v || v <= 0)
            return null;
        return new BillDiscount(t, (double)(t == Percentage ? Math.Min(v, 100m) : v));
    }

    public bool SameAs(string? type, decimal? value) =>
        From(type, value) is BillDiscount other && other.Type == Type && Math.Abs(other.Value - Value) < 0.005;

    public string Label => Type == Percentage ? $"Bill discount {Value:0.##}%" : "Bill discount";
}

public class BillCalcResult
{
    public double SubTotal { get; set; }
    public double Tax { get; set; }
    public double Discount { get; set; }
    public double ExtraAmount { get; set; }
    // Whole rupees, as the order screen always showed it.
    public double Total { get; set; }
    // true when every taxed line has its tax inside the price (kept for older clients).
    public bool TaxInclusive { get; set; }
    // Tax by rate: { rate, amount } (the bill print splits each into CGST + SGST halves).
    public List<object> Taxes { get; set; } = new();
    public List<object> ExtraCharges { get; set; } = new();
    // Discounts applied: { discountid, discountname, amount } (automatic ones, then the typed amount).
    public List<object> Discounts { get; set; } = new();
    // The bill's discount id: the "customize" discount when an amount was typed, else the first automatic one.
    public int? DiscountId { get; set; }
    // The typed "customize" amount that was applied (0 = none).
    public double CustomDiscount { get; set; }
    // The cashier's bill-wise discount (percentage or flat) worked out in rupees (0 = none).
    public double BillDiscount { get; set; }

    // Amounts as the order screen reads them.
    public object ToResponse() => new
    {
        subtotal = SubTotal,
        tax = Tax,
        discount = Discount,
        extraamount = ExtraAmount,
        total = Total,
        taxinclusive = TaxInclusive,
        taxes = Taxes,
        discounts = Discounts
    };
}

// Bill totals, calculated on the server. Order: item-wise tax -> discount -> extra charges (each on the
// running total); the total is rounded to a whole rupee. double + Number.toFixed rounding, as the order
// screens' estimate (UI order.component previewTotals, MobileApp bill-math.ts) does the same steps.
//
// Item-wise tax: each item carries its own tax % (none = not taxed) and inclusive / exclusive:
//   inclusive: tax = amount - amount / (1 + rate/100), the line's net = amount - tax
//   exclusive: tax = amount x rate/100 on top, the line's net = amount
// Sub total = sum of the nets, Tax = sum of the taxes; the running total = Sub total + Tax.
//
// Discounts are automatic: every ACTIVE discount of the branch (except "customize") whose range includes the
// bill amount (after tax) is applied, each worked out on that same amount, and they add up. "customize" is
// the cashier's typed amount, added on top when chosen. The bill-wise discount (BillDiscount: % of the bill
// amount after tax, or flat) is added last. The discount never goes past the bill amount.
public class BillCalculator
{
    public const string CustomDiscountName = "customize";

    private readonly HotelContext _context;

    public BillingSettings Settings { get; }

    public BillCalculator(HotelContext context, IConfiguration configuration)
    {
        _context = context;
        Settings = configuration.GetSection("BillingSettings").Get<BillingSettings>() ?? new BillingSettings();
    }

    // lines: every item line on the bill. orderTypeId: picks the extra charges.
    // discountId: the "customize" discount when the cashier typed an amount (other ids are ignored: those discounts
    // apply by themselves); customDiscount: that typed amount.
    public async Task<BillCalcResult> CalculateAsync(int branchId, IEnumerable<BillLine> lines, int? orderTypeId,
        int? discountId, double? customDiscount, BillDiscount? billDiscount = null)
    {
        // BillingSettings:ExpressStallNoTax: Express Stall orders are not taxed.
        bool noTax = Settings.ExpressStallNoTax && orderTypeId is int typeId && await IsExpressStallTypeAsync(typeId);
        if (noTax)
            lines = lines.Select(l => l with { TaxPercent = 0 });
        var extras = await _context.Extracharges.AsNoTracking().Where(e => e.Branchid == branchId).OrderBy(e => e.Extrachargeid).ToListAsync();
        var discounts = await _context.Discounts.AsNoTracking().Where(d => d.Branchid == branchId).OrderBy(d => d.Discountid).ToListAsync();
        var custom = discountId is > 0 ? discounts.FirstOrDefault(d => d.Discountid == discountId && d.Discountname == CustomDiscountName) : null;

        return Compute(lines, extras, discounts, custom, customDiscount, orderTypeId, billDiscount);
    }

    // The arithmetic only (no database).
    public static BillCalcResult Compute(IEnumerable<BillLine> lines, IReadOnlyList<Extracharge> extras,
        IReadOnlyList<Discount> discounts, Discount? customDiscountRow, double? customDiscount, int? orderTypeId,
        BillDiscount? billDiscount = null)
    {
        var result = new BillCalcResult();

        double net = 0, tax = 0;
        bool anyTaxed = false, allInclusive = true;
        var byRate = new SortedDictionary<double, double>();
        foreach (var line in lines)
        {
            double amount = double.IsNaN(line.Amount) ? 0 : line.Amount;
            double rate = line.TaxPercent;
            if (rate > 0 && amount != 0)
            {
                double t = line.TaxInclusive ? amount - amount / (1 + rate / 100) : amount * rate / 100;
                net += line.TaxInclusive ? amount - t : amount;
                tax += t;
                byRate[rate] = byRate.GetValueOrDefault(rate) + t;
                anyTaxed = true;
                allInclusive &= line.TaxInclusive;
            }
            else
                net += amount;
        }
        result.TaxInclusive = anyTaxed && allInclusive;
        result.SubTotal = ToFixed(net, 2);
        result.Tax = ToFixed(tax, 2);
        foreach (var (rate, amount) in byRate)
            result.Taxes.Add(new { rate, amount = ToFixed(amount, 2) });
        double local = net + tax;

        // Automatic discounts: every active one in range, each on the bill amount after tax; then the typed amount.
        double billAmount = local;
        double discountTotal = 0;
        foreach (var d in discounts)
        {
            if (!d.Active || d.Discountname == CustomDiscountName) continue;
            bool inRange = d.Discountrangestatus == true ? N(d.Discountfrom) <= billAmount && N(d.Discountto) >= billAmount : true;
            if (!inRange || billAmount <= 0) continue;
            double amount = d.Discounttype == "percentage" ? billAmount * N(d.Discountrate) / 100
                : d.Discounttype == "flat" ? N(d.Discountrate) : 0;
            if (amount <= 0 || double.IsNaN(amount)) continue;
            discountTotal += amount;
            result.DiscountId ??= d.Discountid;
            result.Discounts.Add(new { discountid = d.Discountid, discountname = d.Discountname, amount = ToFixed(amount, 2) });
        }
        if (customDiscountRow != null && customDiscount is double c && c > 0 && !double.IsNaN(c))
        {
            discountTotal += c;
            result.CustomDiscount = c;
            result.DiscountId = customDiscountRow.Discountid;
            result.Discounts.Add(new { discountid = customDiscountRow.Discountid, discountname = "Custom", amount = ToFixed(c, 2) });
        }
        if (billDiscount != null && billAmount > 0)
        {
            double b = billDiscount.Type == BillDiscount.Percentage ? billAmount * billDiscount.Value / 100 : billDiscount.Value;
            if (b > 0 && !double.IsNaN(b))
            {
                discountTotal += b;
                result.BillDiscount = ToFixed(b, 2);
                result.Discounts.Add(new { discountid = (int?)null, discountname = billDiscount.Label, amount = ToFixed(b, 2) });
            }
        }
        discountTotal = Math.Min(discountTotal, Math.Max(billAmount, 0));
        result.Discount = ToFixed(discountTotal, 2);
        local -= discountTotal;

        // Extra charges of this order type, each on the running total.
        if (extras.Count > 0 && local != 0)
        {
            double localExtra = 0;
            foreach (var x in extras)
            {
                if (x.Ordertypeid != orderTypeId) continue;
                bool inRange = x.Extrachargestatus == true ? N(x.Extrachargefrom) <= local && N(x.Extrachargeto) >= local : true;
                if (!inRange) continue;
                double amount = 0;
                if (x.Extrachargetype == "percentage")
                    amount = local * N(x.Extrachargerate) / 100;
                else if (x.Extrachargetype == "flat")
                    amount = N(x.Extrachargerate);
                if (amount != 0 && !double.IsNaN(amount))
                {
                    local += amount;
                    localExtra += amount;
                    result.ExtraCharges.Add(new { extrachargeid = x.Extrachargeid, extrachargename = x.Extrachargename, amount = ToFixed(amount, 2) });
                }
            }
            result.ExtraAmount = ToFixed(localExtra, 2);
        }

        // parseFloat(localtotalprice.toFixed())
        result.Total = ToFixed(local, 0);
        return result;
    }

    // Totals of a bill for saved orders (CreateBill): order totals and type from the database.
    public async Task<BillCalcResult> CalculateForOrdersAsync(int branchId, IReadOnlyCollection<int> orderIds, int? discountId, double? customDiscount,
        BillDiscount? billDiscount = null)
    {
        int? orderTypeId = await _context.Orders.AsNoTracking().Where(o => orderIds.Contains(o.Orderid))
            .OrderBy(o => o.Orderid).Select(o => o.Ordertypeid).FirstOrDefaultAsync();
        var lines = await LinesOfOrdersAsync(orderIds);
        return await CalculateAsync(branchId, lines, orderTypeId, discountId, customDiscount, billDiscount);
    }

    // The live item lines of the orders (cancelled lines are filtered out globally) with their item's tax.
    public async Task<List<BillLine>> LinesOfOrdersAsync(IReadOnlyCollection<int> orderIds)
    {
        var rows = await _context.Orderdetails.AsNoTracking().Where(d => orderIds.Contains(d.Orderid))
            .OrderBy(d => d.Orderdetailid)
            .Select(d => new
            {
                Amount = d.Sumofprice ?? d.Qty * d.Price,
                Tax = _context.Items.Where(i => i.Itemid == d.Itemid).Select(i => new { i.Taxpercent, i.Taxinclusive }).FirstOrDefault()
            }).ToListAsync();
        return rows.Select(r => new BillLine((double)r.Amount, (double)(r.Tax?.Taxpercent ?? 0m), r.Tax?.Taxinclusive ?? true)).ToList();
    }

    private async Task<bool> IsExpressStallTypeAsync(int orderTypeId)
    {
        string? name = await _context.Ordertypes.AsNoTracking()
            .Where(o => o.Ordertypeid == orderTypeId).Select(o => o.Ordertypename).FirstOrDefaultAsync();
        return ExpressStall.IsOrderType(name);
    }

    // JavaScript null / undefined in arithmetic and comparisons counts as 0.
    private static double N(decimal? value) => (double)(value ?? 0m);

    // Number.prototype.toFixed: rounds the EXACT binary value of the double, an exact tie goes away from zero
    // (2.5 -> 3, 0.125 -> 0.13). .NET's "F" format rounds exact ties to even, so the rounding is done here on
    // the exact decimal digits (.NET Core 3+ prints a double's exact digits for any precision).
    public static double ToFixed(double value, int digits)
    {
        if (double.IsNaN(value) || double.IsInfinity(value))
            return value;
        string exact = Math.Abs(value).ToString("F" + (digits + 60), CultureInfo.InvariantCulture);
        int point = exact.IndexOf('.');
        string kept = exact[..(point + 1 + digits)].TrimEnd('.');
        bool roundUp = exact[point + 1 + digits] >= '5';
        decimal result = decimal.Parse(kept, CultureInfo.InvariantCulture);
        if (roundUp)
            result += digits == 0 ? 1m : 1m / (decimal)Math.Pow(10, digits);
        double d = (double)result;
        return value < 0 && d != 0 ? -d : d;
    }
}
