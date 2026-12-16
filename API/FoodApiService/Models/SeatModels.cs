namespace FoodApiService.Models;

// Dine-in seat + party model (see RestroDB.sql "DINE-IN SEAT + PARTY MODEL").

// A seat of a table, created from the table's capacity: <table no><letter> (T1 -> 1A..1D).
// Never deleted: a capacity cut makes the extra seats inactive. Names are never edited.
public class Seat : IBranchScoped
{
    public int Seatid { get; set; }
    public int Tableid { get; set; }
    public string Seatname { get; set; } = "";
    // 1 = A, 2 = B, ... (27 = AA)
    public int Seatno { get; set; }
    public bool Active { get; set; } = true;
    // An extra chair beyond the table's capacity, made inactive again when its party leaves.
    public bool Istemp { get; set; }
    public DateTime Createdat { get; set; }
    public int? Branchid { get; set; }
    public int? Outletid { get; set; }
}

public class CancelReason : IBranchScoped
{
    public int Cancelreasonid { get; set; }
    public string Reasonname { get; set; } = "";
    public bool Active { get; set; } = true;
    public int Sortorder { get; set; }
    public int? Branchid { get; set; }
    public int? Outletid { get; set; }
}

// A group that came together. Orders belong to the party; seats only say where to serve.
public class Party : IBranchScoped
{
    public int Partyid { get; set; }
    public string Partycode { get; set; } = "";
    public DateOnly Bizdate { get; set; }
    // Login user of the captain who created the party (owner in the captain report).
    public int? Captainid { get; set; }
    public int People { get; set; } = 1;
    public string? Colour { get; set; }
    public string Status { get; set; } = PartyStatus.Open;
    public int? Customerid { get; set; }
    public string? Customername { get; set; }
    public string? Phone { get; set; }
    public string? Notes { get; set; }
    public DateTime Openedat { get; set; }
    public DateTime? Closedat { get; set; }
    public int? Createdby { get; set; }
    public int? Branchid { get; set; }
    public int? Outletid { get; set; }
    // Waitlist token this party came from (status held while the token is called, then open).
    public int? Tokenid { get; set; }
}

public static class PartyStatus
{
    public const string Open = "open";
    // In an open quotation (seats shown as being billed).
    public const string Quotation = "quotation";
    // Final bill generated (locked), not paid yet.
    public const string Billed = "billed";
    public const string Closed = "closed";

    // Seats kept for a called waitlist token; the guests have not sat down yet (no orders allowed).
    public const string Held = "held";

    // Parties that order and bill.
    public static readonly string[] Active = { Open, Quotation, Billed };
    // Parties that occupy seats on the board (including holds for tokens).
    public static readonly string[] OnSeats = { Open, Quotation, Billed, Held };
}

public class PartySeat : IBranchScoped
{
    public int Partyseatid { get; set; }
    public int Partyid { get; set; }
    public int Seatid { get; set; }
    public DateTime Fromtime { get; set; }
    // null = the party is still on this seat.
    public DateTime? Totime { get; set; }
    public int? Branchid { get; set; }
    public int? Outletid { get; set; }
}

// Which captain (login user) looks after which table; stays until it is changed (totime set).
public class CaptainTable : IBranchScoped
{
    public int Captaintableid { get; set; }
    public int Userid { get; set; }
    public int Tableid { get; set; }
    public string? Shift { get; set; }
    public DateTime Fromtime { get; set; }
    public DateTime? Totime { get; set; }
    public int? Assignedby { get; set; }
    public int? Branchid { get; set; }
    public int? Outletid { get; set; }
}

// Parties clubbed for payment. Has no bill number; the final bill gets one.
public class Quotation : IBranchScoped
{
    public int Quotationid { get; set; }
    public DateOnly Bizdate { get; set; }
    public string Status { get; set; } = QuotationStatus.Open;
    // Goes up every time the quotation changes (items added, split, discount).
    public int Revision { get; set; } = 1;
    public int? Billid { get; set; }
    public int? Discountid { get; set; }
    public decimal? Customdiscount { get; set; }
    public string? Notes { get; set; }
    public int? Createdby { get; set; }
    public DateTime Createdat { get; set; }
    public DateTime? Updatedat { get; set; }
    public int? Branchid { get; set; }
    public int? Outletid { get; set; }
}

public static class QuotationStatus
{
    public const string Open = "open";
    public const string Final = "final";
    public const string Void = "void";
}

public class QuotationOrder : IBranchScoped
{
    public int Quotationorderid { get; set; }
    public int Quotationid { get; set; }
    public int Orderid { get; set; }
    public int? Branchid { get; set; }
    public int? Outletid { get; set; }
}

// Every seat / party / club / split / cancel / payment change, with the user and the time.
public class DineinAudit : IBranchScoped
{
    public int Auditid { get; set; }
    public string Event { get; set; } = "";
    public int? Partyid { get; set; }
    public int? Seatid { get; set; }
    public int? Tableid { get; set; }
    public int? Orderid { get; set; }
    public int? Orderdetailid { get; set; }
    public int? Quotationid { get; set; }
    public int? Billid { get; set; }
    public int? Userid { get; set; }
    public int? Approvedby { get; set; }
    public string? Oldvalue { get; set; }
    public string? Newvalue { get; set; }
    public string? Notes { get; set; }
    public DateTime Createdat { get; set; }
    public int? Branchid { get; set; }
    public int? Outletid { get; set; }
}

public static class DineinEvents
{
    public const string SeatsCreated = "SeatsCreated";
    public const string SeatsDeactivated = "SeatsDeactivated";
    public const string TempSeatAdded = "TempSeatAdded";
    public const string PartyCreated = "PartyCreated";
    public const string PartyUpdated = "PartyUpdated";
    public const string PartyClosed = "PartyClosed";
    public const string SeatAdded = "SeatAdded";
    public const string SeatMoved = "SeatMoved";
    public const string SeatTransferred = "SeatTransferred";
    public const string SeatReleased = "SeatReleased";
    public const string ItemCancelled = "ItemCancelled";
    // A whole order cancelled (Orders/CancelOrder): when and who, for the Cancellation Report.
    public const string OrderCancelled = "OrderCancelled";
    public const string QuotationCreated = "QuotationCreated";
    public const string QuotationChanged = "QuotationChanged";
    public const string QuotationVoided = "QuotationVoided";
    public const string Split = "Split";
    public const string FinalBill = "FinalBill";
    public const string PaymentModeChanged = "PaymentModeChanged";
    public const string CaptainAssigned = "CaptainAssigned";
    public const string ManagerPinSet = "ManagerPinSet";
    public const string ComplimentaryApproved = "ComplimentaryApproved";
    public const string BillDiscountApproved = "BillDiscountApproved";
    // Seat-wise waitlist: seats held for a called token, the token seated (party opened), the hold dropped.
    public const string TokenHeld = "TokenHeld";
    public const string TokenSeated = "TokenSeated";
    public const string TokenReleased = "TokenReleased";
}
