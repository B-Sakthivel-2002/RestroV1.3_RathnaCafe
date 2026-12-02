using System.Text.Json.Serialization;

namespace FoodApiService.Models;

public class AddOrders
{
    [JsonPropertyName("orderid")]
    public int OrderId { get; set; }

    [JsonPropertyName("waiterid")]
    public int WaiterID { get; set; }

    [JsonPropertyName("tableid")]
    public int TableID { get; set; }

    [JsonPropertyName("timedate")]
    public DateTime TimeDate { get; set; }

    [JsonPropertyName("customerid")]
    public int CustomerID { get; set; }

    [JsonPropertyName("bookingid")]
    public int BookingID { get; set; }

    [JsonPropertyName("totalprice")]
    public decimal TotalPrice { get; set; }

    [JsonPropertyName("status")]
    public string Status { get; set; }

    [JsonPropertyName("billingid")]
    public int BillingID { get; set; }

    [JsonPropertyName("ordertypeid")]
    public int OrderTypeID { get; set; }

    [JsonPropertyName("printedf")]
    public bool? PrintedF { get; set; }

    [JsonPropertyName("comments")]
    public string? Comments { get; set; }

    [JsonPropertyName("orderdetail")]
    public List<AddOrderDetail> OrderDetail { get; set; } = new List<AddOrderDetail>();

    // Split bill: the guest tab the order was taken on (null = the first guest).
    [JsonPropertyName("guestlabel")]
    public string? GuestLabel { get; set; }

    // Dine-in seat mode: the party the order is for.
    [JsonPropertyName("partyid")]
    public int? PartyId { get; set; }

    // Lines removed by UpdateOrder are soft-cancelled with this reason (and, after the KOT, a manager's approval).
    [JsonPropertyName("cancelreasonid")]
    public int? CancelReasonId { get; set; }

    [JsonPropertyName("cancelnote")]
    public string? CancelNote { get; set; }

    [JsonPropertyName("approverid")]
    public int? ApproverId { get; set; }

    [JsonPropertyName("approverpin")]
    public string? ApproverPin { get; set; }

    public int? Branchid { get; set; }

    public int? Outletid { get; set; }
}
