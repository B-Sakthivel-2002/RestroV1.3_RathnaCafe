using FoodApiService.Models;
using Microsoft.EntityFrameworkCore;

namespace FoodApiService.Service;

// Generates order/bill numbers like ORD-A2BCHN-20260927-001, unique per branch and business day.
// The counter row is incremented with a single upsert, so concurrent requests never get the same value.
public class DocumentNumberService
{
    public const string Order = "ORD";
    public const string Bill = "BILL";
    public const string Token = "TOKEN";

    private readonly HotelContext _context;

    public DocumentNumberService(HotelContext context)
    {
        _context = context;
    }

    public async Task<string> NextAsync(string docType, int branchId, DateTime businessDate)
    {
        var bizdate = DateOnly.FromDateTime(businessDate);
        int value = await NextValueAsync(docType, branchId, bizdate);

        string? code = await _context.Branches.AsNoTracking()
            .Where(b => b.Branchid == branchId)
            .Select(b => b.Code)
            .FirstOrDefaultAsync();
        if (string.IsNullOrWhiteSpace(code))
            code = "B" + branchId;

        return $"{docType}-{code.ToUpperInvariant()}-{bizdate:yyyyMMdd}-{value:D3}";
    }

    // Bill numbers: <order type letter>-<ddMMyy>-<counter>, e.g. T-141226-01. Dine-in D, Takeaway T,
    // Home delivery H, any other order type the first letter of its name (Express Stall E).
    // Each letter has its own counter per branch and business day (2 digits, more when past 99).
    public async Task<string> NextBillNumberAsync(int branchId, DateTime businessDate, int? orderTypeId)
    {
        var bizdate = DateOnly.FromDateTime(businessDate);
        string letter = orderTypeId switch
        {
            1 => "D",
            2 => "T",
            3 => "H",
            _ => await OrderTypeLetterAsync(orderTypeId)
        };
        int value = await NextValueAsync(Bill + "-" + letter, branchId, bizdate);
        return $"{letter}-{bizdate:ddMMyy}-{value:D2}";
    }

    private async Task<string> OrderTypeLetterAsync(int? orderTypeId)
    {
        string? name = orderTypeId == null ? null : await _context.Ordertypes.AsNoTracking()
            .Where(o => o.Ordertypeid == orderTypeId).Select(o => o.Ordertypename).FirstOrDefaultAsync();
        var first = name?.Trim().FirstOrDefault(char.IsLetter);
        return first is char c && c != default ? char.ToUpperInvariant(c).ToString() : "B";
    }

    // The next counter value (1, 2, ...) for the branch, document type and business day.
    public async Task<int> NextValueAsync(string docType, int branchId, DateOnly bizdate)
    {
        // Not composable (INSERT ... RETURNING), so materialise with ToListAsync rather than First/Single.
        var values = await _context.Database.SqlQuery<int>($@"
            INSERT INTO doc_sequence (branchid, doctype, bizdate, lastvalue)
            VALUES ({branchId}, {docType}, {bizdate}, 1)
            ON CONFLICT (branchid, doctype, bizdate)
            DO UPDATE SET lastvalue = doc_sequence.lastvalue + 1
            RETURNING lastvalue AS ""Value""").ToListAsync();
        return values[0];
    }
}
