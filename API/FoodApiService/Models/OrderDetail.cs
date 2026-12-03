using System.ComponentModel.DataAnnotations.Schema;
using System.Text.Json.Serialization;

namespace FoodApiService.Models;

public class OrderDetail
{
    [JsonPropertyName("itemid")]
    public int ItemID { get; set; }

    [JsonPropertyName("name")]
    public string Name { get; set; }

    [JsonPropertyName("code")]
    public string Code { get; set; }

    [JsonPropertyName("qty")]
    public int Qty { get; set; }

    [JsonPropertyName("price")]
    public decimal Price { get; set; }

    [JsonPropertyName("sumofprice")]
    public decimal SumOfPrice => (decimal)Qty * Price;

    // Item-wise tax (null = not taxed); the order screens estimate unsent items with it.
    [JsonPropertyName("taxpercent")]
    public decimal? TaxPercent { get; set; }

    [JsonPropertyName("taxinclusive")]
    public bool TaxInclusive { get; set; }

    public int? Branchid { get; set; }

    public int? Outletid { get; set; }
}

public class Orderdetail : IBranchScoped
{
    public int Orderdetailid { get; set; }

    public int Orderid { get; set; }

    public int Itemid { get; set; }

    public int Qty { get; set; }

    public decimal Price { get; set; }

    public decimal? Sumofprice { get; set; }

    public string? KOTStatus { get; set; }

    // When KOTStatus last changed (null on rows older than this column).
    public DateTime? Kotstatusat { get; set; }

    // Seat the item is served to (null = All seats of the party) and the captain's note for the kitchen.
    public int? Seatid { get; set; }
    public string? Note { get; set; }

    // When the KOT carrying this line printed (null = not printed yet / printer failed).
    public DateTime? Kotsentat { get; set; }

    // Soft cancel: the row stays, every sales figure leaves it out (global query filter).
    public DateTime? Cancelledat { get; set; }
    public int? Cancelledby { get; set; }
    public int? Cancelapprovedby { get; set; }
    public int? Cancelreasonid { get; set; }
    public string? Cancelnote { get; set; }
    public string? Kotstatusatcancel { get; set; }
    // Cancelled after it was cooked (ready to serve / picked up).
    public bool Wastage { get; set; }

    public int? Branchid { get; set; }

    public int? Outletid { get; set; }

    [NotMapped]
    public string? Name { get; set; }

    [JsonIgnore]
    public virtual Order Order { get; set; }
}
