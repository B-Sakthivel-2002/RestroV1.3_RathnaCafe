using FoodApiService.Models;
using Microsoft.EntityFrameworkCore;

namespace FoodApiService.Service;

public record LineCancelRequest(int? ReasonId, string? Note, int? ApproverId, string? ApproverPin);

// Order lines are never deleted. A cancel keeps the row, stamps who / when / why and leaves it out of
// every total (Orderdetail query filter). Rules for party (dine-in seat mode) orders:
//   before the KOT printed   captain cancels, reason required (SeatOrderingSettings:ReasonRequired)
//   after the KOT printed    manager PIN (PinAfterKot) + a CANCEL KOT to that kitchen
//   after cooking            flagged as wastage
// Other orders (take-away, delivery, old dine-in) keep working as before: a removed line is
// soft-cancelled with the note "Removed while editing" and no prompts.
public class LineCancelService
{
    public const string EditNote = "Removed while editing";

    private readonly HotelContext _context;
    private readonly DineinService _dinein;

    public LineCancelService(HotelContext context, DineinService dinein)
    {
        _context = context;
        _dinein = dinein;
    }

    public static bool KotSent(Orderdetail line) => line.Kotsentat != null || !string.IsNullOrEmpty(line.KOTStatus);

    public static bool Cooked(Orderdetail line) =>
        line.KOTStatus == KotStatuses.ReadyToServe || line.KOTStatus == KotStatuses.PickedUp;

    // Checks reason / approval for cancelling these lines of the order. Returns the approver (or null)
    // and throws ApprovalException with the message for the user.
    public async Task<int?> CheckAsync(Order order, IReadOnlyCollection<Orderdetail> lines, LineCancelRequest request)
    {
        if (order.Partyid == null)
            return null;
        if (!string.Equals(order.Status, "submitted", StringComparison.OrdinalIgnoreCase))
            throw new ApprovalException("The bill of this party is already printed. Items cannot be changed.");
        var settings = _dinein.Settings;
        if (settings.ReasonRequired && request.ReasonId is not > 0)
            throw new ApprovalException("Choose a cancel reason");
        if (request.ReasonId is > 0 && !await _context.CancelReasons.AnyAsync(r => r.Cancelreasonid == request.ReasonId && r.Branchid == order.Branchid))
            throw new ApprovalException("Cancel reason not found");
        if (settings.PinAfterKot && lines.Any(KotSent))
            return await _dinein.VerifyApproverAsync(request.ApproverId, request.ApproverPin, order.Branchid.GetValueOrDefault());
        return null;
    }

    // Cancels qty of the line (all of it when qty >= line qty). A part cancel keeps the rest on the line
    // and adds a cancelled row for the cancelled quantity. Returns the cancelled row. No save.
    public Orderdetail Cancel(Order order, Orderdetail line, int qty, LineCancelRequest request, int userId, int? approverId)
    {
        var now = DateTime.Now;
        Orderdetail cancelled;
        if (qty >= line.Qty)
        {
            cancelled = line;
        }
        else
        {
            line.Qty -= qty;
            line.Sumofprice = line.Qty * line.Price;
            cancelled = new Orderdetail
            {
                Orderid = line.Orderid,
                Itemid = line.Itemid,
                Qty = qty,
                Price = line.Price,
                Sumofprice = qty * line.Price,
                KOTStatus = line.KOTStatus,
                Kotstatusat = line.Kotstatusat,
                Kotsentat = line.Kotsentat,
                Seatid = line.Seatid,
                Note = line.Note,
                Branchid = line.Branchid,
                Outletid = line.Outletid
            };
            _context.Orderdetails.Add(cancelled);
        }
        cancelled.Cancelledat = now;
        cancelled.Cancelledby = userId;
        cancelled.Cancelapprovedby = approverId;
        cancelled.Cancelreasonid = request.ReasonId is > 0 ? request.ReasonId : null;
        cancelled.Cancelnote = string.IsNullOrWhiteSpace(request.Note) ? (order.Partyid == null ? EditNote : null) : Cut(request.Note.Trim(), 200);
        cancelled.Kotstatusatcancel = KotSent(line) ? (string.IsNullOrEmpty(line.KOTStatus) ? "sent" : line.KOTStatus) : "notsent";
        cancelled.Wastage = Cooked(line);

        if (order.Partyid != null)
            _dinein.Audit(DineinEvents.ItemCancelled, order.Branchid, order.Outletid, userId, partyId: order.Partyid, seatId: line.Seatid,
                tableId: order.Tableid, orderId: order.Orderid, orderDetailId: line.Orderdetailid, approvedBy: approverId,
                oldValue: $"qty {qty}", newValue: cancelled.Kotstatusatcancel, notes: cancelled.Cancelnote);
        return cancelled;
    }

    // Order total from its active lines (tracked changes included). An order with no active line left
    // is cancelled. Returns true when the order was cancelled.
    public bool RecalculateOrder(Order order)
    {
        var active = _context.ChangeTracker.Entries<Orderdetail>()
            .Where(e => e.Entity.Orderid == order.Orderid && e.State != EntityState.Deleted && e.Entity.Cancelledat == null)
            .Select(e => e.Entity)
            .ToList();
        order.Totalprice = active.Sum(d => d.Sumofprice ?? d.Qty * d.Price);
        if (active.Count == 0 && order.Partyid != null)
        {
            order.Status = "cancelled";
            order.Remarks = "All items cancelled";
            return true;
        }
        return false;
    }

    private static string Cut(string s, int max) => s.Length > max ? s[..max] : s;
}
