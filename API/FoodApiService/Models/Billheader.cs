namespace FoodApiService.Models;

public class Billheader : IBranchScoped
{
    public int Billid { get; set; }

    public string Billnumber { get; set; }

    public DateTime Datetime { get; set; }

    public int? Customerid { get; set; }

    public string? Phone { get; set; }

    public string? Address { get; set; }

    public string? Billname { get; set; }

    public string? Gstin { get; set; }

    public string? Notes { get; set; }

    public decimal? Totalamount { get; set; }

    public decimal? Subtotal { get; set; }

    public decimal? Tax { get; set; }

    public decimal? Extraamount { get; set; }

    public decimal? Discount { get; set; }

    public int? Taxid { get; set; }

    public int? Discountid { get; set; }

    // The amount typed for the "customize" discount (on top of the automatic discounts); kept so a
    // reopened bill gets the same amount again.
    public decimal? Customdiscount { get; set; }

    public decimal? Paidamount { get; set; }

    public string? Paymentmode { get; set; }

    // Amount paid by the first mode of a "cash+upi" / "cash+card" / "upi+card" bill (for cash: cash kept,
    // i.e. received minus change); the rest went by the second mode. Null for every other mode.
    public decimal? Firstpart { get; set; }

    // Bill-wise discount given at Settle (manager PIN): "percentage" or "flat", and its % or rupee value.
    // Kept so the amounts are the same when the bill is worked out again (edit / reopen). Null = none.
    public string? Billdiscounttype { get; set; }

    public decimal? Billdiscountvalue { get; set; }

    public string? Status { get; set; }

    public int? CreatedBy { get; set; }

    public bool? Iscomplementary { get; set; }

    public string? Complementaryreason { get; set; }

    public int? Branchid { get; set; }

    public int? Outletid { get; set; }

    public int? Updatedby { get; set; }

    public string? Lifecyclestatus { get; set; }

    public DateTime? Businessdate { get; set; }

    public string? Cancelreason { get; set; }

    public int? Cancelledby { get; set; }

    public DateTime? Cancelledat { get; set; }

    public string? Reopenreason { get; set; }

    public int? Reopenedby { get; set; }

    public DateTime? Reopenedat { get; set; }

    public virtual ICollection<Billdetail> Billdetails { get; set; } = new List<Billdetail>();
}
