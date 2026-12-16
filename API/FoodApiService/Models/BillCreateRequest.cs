using System.Text.Json.Serialization;

namespace FoodApiService.Models;

public class BillCreateRequest
{
    [JsonPropertyName("billid")]
    public int? BillId { get; set; }

    [JsonPropertyName("datetime")]
    public DateTime DateTime { get; set; }

    [JsonPropertyName("customerid")]
    public int? CustomerID { get; set; }

    [JsonPropertyName("phone")]
    public string Phone { get; set; }

    [JsonPropertyName("address")]
    public string Address { get; set; }

    [JsonPropertyName("billname")]
    public string BillName { get; set; }

    [JsonPropertyName("gstin")]
    public string Gstin { get; set; }

    [JsonPropertyName("notes")]
    public string Notes { get; set; }

    [JsonPropertyName("totalamount")]
    public decimal TotalAmount { get; set; }

    [JsonPropertyName("subtotal")]
    public decimal SubTotal { get; set; }

    [JsonPropertyName("tax")]
    public decimal Tax { get; set; }

    [JsonPropertyName("extraamount")]
    public decimal ExtraAmount { get; set; }

    [JsonPropertyName("discount")]
    public decimal Discount { get; set; }

    [JsonPropertyName("discountid")]
    public List<int> DiscountID { get; set; }

    [JsonPropertyName("taxid")]
    public List<int> TaxID { get; set; }

    [JsonPropertyName("extraamountid")]
    public List<int> ExtraamountId { get; set; }

    [JsonPropertyName("paidamount")]
    public decimal? Paidamount { get; set; }

    [JsonPropertyName("paymentmode")]
    public string? Paymentmode { get; set; }

    // Amount paid by the first mode of a "cash+upi" / "cash+card" / "upi+card" payment.
    [JsonPropertyName("firstpart")]
    public decimal? Firstpart { get; set; }

    // Bill-wise discount (needs approverid / approverpin): "percentage" or "flat" and its value.
    [JsonPropertyName("billdiscounttype")]
    public string? BillDiscountType { get; set; }

    [JsonPropertyName("billdiscountvalue")]
    public decimal? BillDiscountValue { get; set; }

    [JsonPropertyName("status")]
    public string? Status { get; set; }

    [JsonPropertyName("createdby")]
    public int? CreatedBy { get; set; }

    [JsonPropertyName("iscomplementary")]
    public bool? Iscomplementary { get; set; }

    [JsonPropertyName("complementaryreason")]
    public string? Complementaryreason { get; set; }

    [JsonPropertyName("orderids")]
    public List<int> OrderIds { get; set; }

    [JsonPropertyName("lifecyclestatus")]
    public string? Lifecyclestatus { get; set; }

    public int? Branchid { get; set; }

    public int? Outletid { get; set; }

    // Manager approval for a complimentary bill (SeatOrderingSettings:PinForComplimentary).
    [JsonPropertyName("approverid")]
    public int? ApproverId { get; set; }

    [JsonPropertyName("approverpin")]
    public string? ApproverPin { get; set; }
}
