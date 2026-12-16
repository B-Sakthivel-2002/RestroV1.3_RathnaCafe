using System.Text.Json.Serialization;

namespace FoodApiService.Models;

public class BillUpdateRequest
{
    [JsonPropertyName("billid")]
    public int? BillId { get; set; }

    [JsonPropertyName("notes")]
    public string Notes { get; set; }

    [JsonPropertyName("paidamount")]
    public decimal? Paidamount { get; set; }

    [JsonPropertyName("paymentmode")]
    public string? Paymentmode { get; set; }

    // Amount paid by the first mode of a "cash+upi" / "cash+card" / "upi+card" payment.
    [JsonPropertyName("firstpart")]
    public decimal? Firstpart { get; set; }

    // Bill-wise discount (needs approverid / approverpin): "percentage" or "flat" and its value.
    // On an update, no value = keep the bill's discount; 0 = remove it.
    [JsonPropertyName("billdiscounttype")]
    public string? BillDiscountType { get; set; }

    [JsonPropertyName("billdiscountvalue")]
    public decimal? BillDiscountValue { get; set; }

    [JsonPropertyName("status")]
    public string? Status { get; set; }

    public bool? Iscomplementary { get; set; }

    [JsonPropertyName("complementaryreason")]
    public string? Complementaryreason { get; set; }

    public string? Lifecyclestatus { get; set; }

    public int? Branchid { get; set; }

    public int? Outletid { get; set; }

    // Orders on the screen. For a reopened bill, new orders (KOTs sent while editing) join the bill.
    [JsonPropertyName("orderids")]
    public List<int>? OrderIds { get; set; }

    // Manager approval for a complimentary bill (SeatOrderingSettings:PinForComplimentary).
    [JsonPropertyName("approverid")]
    public int? ApproverId { get; set; }

    [JsonPropertyName("approverpin")]
    public string? ApproverPin { get; set; }
}
