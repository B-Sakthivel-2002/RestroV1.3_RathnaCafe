using System.Drawing;
using System.Drawing.Printing;
using FoodApiService.Models;
using FoodApiService.Service;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.AspNetCore.SignalR;
namespace FoodApiService.Controllers;

[Route("api/[controller]")]
[Authorize(Roles = "Kitchen Staff,Waiter,Cashier,Manager,Admin,SuperAdmin,Captain")]
public class BillController : ControllerBase
{
    private readonly HotelContext _context;
    private readonly IConfiguration _configuration;
    private readonly IHubContext<KOTNotificationHub> _hub;
    private readonly ITenantContext _tenant;
    private readonly DocumentNumberService _numbers;
    private readonly SeatingService _seating;
    private readonly PrintQueue _printQueue;
    private readonly WhatsAppService _whatsApp;
    private readonly BillCalculator _calc;
    private readonly BackgroundPrinter _printer;
    private readonly DineinService _dinein;
    private readonly LineCancelService _cancel;

    // Set while FinalizeQuotation creates the clubbed bill through CreateBill.
    private bool _billingQuotation;
    public BillController(HotelContext context, IHubContext<KOTNotificationHub> hub, IConfiguration configuration, ITenantContext tenant, DocumentNumberService numbers, SeatingService seating, PrintQueue printQueue, WhatsAppService whatsApp, BillCalculator calc, BackgroundPrinter printer, DineinService dinein, LineCancelService cancel)
    {
        _dinein = dinein;
        _cancel = cancel;
        _printer = printer;
        _calc = calc;
        _printQueue = printQueue;
        _whatsApp = whatsApp;
        _context = context;
        _hub = hub;
        _configuration = configuration;
        _tenant = tenant;
        _numbers = numbers;
        _seating = seating;
    }

    public class CalcRequest
    {
        // Saved orders on the bill.
        public List<int> OrderIds { get; set; } = new();
        public int? DiscountId { get; set; }
        // Amount typed for the "customize" discount.
        public double? CustomDiscount { get; set; }
        // Bill-wise discount being given at Settle: "percentage" or "flat" and its value.
        public string? BillDiscountType { get; set; }
        public decimal? BillDiscountValue { get; set; }
    }

    // Called only when a discount is chosen on saved orders, so Settle shows the amount to collect.
    // Same result CreateBill saves. Items not sent yet are never priced here.
    [HttpPost("Calculate")]
    public async Task<IActionResult> Calculate([FromBody] CalcRequest request)
    {
        var tenant = await _tenant.GetAsync();
        var ids = (request.OrderIds ?? new()).Distinct().ToList();
        var branches = await _context.Orders.ForBranch(tenant).AsNoTracking().Where(o => ids.Contains(o.Orderid))
            .Select(o => o.Branchid).ToListAsync();
        if (ids.Count == 0 || branches.Count != ids.Count)
            return NotFound(new { status = "Error", message = "One or more orders not found" });

        var result = await _calc.CalculateForOrdersAsync(branches[0].GetValueOrDefault(), ids, request.DiscountId, request.CustomDiscount,
            BillDiscount.From(request.BillDiscountType, request.BillDiscountValue));
        return Ok(new { status = "Success", data = result.ToResponse() });
    }

    [HttpPost("CreateBill")]
    public async Task<IActionResult> CreateBill([FromBody] BillCreateRequest request)
    {
        try
        {
            if (request.OrderIds == null || !request.OrderIds.Any())
            {
                return BadRequest(new { status = "Error", message = "order IDs cannot be empty" });
            }

            var tenant = await _tenant.GetAsync();
            string username = tenant.Username;
            int userid = tenant.UserId;

            // Every order on the bill must be visible to the caller and belong to one branch;
            // the bill is created in that branch.
            var requestedIds = request.OrderIds.Distinct().ToList();
            var orderBranches = await _context.Orders.ForBranch(tenant)
                .Where(o => requestedIds.Contains(o.Orderid))
                .Select(o => o.Branchid)
                .ToListAsync();
            if (orderBranches.Count != requestedIds.Count)
                return NotFound(new { status = "Error", message = "One or more orders not found" });
            if (orderBranches.Distinct().Count() != 1)
                return BadRequest(new { status = "Error", message = "Orders from different branches cannot be billed together" });
            int branchid = orderBranches[0].GetValueOrDefault();

            // A complimentary bill needs a manager's PIN (SeatOrderingSettings:PinForComplimentary).
            bool complimentary = request.Iscomplementary == true || request.Lifecyclestatus == BillLifecycle.Complementary;
            var compApproval = complimentary ? await ApproveComplimentaryAsync(request.ApproverId, request.ApproverPin, branchid) : default;
            if (compApproval.Error != null)
                return compApproval.Error;

            // A bill-wise discount always needs a manager's PIN (none on a complimentary bill).
            var billDiscount = complimentary ? null : BillDiscount.From(request.BillDiscountType, request.BillDiscountValue);
            var discApproval = billDiscount != null ? await ApproveBillDiscountAsync(request.ApproverId, request.ApproverPin, branchid) : default;
            if (discApproval.Error != null)
                return discApproval.Error;

            // A party clubbed on an open quotation is billed from Club bills (Final bill), not on its own.
            if (!_billingQuotation)
            {
                var clubbed = await (from qo in _context.QuotationOrders
                                     join q in _context.Quotations on qo.Quotationid equals q.Quotationid
                                     join o in _context.Orders on qo.Orderid equals o.Orderid
                                     where q.Status == QuotationStatus.Open && requestedIds.Contains(qo.Orderid)
                                     select new { q.Quotationid, Party = _context.Parties.Where(p => p.Partyid == o.Partyid).Select(p => p.Partycode).FirstOrDefault() })
                                    .FirstOrDefaultAsync();
                if (clubbed != null)
                    return BadRequest(new { status = "Error", message = $"{clubbed.Party} is clubbed on quotation Q{clubbed.Quotationid}. Generate its bill from Club bills, or void that quotation to bill it alone." });
            }

            var alreadyBilled = await _context.Billdetails
                .Where(o => request.OrderIds.Contains(o.Orderid))
                .Select(o => o.Orderid)
                .ToListAsync();

            if (alreadyBilled.Any())
            {
                return BadRequest(new { status = "Error", message = "Some orders already have a bill generated.", orderIds = alreadyBilled });
            }

            var order = await _context.Orders
                .Where(o => o.Orderid == request.OrderIds[0])
                .FirstOrDefaultAsync();

            string billnumber = await _numbers.NextBillNumberAsync(branchid, order.Businessdate ?? await _context.BusinessDateAsync(branchid), order.Ordertypeid);

            // Amounts are calculated here from the orders (item-wise tax, automatic discounts); the client's
            // numbers are not used, except the amount typed for a "customize" discount (request.Discount).
            int? discountId = request.DiscountID?.FirstOrDefault(id => id > 0);
            var calc = await _calc.CalculateForOrdersAsync(branchid, requestedIds, discountId is > 0 ? discountId : null, (double)request.Discount, billDiscount);

            var bill = new Billheader
            {
                Billnumber = billnumber,
                Datetime = request.DateTime.ToLocalTime(),
                Customerid = request.CustomerID,
                Phone = request.Phone,
                Address = request.Address,
                Billname = request.BillName,
                Gstin = request.Gstin,
                Notes = request.Notes,
                Totalamount = (decimal)calc.Total,
                Tax = (decimal)calc.Tax,
                Subtotal = (decimal)calc.SubTotal,
                Discount = (decimal)calc.Discount,
                Discountid = calc.Discount != 0 ? calc.DiscountId : null,
                Customdiscount = calc.CustomDiscount > 0 ? (decimal)calc.CustomDiscount : null,
                Extraamount = (decimal)calc.ExtraAmount,
                Paidamount = request.Paidamount,
                Paymentmode = request.Paymentmode,
                Firstpart = PaymentSplit.IsSplit(request.Paymentmode) ? request.Firstpart : null,
                Billdiscounttype = billDiscount?.Type,
                Billdiscountvalue = billDiscount != null ? (decimal)billDiscount.Value : null,
                Lifecyclestatus = request.Lifecyclestatus,
                Complementaryreason = request.Complementaryreason,
                Iscomplementary = request.Iscomplementary,
                Status = request.Status,
                CreatedBy = userid,
                Branchid = branchid,
                Outletid = order.Outletid ?? tenant.OutletId,
                Businessdate = order.Businessdate
            };

            await _context.Billheaders.AddAsync(bill);
            await _context.SaveChangesAsync();

            var billDetails = request.OrderIds.Select((orderId, index) => new Billdetail
            {
                Billid = bill.Billid,
                Orderid = orderId,
                Taxid = (request.TaxID != null && index < request.TaxID.Count) ? request.TaxID[index] : null,
                Discountid = (request.DiscountID != null && index < request.DiscountID.Count) ? request.DiscountID[index] : null,
                Extraamountid = (request.ExtraamountId != null && index < request.ExtraamountId.Count) ? request.ExtraamountId[index] : null,
                Branchid = bill.Branchid,
                Outletid = bill.Outletid
            }).ToList();

            if (compApproval.ApproverId != null)
                _dinein.Audit(DineinEvents.ComplimentaryApproved, bill.Branchid, bill.Outletid, userid, billId: bill.Billid,
                    approvedBy: compApproval.ApproverId, newValue: bill.Billnumber, notes: request.Complementaryreason);
            if (billDiscount != null)
                _dinein.Audit(DineinEvents.BillDiscountApproved, bill.Branchid, bill.Outletid, userid, billId: bill.Billid,
                    approvedBy: discApproval.ApproverId, newValue: $"{bill.Billnumber}: {billDiscount.Label} = {calc.BillDiscount:0.00}");

            await _context.Billdetails.AddRangeAsync(billDetails);
            await _context.SaveChangesAsync();

            var orders = await _context.Orders
                .Where(o => request.OrderIds.Contains(o.Orderid))
                .ToListAsync();

            if (orders.Any())
            {
                bool printed = request.Lifecyclestatus == "printed";
                string orderStatus = (request.Lifecyclestatus == "finalized" || request.Lifecyclestatus == "complementary") ? "approved" : "submitted";
                orderStatus = (request.Lifecyclestatus == "cancelled") ? request.Lifecyclestatus : orderStatus;
                orderStatus = (request.Lifecyclestatus == "printed") ? request.Lifecyclestatus : orderStatus;

                foreach (var o in orders)
                {
                    o.Billingid = bill.Billid;
                    o.Status = orderStatus;
                    o.PrintedF = printed;
                }
                await _context.SaveChangesAsync();
                await _dinein.CloseFinishedPartiesAsync(orders.Select(o => o.Partyid), userid);
                await _seating.ReleaseIfFreeAsync(orders.Select(o => o.Tableid), userid);
                await SendOrderSettledAsync(bill, orders, username);
            }
            if (request.Lifecyclestatus == "finalized")
                await SendPaymentWhatsAppAsync(bill);

            bool printFailed = false;
            string printError = "";
            if (request.Lifecyclestatus?.ToLower() == "printed" || request.Lifecyclestatus?.ToLower() == "finalized")
            {
                // Printed in the background: the request does not wait for the printer.
                // A failure reaches the user (and branch admins) as a live "Printing failed" alert.
                _printer.QueueBill(bill.Billid, userid, bill.Branchid);
            }

            await SendTableStatusAsync(bill, orders);

            return Ok(new
            {
                status = "Success",
                message = printFailed ? $"Bill created successfully. Printing failed: {printError}" : "Bill created successfully. Sent to the printer.",
                billId = bill.Billid,
                printStatus = printFailed ? "Failed" : "Queued"
            });
        }
        catch (Exception ex)
        {
            return BadRequest(new { status = "Error", message = ex.Message + ex.InnerException });
        }
    }

    // Settled bill: the customer gets a WhatsApp receipt (bill phone, else the customer master's number).
    private async Task SendPaymentWhatsAppAsync(Billheader bill)
    {
        if (!_whatsApp.IsConfigured)
            return;
        string? phone = bill.Phone, name = bill.Billname;
        if (bill.Customerid is > 0 && (string.IsNullOrWhiteSpace(phone) || string.IsNullOrWhiteSpace(name)))
        {
            var customer = await _context.Customers.AsNoTracking().Where(c => c.Customerid == bill.Customerid)
                .Select(c => new { c.Name, c.Contactnumber }).FirstOrDefaultAsync();
            phone = string.IsNullOrWhiteSpace(phone) ? customer?.Contactnumber : phone;
            name = string.IsNullOrWhiteSpace(name) ? customer?.Name : name;
        }
        _whatsApp.SendPaymentReceived(phone, name, await _seating.BranchNameAsync(bill.Branchid), bill.Billnumber,
            bill.Paidamount ?? bill.Totalamount ?? 0m, bill.Paymentmode);
    }

    [HttpPost("UpdateBill")]
    public async Task<IActionResult> UpdateBill([FromBody] BillUpdateRequest request)
    {
        try
        {
            if (request.BillId <= 0)
            {
                return BadRequest(new { status = "Error", message = "Invalid Bill ID" });
            }

            var tenant = await _tenant.GetAsync();
            int userid = tenant.UserId;

            var bill = await _context.Billheaders.ForBranch(tenant)
                .Include(b => b.Billdetails)
                .FirstOrDefaultAsync(b => (int?)b.Billid == request.BillId);

            if (bill == null)
            {
                return NotFound(new { status = "Error", message = "Bill not found" });
            }
            if (bill.Lifecyclestatus == BillLifecycle.Cancelled)
            {
                return BadRequest(new { status = "Error", message = "This bill is cancelled" });
            }

            // Closing a bill as complimentary needs a manager's PIN (not again when it already was complimentary).
            bool complimentary = request.Iscomplementary == true || request.Lifecyclestatus == BillLifecycle.Complementary;
            var compApproval = complimentary && bill.Iscomplementary != true
                ? await ApproveComplimentaryAsync(request.ApproverId, request.ApproverPin, bill.Branchid.GetValueOrDefault()) : default;
            if (compApproval.Error != null)
                return compApproval.Error;
            if (compApproval.ApproverId != null)
                _dinein.Audit(DineinEvents.ComplimentaryApproved, bill.Branchid, bill.Outletid, userid, billId: bill.Billid,
                    approvedBy: compApproval.ApproverId, oldValue: bill.Paymentmode, newValue: bill.Billnumber, notes: request.Complementaryreason);

            // Bill-wise discount: no value sent = the bill keeps its own; a new or changed one needs a manager's PIN.
            // None on a complimentary bill.
            var keptDiscount = BillDiscount.From(bill.Billdiscounttype, bill.Billdiscountvalue);
            var billDiscount = complimentary ? null
                : request.BillDiscountValue == null ? keptDiscount
                : BillDiscount.From(request.BillDiscountType, request.BillDiscountValue);
            bool discountChanged = billDiscount != null && !billDiscount.SameAs(bill.Billdiscounttype, bill.Billdiscountvalue);
            var discApproval = discountChanged ? await ApproveBillDiscountAsync(request.ApproverId, request.ApproverPin, bill.Branchid.GetValueOrDefault()) : default;
            if (discApproval.Error != null)
                return discApproval.Error;

            bool wasReopened = bill.Lifecyclestatus == BillLifecycle.Reopened;
            if (wasReopened && request.OrderIds?.Count > 0)
            {
                // KOTs sent while the bill was reopened join it (same bill number).
                var onBill = bill.Billdetails.Select(d => d.Orderid).ToHashSet();
                var newIds = request.OrderIds.Where(id => !onBill.Contains(id)).Distinct().ToList();
                if (newIds.Count > 0)
                {
                    var newOrders = await _context.Orders.ForBranch(tenant)
                        .Where(o => newIds.Contains(o.Orderid) && o.Branchid == bill.Branchid && o.Status != "cancelled")
                        .ToListAsync();
                    if (newOrders.Count != newIds.Count || await _context.Billdetails.AnyAsync(d => newIds.Contains(d.Orderid)))
                        return BadRequest(new { status = "Error", message = "One or more orders cannot be added to this bill" });
                    foreach (var o in newOrders)
                    {
                        o.Billingid = bill.Billid;
                        _context.Billdetails.Add(new Billdetail { Billid = bill.Billid, Orderid = o.Orderid, Branchid = bill.Branchid, Outletid = bill.Outletid });
                    }
                    await _context.SaveChangesAsync();
                }
            }

            // Amounts from the bill's orders (they can change while a bill is reopened), with the bill's discount.
            var activeIds = await _context.Billdetails.Where(d => d.Billid == bill.Billid)
                .Join(_context.Orders.Where(o => o.Status != "cancelled"), d => d.Orderid, o => o.Orderid, (d, o) => o.Orderid)
                .ToListAsync();
            if (activeIds.Count == 0)
            {
                return BadRequest(new { status = "Error", message = "Every order of this bill is cancelled. Cancel the bill instead." });
            }
            // Automatic discounts are worked out again; a typed "customize" amount is kept.
            int? billDiscountId = bill.Discountid ?? bill.Billdetails.Select(d => d.Discountid).FirstOrDefault(d => d > 0);
            var amounts = await _calc.CalculateForOrdersAsync(bill.Branchid.GetValueOrDefault(), activeIds, billDiscountId, (double)(bill.Customdiscount ?? 0m), billDiscount);
            bill.Billdiscounttype = billDiscount?.Type;
            bill.Billdiscountvalue = billDiscount != null ? (decimal)billDiscount.Value : null;
            if (discountChanged)
                _dinein.Audit(DineinEvents.BillDiscountApproved, bill.Branchid, bill.Outletid, userid, billId: bill.Billid,
                    approvedBy: discApproval.ApproverId, newValue: $"{bill.Billnumber}: {billDiscount!.Label} = {amounts.BillDiscount:0.00}");
            bill.Totalamount = (decimal)amounts.Total;
            bill.Tax = (decimal)amounts.Tax;
            bill.Subtotal = (decimal)amounts.SubTotal;
            bill.Discount = (decimal)amounts.Discount;
            bill.Discountid = amounts.Discount != 0 ? amounts.DiscountId : null;
            bill.Extraamount = (decimal)amounts.ExtraAmount;

            bill.Paidamount = request.Paidamount;
            bill.Paymentmode = request.Paymentmode;
            bill.Firstpart = PaymentSplit.IsSplit(request.Paymentmode) ? request.Firstpart : null;
            bill.Complementaryreason = request.Complementaryreason;
            bill.Iscomplementary = request.Iscomplementary;
            bill.Status = request.Status;
            bill.Updatedby = userid;
            bool wasPaid = bill.Lifecyclestatus == "finalized";
            bill.Lifecyclestatus = request.Lifecyclestatus;

            var orders = await _context.Orders
                .Where(o => o.Billingid == request.BillId && o.Status != "cancelled")
                .ToListAsync();

            string orderStatus = (request.Lifecyclestatus == "finalized" || request.Lifecyclestatus == "complementary") ? "approved" : "submitted";
            orderStatus = (request.Lifecyclestatus == "cancelled") ? request.Lifecyclestatus : orderStatus;

            foreach (var o in orders)
            {
                o.Billingid = bill.Billid;
                o.Status = orderStatus;
                o.PrintedF = false;
            }
            await _context.SaveChangesAsync();
            await _dinein.CloseFinishedPartiesAsync(orders.Select(o => o.Partyid), userid);
            await _seating.ReleaseIfFreeAsync(orders.Select(o => o.Tableid), userid);
            // Same notifications as CreateBill: settling a printed bill must reach the KOT / table screens too.
            await SendOrderSettledAsync(bill, orders, tenant.Username);
            // An edited bill settled again does not message the customer a second time.
            if (!wasPaid && !wasReopened && bill.Lifecyclestatus == "finalized")
                await SendPaymentWhatsAppAsync(bill);

            bool printFailed = false;
            string printError = "";
            if (request.Lifecyclestatus?.ToLower() == "printed" || request.Lifecyclestatus?.ToLower() == "finalized")
            {
                // Printed in the background: the request does not wait for the printer.
                // A failure reaches the user (and branch admins) as a live "Printing failed" alert.
                _printer.QueueBill(bill.Billid, userid, bill.Branchid);
            }

            await SendTableStatusAsync(bill, orders);

            return Ok(new
            {
                status = "Success",
                message = printFailed ? $"Bill updated successfully. Printing failed: {printError}" : "Bill updated successfully. Sent to the printer.",
                billId = bill.Billid,
                printStatus = printFailed ? "Failed" : "Queued"
            });
        }
        catch (Exception ex)
        {
            return BadRequest(new { status = "Error", message = ex.Message + " " + ex.InnerException?.Message });
        }
    }

    public class FinalizeQuotationRequest
    {
        // "printed" = final bill generated and locked (pay later); "finalized" / "complementary" = settled now.
        public string? Lifecyclestatus { get; set; }
        public string? Paymentmode { get; set; }
        public decimal? Paidamount { get; set; }
        public string? Status { get; set; }
        public int? CustomerID { get; set; }
        public string? BillName { get; set; }
        public string? Phone { get; set; }
        public string? Address { get; set; }
        public string? Gstin { get; set; }
        public string? Notes { get; set; }
        public bool? Iscomplementary { get; set; }
        public string? Complementaryreason { get; set; }
        public int? ApproverId { get; set; }
        public string? ApproverPin { get; set; }
    }

    // Manager approval for a complimentary bill. Error = the response to return (wrong / missing PIN).
    // A bill-wise discount always needs a manager's PIN.
    private async Task<(int? ApproverId, IActionResult? Error)> ApproveBillDiscountAsync(int? approverId, string? pin, int branchId)
    {
        try
        {
            return (await _dinein.VerifyApproverAsync(approverId, pin, branchId), null);
        }
        catch (ApprovalException ex)
        {
            return (null, BadRequest(new { status = "Error", message = "Bill discount: " + ex.Message, needsApproval = true }));
        }
    }

    private async Task<(int? ApproverId, IActionResult? Error)> ApproveComplimentaryAsync(int? approverId, string? pin, int branchId)
    {
        if (!_dinein.Settings.PinForComplimentary)
            return (null, null);
        try
        {
            return (await _dinein.VerifyApproverAsync(approverId, pin, branchId), null);
        }
        catch (ApprovalException ex)
        {
            return (null, BadRequest(new { status = "Error", message = "Complimentary bill: " + ex.Message, needsApproval = true }));
        }
    }

    // Quotation -> final bill: the bill number is given here (quotations have none) and the bill is
    // made by CreateBill exactly like any other bill (BillCalculator, printing, WhatsApp, table release).
    [Authorize(Roles = "Cashier,Manager,Admin,SuperAdmin,Captain")]
    [HttpPost("FinalizeQuotation/{id}")]
    public async Task<IActionResult> FinalizeQuotation(int id, [FromBody] FinalizeQuotationRequest request)
    {
        var tenant = await _tenant.GetAsync();
        var quote = await _context.Quotations.FirstOrDefaultAsync(q => q.Quotationid == id && q.Branchid == tenant.BranchId);
        if (quote == null)
            return NotFound(new { status = "Error", message = "Quotation not found" });
        if (quote.Status != QuotationStatus.Open)
            return BadRequest(new { status = "Error", message = "This quotation is already " + quote.Status });
        string lifecycle = (request.Lifecyclestatus ?? "printed").ToLowerInvariant();
        if (lifecycle is not ("printed" or "finalized" or "complementary"))
            return BadRequest(new { status = "Error", message = "Unknown bill state" });
        if (lifecycle != "printed" && string.IsNullOrWhiteSpace(request.Paymentmode) && lifecycle != "complementary")
            return BadRequest(new { status = "Error", message = "Choose the payment mode" });

        var orderIds = await _context.QuotationOrders.Where(q => q.Quotationid == id)
            .Join(_context.Orders.Where(o => o.Status == "submitted"), q => q.Orderid, o => o.Orderid, (q, o) => o.Orderid)
            .ToListAsync();
        if (orderIds.Count == 0)
            return BadRequest(new { status = "Error", message = "Nothing left to bill on this quotation" });

        _billingQuotation = true;
        var result = await CreateBill(new BillCreateRequest
        {
            DateTime = DateTime.Now,
            CustomerID = request.CustomerID,
            Phone = request.Phone,
            Address = request.Address,
            BillName = request.BillName,
            Gstin = request.Gstin,
            Notes = request.Notes,
            Discount = quote.Customdiscount ?? 0m,
            DiscountID = quote.Discountid is > 0 ? new List<int> { quote.Discountid.Value } : new List<int>(),
            Paidamount = request.Paidamount,
            Paymentmode = lifecycle == "complementary" ? (request.Paymentmode ?? "complementary") : request.Paymentmode,
            Status = request.Status ?? (lifecycle == "printed" ? "unpaid" : "paid"),
            Iscomplementary = lifecycle == "complementary" || request.Iscomplementary == true,
            Complementaryreason = request.Complementaryreason,
            OrderIds = orderIds,
            Lifecyclestatus = lifecycle,
            ApproverId = request.ApproverId,
            ApproverPin = request.ApproverPin
        });
        int? billId = await _context.Billdetails.Where(d => d.Orderid == orderIds[0]).Select(d => (int?)d.Billid).FirstOrDefaultAsync();
        if (billId == null)
            return result;

        _context.ChangeTracker.Clear();
        quote = await _context.Quotations.FirstAsync(q => q.Quotationid == id);
        quote.Status = QuotationStatus.Final;
        quote.Billid = billId;
        quote.Updatedat = DateTime.Now;
        var partyIds = await _context.Orders.Where(o => orderIds.Contains(o.Orderid)).Select(o => o.Partyid).Distinct().ToListAsync();
        string billNumber = await _context.Billheaders.Where(b => b.Billid == billId).Select(b => b.Billnumber).FirstAsync();
        foreach (var pid in partyIds.Where(p => p != null))
            _dinein.Audit(DineinEvents.FinalBill, tenant.BranchId, tenant.OutletId, tenant.UserId, partyId: pid, quotationId: id, billId: billId,
                newValue: billNumber, notes: $"{lifecycle}, revision {quote.Revision}");
        await _context.SaveChangesAsync();
        await _dinein.CloseFinishedPartiesAsync(partyIds, tenant.UserId);
        await _dinein.NotifyAsync(tenant.BranchId);
        return Ok(new { status = "Success", message = $"Bill {billNumber} generated", billId, billNumber });
    }

    public class PaymentModeChangeRequest
    {
        public string? Paymentmode { get; set; }
        // For "cash+upi" / "cash+card" / "upi+card": the amount paid by the first mode (the rest by the second).
        public decimal? Firstpart { get; set; }
        // true = the bill becomes complimentary, false = a paid bill (e.g. complimentary -> cash).
        public bool? Iscomplementary { get; set; }
        public string? Complementaryreason { get; set; }
        public string? Reason { get; set; }
        public int? ApproverId { get; set; }
        public string? ApproverPin { get; set; }
    }

    // Changes the payment mode of a settled bill (e.g. complimentary -> cash), as many times as needed.
    // Needs a manager PIN (SeatOrderingSettings:PinForPaymentChange) and is logged each time: old mode,
    // new mode, user, approver, time. A two-mode payment also carries its split (Firstpart).
    [Authorize(Roles = "Cashier,Manager,Admin,SuperAdmin")]
    [HttpPost("{id}/ChangePaymentMode")]
    public async Task<IActionResult> ChangePaymentMode(int id, [FromBody] PaymentModeChangeRequest request)
    {
        var tenant = await _tenant.GetAsync();
        var bill = await _context.Billheaders.ForBranch(tenant).FirstOrDefaultAsync(b => b.Billid == id);
        if (bill == null)
            return NotFound(new { status = "Error", message = "Bill not found" });
        if (!BillLifecycle.IsSettled(bill.Lifecyclestatus))
            return BadRequest(new { status = "Error", message = "Only a settled bill's payment mode can be changed" });
        string? mode = request.Paymentmode?.Trim();
        bool complementary = request.Iscomplementary ?? (mode?.ToLowerInvariant() == "complementary" || mode?.ToLowerInvariant() == "complimentary");
        if (string.IsNullOrEmpty(mode) && !complementary)
            return BadRequest(new { status = "Error", message = "Choose the new payment mode" });
        if (complementary && string.IsNullOrWhiteSpace(request.Complementaryreason ?? request.Reason))
            return BadRequest(new { status = "Error", message = "Enter the complimentary reason" });
        bool split = !complementary && PaymentSplit.IsSplit(mode);
        if (split)
        {
            mode = mode!.ToLowerInvariant();
            if (request.Firstpart is not decimal fp || fp < 0 || fp > (bill.Totalamount ?? 0m))
                return BadRequest(new { status = "Error", message = "Enter how much was paid by each mode" });
        }

        int? approverId = null;
        if (_dinein.Settings.PinForPaymentChange)
        {
            try
            {
                approverId = await _dinein.VerifyApproverAsync(request.ApproverId, request.ApproverPin, bill.Branchid.GetValueOrDefault());
            }
            catch (ApprovalException ex)
            {
                return BadRequest(new { status = "Error", message = ex.Message, needsApproval = true });
            }
        }

        // A two-mode payment shows its split, e.g. "cash+upi (cash 40.00, upi 40.00)", so only its amounts can change too.
        static string Describe(string? m, decimal? first, decimal total) =>
            PaymentSplit.IsSplit(m) && first is decimal f
                ? $"{m} ({string.Join(", ", PaymentSplit.Parts(m, f, total).Select(p => $"{p.Mode} {p.Amount:0.00}"))})"
                : m ?? "-";
        decimal total = bill.Totalamount ?? 0m;
        string oldValue = bill.Iscomplementary == true ? "complementary" : Describe(bill.Paymentmode, bill.Firstpart, total);
        string newValue = complementary ? "complementary" : Describe(mode, split ? request.Firstpart : null, total);
        if (string.Equals(oldValue, newValue, StringComparison.OrdinalIgnoreCase))
            return BadRequest(new { status = "Error", message = "The bill already has this payment mode" });

        bill.Paymentmode = complementary ? (mode ?? "complementary") : mode;
        bill.Firstpart = split ? Math.Round(request.Firstpart!.Value, 2) : null;
        // A paid bill is paid in full; a complimentary one has nothing paid.
        bill.Paidamount = complementary ? 0m : bill.Totalamount;
        bill.Iscomplementary = complementary;
        bill.Complementaryreason = complementary ? (request.Complementaryreason ?? request.Reason) : null;
        bill.Lifecyclestatus = complementary ? BillLifecycle.Complementary : BillLifecycle.Finalized;
        bill.Status = "paid";
        bill.Updatedby = tenant.UserId;
        int? partyId = await _context.Billdetails.Where(d => d.Billid == bill.Billid).Join(_context.Orders, d => d.Orderid, o => o.Orderid, (d, o) => o.Partyid)
            .FirstOrDefaultAsync(p => p != null);
        _dinein.Audit(DineinEvents.PaymentModeChanged, bill.Branchid, bill.Outletid, tenant.UserId, partyId: partyId, billId: bill.Billid,
            approvedBy: approverId, oldValue: oldValue, newValue: newValue, notes: request.Reason);
        await _context.SaveChangesAsync();
        return Ok(new { status = "Success", message = $"Bill {bill.Billnumber}: {oldValue} -> {newValue}" });
    }

    // Payment mode changes (old mode, new mode, who, approver, when).
    [Authorize(Roles = "Cashier,Manager,Admin,SuperAdmin")]
    [HttpGet("PaymentModeChanges")]
    public async Task<IActionResult> PaymentModeChanges(DateTime? fromDate, DateTime? toDate, int? branchId = null)
    {
        var tenant = await _tenant.GetAsync();
        var dayFrom = (fromDate ?? DateTime.Today).Date;
        var dayTo = (toDate ?? dayFrom).Date.AddDays(1);
        var rows = await _context.DineinAudits.AsNoTracking().ForBranch(tenant, branchId)
            .Where(a => a.Event == DineinEvents.PaymentModeChanged && a.Createdat >= dayFrom && a.Createdat < dayTo)
            .OrderByDescending(a => a.Createdat)
            .Select(a => new
            {
                a.Createdat, a.Oldvalue, a.Newvalue, a.Notes, a.Billid,
                billnumber = _context.Billheaders.Where(b => b.Billid == a.Billid).Select(b => b.Billnumber).FirstOrDefault(),
                amount = _context.Billheaders.Where(b => b.Billid == a.Billid).Select(b => b.Totalamount).FirstOrDefault(),
                user = _context.Users.Where(u => u.Userid == a.Userid).Select(u => u.Username).FirstOrDefault(),
                approvedby = _context.Users.Where(u => u.Userid == a.Approvedby).Select(u => u.Username).FirstOrDefault()
            }).ToListAsync();
        return Ok(new { status = "Success", data = rows });
    }

    // Today's settled dine-in party bills (Club bills screen: reprint / change payment mode).
    [Authorize(Roles = "Cashier,Manager,Admin,SuperAdmin,Captain")]
    [HttpGet("PartyBills")]
    public async Task<IActionResult> PartyBills(DateTime? date)
    {
        var tenant = await _tenant.GetAsync();
        var day = (date ?? await _context.BusinessDateAsync(tenant.BranchId)).Date;
        var bills = await _context.Billheaders.AsNoTracking()
            .Where(b => b.Branchid == tenant.BranchId && b.Businessdate != null && b.Businessdate.Value.Date == day)
            .Where(b => b.Billdetails.Any(d => d.Order.Partyid != null))
            .OrderByDescending(b => b.Billid)
            .Select(b => new { b.Billid, b.Billnumber, b.Datetime, b.Totalamount, b.Paymentmode, b.Iscomplementary, b.Lifecyclestatus, b.Status })
            .ToListAsync();
        // Party codes per bill, in a second query (EF cannot translate a DISTINCT list inside the projection).
        var billIds = bills.Select(b => b.Billid).ToList();
        var codes = await (from d in _context.Billdetails
                           join o in _context.Orders on d.Orderid equals o.Orderid
                           join p in _context.Parties on o.Partyid equals p.Partyid
                           where billIds.Contains(d.Billid)
                           select new { d.Billid, p.Partycode }).Distinct().ToListAsync();
        var data = bills.Select(b => new
        {
            b.Billid, b.Billnumber, b.Datetime, b.Totalamount, b.Paymentmode, b.Iscomplementary, b.Lifecyclestatus, b.Status,
            parties = codes.Where(c => c.Billid == b.Billid).Select(c => c.Partycode).OrderBy(c => c).ToList()
        }).ToList();
        return Ok(new { status = "Success", data });
    }

    public class BillChangeRequest
    {
        public string? Reason { get; set; }
    }

    // Cancels a settled (or reopened) bill of the open work period. Branch switch "ordercancel" must be on.
    // The bill stays listed as cancelled (who / when / why) and is left out of every total.
    // Branch heads and outlet owners only.
    [Authorize(Roles = "Admin,SuperAdmin")]
    [HttpPost("{id}/Cancel")]
    public async Task<IActionResult> CancelSettledBill(int id, [FromBody] BillChangeRequest request)
    {
        var tenant = await _tenant.GetAsync();
        var (bill, error) = await LoadForChangeAsync(tenant, id, request?.Reason, edit: false);
        if (bill == null)
            return error!;

        var orderIds = await _context.Billdetails.Where(d => d.Billid == bill.Billid).Select(d => d.Orderid).ToListAsync();
        var orders = await _context.Orders.Where(o => orderIds.Contains(o.Orderid)).ToListAsync();
        foreach (var o in orders)
            o.Status = "cancelled";

        bill.Lifecyclestatus = BillLifecycle.Cancelled;
        // Payment status: a cancelled bill is unpaid. "Cancelled" lives in Lifecyclestatus only,
        // and every total skips it by lifecycle, so it is not counted as unpaid money.
        bill.Status = "unpaid";
        bill.Cancelreason = request!.Reason!.Trim();
        bill.Cancelledby = tenant.UserId;
        bill.Cancelledat = DateTime.Now;
        bill.Updatedby = tenant.UserId;
        await _context.SaveChangesAsync();

        // A reopened bill had its orders open on a table: free it again.
        await _dinein.CloseFinishedPartiesAsync(orders.Select(o => o.Partyid), tenant.UserId);
        await _seating.ReleaseIfFreeAsync(orders.Select(o => o.Tableid), tenant.UserId);
        await SendOrderSettledAsync(bill, orders, tenant.Username);
        await SendTableStatusAsync(bill, orders);
        return Ok(new { status = "Success", message = $"Bill {bill.Billnumber} cancelled" });
    }

    // Reopens a settled bill of the open work period so its items can be changed: its orders are open again
    // on the table (or the order type's screen); settling again keeps the bill number. Branch switch "orderedit" must be on.
    [Authorize(Roles = "Admin,SuperAdmin,Captain")]
    [HttpPost("{id}/Reopen")]
    public async Task<IActionResult> ReopenSettledBill(int id, [FromBody] BillChangeRequest request)
    {
        var tenant = await _tenant.GetAsync();
        var (bill, error) = await LoadForChangeAsync(tenant, id, request?.Reason, edit: true);
        if (bill == null)
            return error!;
        if (bill.Branchid != tenant.BranchId)
            return BadRequest(new { status = "Error", message = "Only a user of the bill's own branch can edit it, because new items are taken in your branch" });

        var orderIds = await _context.Billdetails.Where(d => d.Billid == bill.Billid).Select(d => d.Orderid).ToListAsync();
        var orders = await _context.Orders.Where(o => orderIds.Contains(o.Orderid) && o.Status != "cancelled").ToListAsync();
        if (orders.Count == 0)
            return BadRequest(new { status = "Error", message = "This bill has no orders left to edit" });
        // Party bills (seat flow) are changed with the payment-mode change, or cancelled and billed again.
        if (orders.Any(o => o.Partyid != null))
            return BadRequest(new { status = "Error", message = "Dine-in party bills are not reopened: change their items with Edit bill (Bill/{id}/EditItems)." });

        var tableIds = orders.Where(o => o.Tableid > 0).Select(o => o.Tableid!.Value).Distinct().ToList();
        if (tableIds.Count > 1)
            return BadRequest(new { status = "Error", message = "The orders of this bill are on different tables and cannot be reopened" });

        Table? table = null;
        int orderTypeId = orders[0].Ordertypeid.GetValueOrDefault();
        if (tableIds.Count == 1)
        {
            table = await _context.Tables.FirstOrDefaultAsync(t => t.Tableid == tableIds[0]);
            if (table == null)
                return BadRequest(new { status = "Error", message = "The table of this bill no longer exists" });
            bool inUse = table.Tablestate != TableStates.Available
                || table.Mergedinto != null
                || await _context.Tables.AnyAsync(t => t.Mergedinto == table.Tableid)
                || await _seating.HasOpenOrdersAsync(table.Tableid)
                || await _context.WaitlistTokens.AnyAsync(t => t.Tableid == table.Tableid && t.Status == TokenStatus.Called);
            if (inUse)
                return BadRequest(new { status = "Error", message = $"Table {table.Tablename} is in use. Free it first, then edit this bill." });
        }
        else if (await _context.Orders.AnyAsync(o => o.Branchid == bill.Branchid && o.Ordertypeid == orderTypeId
                     && (o.Tableid == null || o.Tableid == 0) && o.Status == "submitted"))
        {
            // That screen lists every open order of the type, so one reopened bill at a time.
            return BadRequest(new { status = "Error", message = "Another order of this type is still open. Settle it first, then edit this bill." });
        }

        foreach (var o in orders)
        {
            o.Status = "submitted";
            o.PrintedF = false;
        }
        bill.Lifecyclestatus = BillLifecycle.Reopened;
        bill.Reopenreason = request!.Reason!.Trim();
        bill.Reopenedby = tenant.UserId;
        bill.Reopenedat = DateTime.Now;
        bill.Updatedby = tenant.UserId;
        if (table != null)
            _seating.SetState(table, TableStates.Occupied, tenant.UserId, TableEvents.StateChanged, notes: $"Bill {bill.Billnumber} reopened");
        await _context.SaveChangesAsync();

        await SendTableStatusAsync(bill, orders);
        await _seating.NotifyAsync(bill.Branchid);
        return Ok(new
        {
            status = "Success",
            message = $"Bill {bill.Billnumber} reopened for editing",
            data = new { billid = bill.Billid, tableid = table?.Tableid ?? 0, floorid = table?.Floorid ?? 0, tablename = table?.Tablename, ordertypeid = orderTypeId }
        });
    }

    // Rules shared by cancel and reopen; returns the bill (tracked) or the refusal.
    public class EditItemsRequest
    {
        public string? Reason { get; set; }
        // New quantity per line of the bill (0 = remove). Lines not listed stay as they are.
        public List<EditLineQty> Lines { get; set; } = new();
        // Items added to the bill.
        public List<EditAddItem> Add { get; set; } = new();
    }
    public class EditLineQty { public int Orderdetailid { get; set; } public int Qty { get; set; } }
    public class EditAddItem { public int Itemid { get; set; } public int Qty { get; set; } }

    // The items of a settled bill for the "Edit bill" popup: its lines, whether it is a dine-in party bill
    // (edited in place) and the menu items that can be added.
    [Authorize(Roles = "Admin,SuperAdmin,Captain")]
    [HttpGet("{id:int}/EditLines")]
    public async Task<IActionResult> GetEditLines(int id)
    {
        var tenant = await _tenant.GetAsync();
        var bill = await _context.Billheaders.AsNoTracking().ForBranch(tenant).FirstOrDefaultAsync(b => b.Billid == id);
        if (bill == null)
            return NotFound(new { status = "Error", message = "Bill not found" });
        var orderIds = await _context.Billdetails.Where(d => d.Billid == id).Select(d => d.Orderid).ToListAsync();
        var orders = await _context.Orders.AsNoTracking().Where(o => orderIds.Contains(o.Orderid) && o.Status != "cancelled")
            .Select(o => new { o.Orderid, o.Ordernumber, o.Partyid }).ToListAsync();
        var activeIds = orders.Select(o => o.Orderid).ToList();
        var numbers = orders.ToDictionary(o => o.Orderid, o => o.Ordernumber);
        var lines = await _context.Orderdetails.AsNoTracking().Where(d => activeIds.Contains(d.Orderid))
            .OrderBy(d => d.Orderid).ThenBy(d => d.Orderdetailid)
            .Select(d => new
            {
                d.Orderdetailid, d.Orderid, d.Itemid, d.Qty, d.Price,
                item = _context.Items.Where(i => i.Itemid == d.Itemid).Select(i => i.Itemname).FirstOrDefault(),
                seat = _context.Seats.Where(s => s.Seatid == d.Seatid).Select(s => s.Seatname).FirstOrDefault()
            }).ToListAsync();
        var items = await _context.Items.AsNoTracking().Where(i => i.Branchid == bill.Branchid && i.Active != false)
            .OrderBy(i => i.Itemname).Select(i => new { i.Itemid, i.Itemname, price = i.Defaultprice ?? 0m }).ToListAsync();
        return Ok(new
        {
            status = "Success",
            partyBill = orders.Any(o => o.Partyid != null),
            bill = new { bill.Billid, bill.Billnumber, bill.Totalamount, bill.Subtotal, bill.Tax, bill.Discount, bill.Extraamount, bill.Iscomplementary },
            lines = lines.Select(l => new { l.Orderdetailid, l.Orderid, ordernumber = numbers.GetValueOrDefault(l.Orderid), l.Itemid, l.item, l.seat, l.Qty, l.Price }),
            items
        });
    }

    // Edits the items of a settled bill in place (dine-in party bills, which are not reopened): quantities
    // changed, items removed or added. Nothing happens to the party, its seats or the table. A removed
    // quantity is kept as a cancelled line (reason = the edit reason); tax, discount and extra charges are
    // worked out again and the bill keeps its number, payment mode and settled state. Same rules as
    // "Reopen for editing": branch switch "orderedit" on, bill of the open work period, a reason.
    [Authorize(Roles = "Admin,SuperAdmin,Captain")]
    [HttpPost("{id:int}/EditItems")]
    public async Task<IActionResult> EditSettledBillItems(int id, [FromBody] EditItemsRequest request)
    {
        var tenant = await _tenant.GetAsync();
        var (bill, error) = await LoadForChangeAsync(tenant, id, request?.Reason, edit: true);
        if (bill == null)
            return error!;
        string reason = request!.Reason!.Trim();

        var orderIds = await _context.Billdetails.Where(d => d.Billid == bill.Billid).Select(d => d.Orderid).ToListAsync();
        var orders = await _context.Orders.Where(o => orderIds.Contains(o.Orderid) && o.Status != "cancelled").OrderBy(o => o.Orderid).ToListAsync();
        if (orders.Count == 0)
            return BadRequest(new { status = "Error", message = "This bill has no orders left to edit" });
        var activeOrderIds = orders.Select(o => o.Orderid).ToList();
        // Every live line of the bill is tracked, so the order totals are worked out from all of them.
        var lines = await _context.Orderdetails.Where(d => activeOrderIds.Contains(d.Orderid)).ToListAsync();
        var byId = lines.ToDictionary(l => l.Orderdetailid);

        var newQty = lines.ToDictionary(l => l.Orderdetailid, l => l.Qty);
        foreach (var e in request.Lines ?? new())
        {
            if (!byId.ContainsKey(e.Orderdetailid))
                return BadRequest(new { status = "Error", message = "An item of this bill has changed. Open the bill again." });
            if (e.Qty < 0 || e.Qty > 999)
                return BadRequest(new { status = "Error", message = "Quantity must be between 0 and 999" });
            newQty[e.Orderdetailid] = e.Qty;
        }
        var adds = (request.Add ?? new()).Where(a => a.Qty != 0).ToList();
        if (adds.Any(a => a.Qty < 0 || a.Qty > 999))
            return BadRequest(new { status = "Error", message = "Quantity must be between 1 and 999" });
        var addIds = adds.Select(a => a.Itemid).Distinct().ToList();
        var addItems = await _context.Items.AsNoTracking().Where(i => addIds.Contains(i.Itemid) && i.Branchid == bill.Branchid)
            .ToDictionaryAsync(i => i.Itemid);
        if (addItems.Count != addIds.Count)
            return BadRequest(new { status = "Error", message = "An added item was not found in this branch" });

        bool anyChange = adds.Count > 0 || lines.Any(l => newQty[l.Orderdetailid] != l.Qty);
        if (!anyChange)
            return BadRequest(new { status = "Error", message = "Nothing was changed" });
        if (adds.Count == 0 && newQty.Values.All(q => q == 0))
            return BadRequest(new { status = "Error", message = "Every item would be removed. Cancel the bill instead." });

        var now = DateTime.Now;
        var changes = new List<string>();
        var cancelRequest = new LineCancelRequest(null, reason, null, null);
        await using var tx = await _context.Database.BeginTransactionAsync();
        foreach (var line in lines)
        {
            int qty = newQty[line.Orderdetailid];
            if (qty == line.Qty)
                continue;
            var order = orders.First(o => o.Orderid == line.Orderid);
            changes.Add($"item {line.Itemid} qty {line.Qty} -> {qty}");
            if (qty < line.Qty)
                _cancel.Cancel(order, line, line.Qty - qty, cancelRequest, tenant.UserId, null);
            else
            {
                line.Qty = qty;
                line.Sumofprice = line.Qty * line.Price;
            }
        }
        // Added items go on the bill's first order; served already, so no KOT.
        var first = orders[0];
        foreach (var a in adds)
        {
            decimal price = addItems[a.Itemid].Defaultprice ?? 0m;
            _context.Orderdetails.Add(new Orderdetail
            {
                Orderid = first.Orderid,
                Itemid = a.Itemid,
                Qty = a.Qty,
                Price = price,
                Sumofprice = a.Qty * price,
                KOTStatus = KotStatuses.PickedUp,
                Kotstatusat = now,
                Note = "Added while editing the bill",
                Branchid = first.Branchid,
                Outletid = first.Outletid
            });
            changes.Add($"added item {a.Itemid} x{a.Qty}");
        }
        foreach (var o in orders)
            _cancel.RecalculateOrder(o);
        await _context.SaveChangesAsync();

        // Amounts again from the bill's orders, with the bill's discount (same as settling).
        var liveIds = orders.Where(o => o.Status != "cancelled").Select(o => o.Orderid).ToList();
        int? billDiscountId = bill.Discountid ?? await _context.Billdetails.Where(d => d.Billid == bill.Billid && d.Discountid > 0)
            .Select(d => d.Discountid).FirstOrDefaultAsync();
        var amounts = await _calc.CalculateForOrdersAsync(bill.Branchid.GetValueOrDefault(), liveIds, billDiscountId, (double)(bill.Customdiscount ?? 0m),
            BillDiscount.From(bill.Billdiscounttype, bill.Billdiscountvalue));
        decimal oldTotal = bill.Totalamount ?? 0m;
        bill.Totalamount = (decimal)amounts.Total;
        bill.Tax = (decimal)amounts.Tax;
        bill.Subtotal = (decimal)amounts.SubTotal;
        bill.Discount = (decimal)amounts.Discount;
        bill.Discountid = amounts.Discount != 0 ? amounts.DiscountId : null;
        bill.Extraamount = (decimal)amounts.ExtraAmount;
        // A fully paid bill stays fully paid with its payment mode.
        if (bill.Iscomplementary != true && (bill.Paidamount ?? 0m) >= oldTotal)
            bill.Paidamount = bill.Totalamount;
        bill.Updatedby = tenant.UserId;
        HttpContext.Items[ActivityLogInterceptor.ReasonKey] = reason;
        await _context.SaveChangesAsync();
        await tx.CommitAsync();

        return Ok(new
        {
            status = "Success",
            message = $"Bill {bill.Billnumber} updated: {oldTotal:0.00} -> {bill.Totalamount:0.00}",
            data = new { bill.Billid, bill.Billnumber, oldTotal, bill.Totalamount }
        });
    }

    private async Task<(Billheader? Bill, IActionResult? Error)> LoadForChangeAsync(TenantInfo tenant, int id, string? reason, bool edit)
    {
        if (string.IsNullOrWhiteSpace(reason) || reason.Trim().Length > 250)
            return (null, BadRequest(new { status = "Error", message = "A reason is required (up to 250 characters)" }));

        var bill = await _context.Billheaders.ForBranch(tenant).FirstOrDefaultAsync(b => b.Billid == id);
        if (bill == null)
            return (null, NotFound(new { status = "Error", message = "Bill not found" }));

        var rules = await BillChangeRulesAsync(new[] { bill.Branchid });
        rules.TryGetValue(bill.Branchid.GetValueOrDefault(), out var rule);
        if (edit ? rule?.Edit != true : rule?.Cancel != true)
            return (null, BadRequest(new { status = "Error", message = edit ? "Editing settled bills is switched off for this branch" : "Cancelling settled bills is switched off for this branch" }));

        bool stateOk = edit ? BillLifecycle.IsSettled(bill.Lifecyclestatus)
                            : BillLifecycle.IsSettled(bill.Lifecyclestatus) || bill.Lifecyclestatus == BillLifecycle.Reopened;
        if (!stateOk)
            return (null, BadRequest(new { status = "Error", message = edit ? "Only a settled bill can be edited" : "Only a settled bill can be cancelled" }));

        if (rule!.OpenDate == null || bill.Businessdate?.Date != rule.OpenDate.Value.ToDateTime(TimeOnly.MinValue))
            return (null, BadRequest(new { status = "Error", message = "Only bills of the open work period can be changed" }));

        return (bill, null);
    }

    private record BillChangeRule(bool Cancel, bool Edit, DateOnly? OpenDate);

    // Per branch: the two switches and the business date of its open work period.
    private async Task<Dictionary<int, BillChangeRule>> BillChangeRulesAsync(IEnumerable<int?> branchIds)
    {
        var ids = branchIds.Where(b => b.HasValue).Select(b => b!.Value).Distinct().ToList();
        var rows = await _context.Branches.AsNoTracking().Where(b => ids.Contains(b.Branchid))
            .Select(b => new
            {
                b.Branchid, b.Ordercancel, b.Orderedit,
                OpenDate = _context.Workperiods.Where(w => w.Branchid == b.Branchid && w.Status == "open")
                    .OrderByDescending(w => w.Date).Select(w => (DateOnly?)w.Date).FirstOrDefault()
            })
            .ToListAsync();
        return rows.ToDictionary(r => r.Branchid, r => new BillChangeRule(r.Ordercancel, r.Orderedit, r.OpenDate));
    }

    // SignalR "OrderSettled" for every order of the bill (sent by CreateBill and UpdateBill).
    private async Task SendOrderSettledAsync(Billheader bill, List<Order> orders, string username)
    {
        // =============================
        // SignalR Notification (OrderSettled)
        // =============================
        foreach (var ord in orders)
        {
            var orderTypeName = await _context.Ordertypes
                .Where(ot => ot.Ordertypeid == ord.Ordertypeid)
                .Select(ot => ot.Ordertypename)
                .FirstOrDefaultAsync();

            var captainName = await _context.Users
                .Where(u => u.Userid == ord.Createdby)
                .Select(u => u.Username)
                .FirstOrDefaultAsync() ?? username;

            var orderDetails = await _context.Orderdetails
                .Where(od => od.Orderid == ord.Orderid)
                .Select(od => new
                {
                    OrderDetailId = od.Orderdetailid,
                    OrderId = od.Orderid,
                    ItemId = od.Itemid,
                    Name = _context.Items
                        .Where(i => i.Itemid == od.Itemid)
                        .Select(i => i.Itemname)
                        .FirstOrDefault(),
                    Qty = od.Qty,
                    Price = od.Price,
                    SumOfPrice = od.Sumofprice,
                    KOTStatus = od.KOTStatus
                })
                .ToListAsync();

            var settledOrderPayload = new
            {
                OrderId = ord.Orderid,
                OrderNumber = ord.Ordernumber,
                OrderStatus = ord.Status,
                BillId = bill.Billid,
                BillNumber = bill.Billnumber,
                LifecycleStatus = bill.Lifecyclestatus,
                Captain = captainName,
                Date = ord.Timedate.ToString("yyyy-MM-dd HH:mm:ss"),
                OrderTypeId = ord.Ordertypeid,
                OrderTypeName = orderTypeName,
                OrderDetails = orderDetails
            };

            // Wrap with Key and Value payload structure
            var signalRData = new
            {
                Key = "Cashier", // Set to your target audience key (e.g., "Settled", "Captain", or "Cashier")
                Value = settledOrderPayload
            };

            await _hub.Clients.Groups(KOTNotificationHub.GroupsFor(bill.Branchid)).SendAsync("OrderSettled", signalRData);
        }
        // =============================
        // SignalR end
        // =============================
    }

    // SignalR "TableStatus" for the tables of the bill's orders (sent by CreateBill and UpdateBill).
    private async Task SendTableStatusAsync(Billheader bill, List<Order> orders)
    {
        // =============================
        // SignalR Notification (Table Status)
        // =============================

        foreach (var ord in orders)
        {
            if (ord.Tableid == null || ord.Tableid <= 0)
                continue;

            var table = await _context.Tables
                .FirstOrDefaultAsync(t => t.Tableid == ord.Tableid);

            if (table == null)
                continue;

            var tableStatusPayload = new
            {
                tableid = table.Tableid,
                floorid = table.Floorid,
                orderTotalAmount = ord.Totalprice ?? 0,
                orderStatus = ord.Status,
                printStatus = ord.PrintedF
            };

            await _hub.Clients.Groups(KOTNotificationHub.GroupsFor(bill.Branchid)).SendAsync(
                "TableStatus",
                tableStatusPayload
            );
        }

        // =============================
        // SignalR Notification End
        // =============================
    }

    [HttpGet("GetAllBills")]
    public async Task<IActionResult> GetAllBills()
    {
        // Owners see every branch of their outlet, everyone else their own branch.
        var tenant = await _tenant.GetAsync();
        var list = await _context.Billheaders.ForBranch(tenant)
            .Include(b => b.Billdetails)
            .Select(b => new
            {
                b.Billid,
                b.Billname,
                b.Gstin,
                b.Address,
                b.Customerid,
                b.Notes,
                b.Datetime,
                b.Phone,
                b.Totalamount,
                b.Subtotal,
                b.Extraamount,
                b.Tax,
                b.Discount,
                b.Lifecyclestatus,
                billdetail = b.Billdetails.Select(d => new { d.Billdetailid, d.Billid, d.Orderid, d.Taxid, d.Discountid, d.Extraamountid }).ToList()
            })
            .OrderByDescending(p => p.Datetime)
            .ThenByDescending(p => p.Billid)
            .ToListAsync();

        if (!list.Any())
        {
            return Ok(new { status = "Success", message = "no bills found", data = (object)null });
        }

        return Ok(new { status = "Success", message = "bills retrieved successfully", data = list });
    }

    [HttpGet("GetBillById/{id}")]
    public async Task<IActionResult> GetBillById(int id)
    {
        var tenant = await _tenant.GetAsync();
        var bill = await _context.Billheaders.ForBranch(tenant)
            .Include(b => b.Billdetails)
            .Select(o => new
            {
                o.Billid,
                o.Billname,
                o.Gstin,
                o.Address,
                o.Customerid,
                o.Notes,
                o.Datetime,
                o.Phone,
                o.Totalamount,
                o.Tax,
                o.Discount,
                o.Subtotal,
                o.Extraamount,
                o.Paidamount,
                o.Paymentmode,
                o.Status,
                o.Iscomplementary,
                o.Complementaryreason,
                o.Lifecyclestatus,
                o.Businessdate,
                createdby = _context.Users
                    .Where(p => (int?)p.Userid == o.CreatedBy)
                    .Select(m => m.Username)
                    .FirstOrDefault(),
                billdetail = o.Billdetails.Select(d => new { d.Billdetailid, d.Billid, d.Orderid, d.Taxid, d.Discountid, d.Extraamountid }).ToList()
            })
            .FirstOrDefaultAsync(b => b.Billid == id);

        if (bill == null)
        {
            return Ok(new { status = "Error", message = "Bill not found." });
        }

        return Ok(new { status = "Success", message = "Bill retrieved successfully.", data = bill });
    }

    // One bill with its items (view icon on the take away / home delivery screens):
    // data = items (name, qty, price, amount), bill = header details and totals.
    [HttpGet("{id:int}/Items")]
    public async Task<IActionResult> GetBillItems(int id)
    {
        var tenant = await _tenant.GetAsync();
        var header = await _context.Billheaders.ForBranch(tenant).AsNoTracking().FirstOrDefaultAsync(b => b.Billid == id);
        if (header == null)
            return NotFound(new { status = "Error", message = "Bill not found" });
        var orders = await _context.Billdetails.AsNoTracking().Where(d => d.Billid == id && d.Order.Status != "cancelled")
            .Select(d => new { d.Orderid, d.Order.Ordernumber, d.Order.Ordertypeid }).Distinct().ToListAsync();
        var orderIds = orders.Select(o => o.Orderid).ToList();
        var data = await _context.Orderdetails.AsNoTracking().Where(d => orderIds.Contains(d.Orderid))
            .OrderBy(d => d.Orderdetailid)
            .Select(d => new
            {
                d.Orderdetailid,
                Name = _context.Items.Where(i => i.Itemid == d.Itemid).Select(i => i.Itemname).FirstOrDefault(),
                d.Qty,
                d.Price,
                Amount = d.Sumofprice ?? d.Qty * d.Price
            })
            .ToListAsync();
        var typeId = orders.Select(o => o.Ordertypeid).FirstOrDefault();
        string? orderType = typeId.HasValue
            ? await _context.Ordertypes.Where(t => t.Ordertypeid == typeId).Select(t => t.Ordertypename).FirstOrDefaultAsync()
            : null;
        var bill = new
        {
            header.Billid, header.Billnumber, header.Datetime, header.Businessdate,
            header.Billname, header.Phone, header.Address, header.Notes,
            header.Subtotal, header.Tax, header.Discount, header.Extraamount, header.Totalamount,
            header.Paidamount, header.Paymentmode, header.Status, header.Lifecyclestatus,
            header.Iscomplementary, header.Complementaryreason,
            OrderType = orderType,
            OrderNumbers = string.Join(", ", orders.Select(o => o.Ordernumber ?? o.Orderid.ToString()))
        };
        return Ok(new { status = "Success", data, bill });
    }

    [HttpPost("DeleteBill/{id}")]
    public async Task<IActionResult> DeleteBill(int id)
    {
        var tenant = await _tenant.GetAsync();
        var bill = await _context.Billheaders.ForBranch(tenant)
            .Include(b => b.Billdetails)
            .FirstOrDefaultAsync(b => b.Billid == id);

        if (bill == null)
        {
            return NotFound(new { status = "Error", message = "Bill not found." });
        }

        _context.Billdetails.RemoveRange(bill.Billdetails);
        _context.Billheaders.Remove(bill);
        await _context.SaveChangesAsync();

        return Ok(new { status = "Success", message = "Bill deleted successfully!" });
    }

    // Shared order type 3 = Home Delivery (see OrderTypeController).
    private const int HomeDeliveryOrderTypeId = 3;

    // Home delivery bills of a period with the customer's name / phone / address, for the delivery
    // report page. The address saved on the bill wins; else the customer master's address.
    [Authorize(Roles = "Admin,SuperAdmin,Captain")]
    [HttpGet("HomeDeliveryBills")]
    public async Task<IActionResult> GetHomeDeliveryBills(DateTime? fromDate, DateTime? toDate, int? branchId = null)
    {
        var tenant = await _tenant.GetAsync();
        var query = _context.Billheaders.AsNoTracking().ForBranch(tenant, branchId)
            .Where(b => b.Billdetails.Any(d => d.Order.Ordertypeid == HomeDeliveryOrderTypeId));
        if (fromDate.HasValue)
            query = query.Where(b => b.Businessdate.Value.Date >= fromDate.Value.Date);
        if (toDate.HasValue)
            query = query.Where(b => b.Businessdate.Value.Date <= toDate.Value.Date);

        var bills = await query
            .OrderByDescending(b => b.Datetime).ThenByDescending(b => b.Billid)
            .Select(b => new
            {
                b.Billid, b.Billnumber, b.Billname, b.Phone, b.Address, b.Customerid, b.Notes, b.Datetime, b.Businessdate,
                b.Subtotal, b.Tax, b.Discount, b.Extraamount, b.Totalamount, b.Paidamount, b.Paymentmode,
                b.Status, b.Lifecyclestatus, b.Iscomplementary, b.Branchid,
                OrderIds = b.Billdetails.Select(d => d.Orderid).ToList()
            })
            .ToListAsync();

        var customerIds = bills.Where(b => b.Customerid != null).Select(b => b.Customerid!.Value).Distinct().ToList();
        var customers = await _context.Customers.AsNoTracking().Where(c => customerIds.Contains(c.Customerid))
            .ToDictionaryAsync(c => c.Customerid, c => new { c.Name, c.Contactnumber, c.Address });
        var branchIdsUsed = bills.Select(b => b.Branchid).Distinct().ToList();
        var branchNames = await _context.Branches.AsNoTracking().Where(br => branchIdsUsed.Contains((int?)br.Branchid))
            .ToDictionaryAsync(br => br.Branchid, br => br.Branchname);

        // Items of each bill (summed per item, like the printed ticket), for the delivery cards.
        var orderIdsUsed = bills.SelectMany(b => b.OrderIds).Distinct().ToList();
        var lines = await _context.Orderdetails.AsNoTracking()
            .Where(od => orderIdsUsed.Contains(od.Orderid) && od.Qty > 0)
            .Select(od => new { od.Orderid, od.Itemid, od.Qty, od.Sumofprice })
            .ToListAsync();
        var itemIdsUsed = lines.Select(l => l.Itemid).Distinct().ToList();
        var itemNames = await _context.Items.AsNoTracking().Where(i => itemIdsUsed.Contains(i.Itemid))
            .ToDictionaryAsync(i => i.Itemid, i => i.Itemname);
        var linesByOrder = lines.ToLookup(l => l.Orderid);

        static string? Pick(string? first, string? second) => string.IsNullOrWhiteSpace(first) ? second : first;
        var data = bills.Select(b =>
        {
            var c = b.Customerid is int cid ? customers.GetValueOrDefault(cid) : null;
            return new
            {
                b.Billid, b.Billnumber, b.Datetime, b.Businessdate, b.Notes,
                customerName = Pick(b.Billname, c?.Name),
                phone = Pick(b.Phone, c?.Contactnumber),
                address = Pick(b.Address, c?.Address),
                b.Subtotal, b.Tax, b.Discount, b.Extraamount, b.Totalamount, b.Paidamount, b.Paymentmode,
                b.Status, b.Lifecyclestatus, b.Iscomplementary,
                branch = b.Branchid is int bid ? branchNames.GetValueOrDefault(bid) : null,
                b.OrderIds,
                items = b.OrderIds.SelectMany(oid => linesByOrder[oid])
                    .GroupBy(l => l.Itemid)
                    .Select(g => new
                    {
                        itemId = g.Key,
                        itemName = itemNames.GetValueOrDefault(g.Key) ?? "Unknown Item",
                        qty = g.Sum(x => x.Qty),
                        amount = g.Sum(x => x.Sumofprice.GetValueOrDefault())
                    })
                    .ToList(),
                // Bills that were printed or settled can be printed again; open / cancelled ones cannot.
                canReprint = b.Lifecyclestatus != BillLifecycle.Cancelled && b.Lifecyclestatus != BillLifecycle.Reopened
            };
        }).ToList();

        var counted = data.Where(b => b.Lifecyclestatus != BillLifecycle.Cancelled).ToList();
        return Ok(new
        {
            status = "Success",
            count = counted.Count,
            totalAmount = counted.Sum(b => b.Totalamount.GetValueOrDefault()),
            data
        });
    }

    // Prints a bill again on the bill printer (in the background, like the first print).
    // Same ticket as the settle print (BillPrintService), plus a "** REPRINT **" line on top.
    [Authorize(Roles = "Admin,SuperAdmin,Captain")]
    [HttpPost("{id}/Reprint")]
    public async Task<IActionResult> ReprintBill(int id)
    {
        var tenant = await _tenant.GetAsync();
        var bill = await _context.Billheaders.AsNoTracking().ForBranch(tenant)
            .Where(b => b.Billid == id)
            .Select(b => new { b.Billid, b.Billnumber, b.Branchid, b.Lifecyclestatus })
            .FirstOrDefaultAsync();
        if (bill == null)
            return NotFound(new { status = "Error", message = "Bill not found" });
        if (bill.Lifecyclestatus == BillLifecycle.Cancelled)
            return BadRequest(new { status = "Error", message = "A cancelled bill cannot be printed" });
        if (bill.Lifecyclestatus == BillLifecycle.Reopened)
            return BadRequest(new { status = "Error", message = "This bill is open for editing. Settle it first." });

        _printer.QueueBill(bill.Billid, tenant.UserId, bill.Branchid, reprint: true);
        return Ok(new { status = "Success", message = $"Bill {bill.Billnumber} sent to the printer" });
    }

    [Authorize(Roles = "Admin,SuperAdmin,Captain")]
    [HttpGet("GetBillOrderReport")]
    public async Task<IActionResult> GetBillOrderReport(DateTime? fromDate, DateTime? toDate, string? status, string? orderType, int? branchId = null)
    {
        var tenant = await _tenant.GetAsync();
        // Same filters and result as before, but flat queries + name lookups instead of a sub-query per
        // bill / order / item (and the order-type filter by id, which used to time out on large data).
        var query = _context.Billheaders.AsNoTracking().ForBranch(tenant, branchId);
        if (fromDate.HasValue)
        {
            query = query.Where(b => b.Businessdate.Value.Date >= fromDate.Value.Date);
        }
        if (toDate.HasValue)
        {
            query = query.Where(b => b.Businessdate.Value.Date <= toDate.Value.Date);
        }
        if (!string.IsNullOrWhiteSpace(status) && status.ToLower() != "all")
        {
            query = query.Where(b => b.Status.ToLower() == status.ToLower());
        }
        if (!string.IsNullOrWhiteSpace(orderType) && orderType.ToLower() != "all")
        {
            string typeName = orderType.ToLower();
            var typeIds = await _context.Ordertypes.AsNoTracking()
                .Where(o => o.Ordertypename.ToLower() == typeName)
                .Select(o => (int?)o.Ordertypeid)
                .ToListAsync();
            query = query.Where(b => b.Billdetails.Any(d => typeIds.Contains(d.Order.Ordertypeid)));
        }

        var bills = await query
            .OrderByDescending(b => b.Datetime).ThenByDescending(b => b.Billid)
            .Select(b => new
            {
                b.Billid, b.Billnumber, b.Billname, b.Gstin, b.Address, b.Customerid, b.Notes, b.Datetime, b.Phone,
                b.Totalamount, b.Subtotal, b.Extraamount, b.Tax, b.Discount, b.Discountid, b.Taxid, b.Paidamount,
                b.Paymentmode, b.Firstpart, b.Status, b.Complementaryreason, b.Iscomplementary, b.Businessdate, b.Lifecyclestatus,
                b.Branchid, b.CreatedBy, b.Cancelreason, b.Cancelledby, b.Cancelledat, b.Reopenreason, b.Reopenedby, b.Reopenedat
            })
            .ToListAsync();
        var billIds = bills.Select(b => b.Billid).ToList();

        var billOrders = await (from d in _context.Billdetails.AsNoTracking()
                                join o in _context.Orders.AsNoTracking() on d.Orderid equals o.Orderid
                                where billIds.Contains(d.Billid)
                                orderby d.Billdetailid
                                select new
                                {
                                    d.Billid, d.Orderid, o.Ordernumber, o.Timedate, o.Status, o.Totalprice, o.Tableid,
                                    o.Waiterid, o.Customerid, o.Ordertypeid
                                })
            .ToListAsync();
        var orderIds = billOrders.Select(o => o.Orderid).Distinct().ToList();
        var lines = await _context.Orderdetails.AsNoTracking()
            .Where(od => orderIds.Contains(od.Orderid))
            .OrderBy(od => od.Orderdetailid)
            .Select(od => new { od.Orderdetailid, od.Orderid, od.Itemid, od.Qty, od.Price, od.Sumofprice })
            .ToListAsync();

        var itemIdsUsed = lines.Select(l => l.Itemid).Distinct().ToList();
        var itemNamesById = await _context.Items.AsNoTracking().Where(i => itemIdsUsed.Contains(i.Itemid))
            .ToDictionaryAsync(i => i.Itemid, i => i.Itemname);
        var typeNames = await _context.Ordertypes.AsNoTracking().ToDictionaryAsync(o => o.Ordertypeid, o => o.Ordertypename);
        var branchIdsUsed = bills.Select(b => b.Branchid).Distinct().ToList();
        var branchNames = await _context.Branches.AsNoTracking().Where(br => branchIdsUsed.Contains((int?)br.Branchid))
            .ToDictionaryAsync(br => br.Branchid, br => br.Branchname);
        var userIdsUsed = bills.Select(b => b.CreatedBy).Concat(bills.Select(b => b.Cancelledby)).Concat(bills.Select(b => b.Reopenedby)).Distinct().ToList();
        var changeRules = await BillChangeRulesAsync(bills.Select(b => b.Branchid));
        bool canCancelRole = tenant.Role == AppRoles.Admin || tenant.Role == AppRoles.SuperAdmin;
        bool CanChange(int? branch, DateTime? businessDate, string? lifecycle, bool edit)
        {
            if (!changeRules.TryGetValue(branch.GetValueOrDefault(), out var rule) || rule.OpenDate == null
                || businessDate?.Date != rule.OpenDate.Value.ToDateTime(TimeOnly.MinValue))
                return false;
            return edit
                ? rule.Edit && branch == tenant.BranchId && BillLifecycle.IsSettled(lifecycle)
                : rule.Cancel && canCancelRole && (BillLifecycle.IsSettled(lifecycle) || lifecycle == BillLifecycle.Reopened);
        }
        var userNames = await _context.Users.AsNoTracking().Where(u => userIdsUsed.Contains((int?)u.Userid))
            .ToDictionaryAsync(u => u.Userid, u => u.Username);
        var linesByOrder = lines.ToLookup(l => l.Orderid);
        var ordersByBill = billOrders.ToLookup(o => o.Billid);

        var list = bills.Select(b => new
        {
            b.Billid,
            b.Billnumber,
            b.Billname,
            b.Gstin,
            b.Address,
            b.Customerid,
            b.Notes,
            b.Datetime,
            b.Phone,
            b.Totalamount,
            b.Subtotal,
            b.Extraamount,
            b.Tax,
            b.Discount,
            b.Discountid,
            b.Taxid,
            b.Paidamount,
            b.Paymentmode,
            b.Firstpart,
            b.Status,
            b.Complementaryreason,
            b.Iscomplementary,
            b.Businessdate,
            b.Lifecyclestatus,
            // Settled bills: payment mode can be changed (any number of times, logged each time).
            canchangemode = BillLifecycle.IsSettled(b.Lifecyclestatus),
            branch = b.Branchid is int bid ? branchNames.GetValueOrDefault(bid) : null,
            createdby = b.CreatedBy is int uid ? userNames.GetValueOrDefault(uid) : null,
            cancelreason = b.Cancelreason,
            cancelledat = b.Cancelledat,
            cancelledby = b.Cancelledby is int cid ? userNames.GetValueOrDefault(cid) : null,
            reopenreason = b.Reopenreason,
            reopenedat = b.Reopenedat,
            reopenedby = b.Reopenedby is int rid ? userNames.GetValueOrDefault(rid) : null,
            canedit = CanChange(b.Branchid, b.Businessdate, b.Lifecyclestatus, edit: true),
            cancancel = CanChange(b.Branchid, b.Businessdate, b.Lifecyclestatus, edit: false),
            Orders = ordersByBill[b.Billid].Select(d => new
            {
                d.Orderid,
                d.Ordernumber,
                d.Timedate,
                Status = d.Status,
                d.Totalprice,
                d.Tableid,
                d.Waiterid,
                Customerid = d.Customerid,
                d.Ordertypeid,
                OrderType = d.Ordertypeid is int tid ? typeNames.GetValueOrDefault(tid) : null,
                OrderDetails = linesByOrder[d.Orderid].Select(od => new
                {
                    od.Orderdetailid,
                    od.Itemid,
                    Name = itemNamesById.GetValueOrDefault(od.Itemid),
                    od.Qty,
                    od.Price,
                    od.Sumofprice
                }).ToList()
            }).ToList()
        }).ToList();

        if (!list.Any())
        {
            return Ok(new { status = "Success", message = "No bills found", data = (object)null });
        }

        // Cancelled bills are listed, but not counted.
        var counted = list.Where(b => b.Lifecyclestatus != BillLifecycle.Cancelled).ToList();
        decimal totalAmount = counted.Sum(b => b.Totalamount.GetValueOrDefault());
        decimal subtotal = counted.Sum(b => b.Subtotal.GetValueOrDefault());

        var orderTypeWiseTotals = counted
            .SelectMany(b => b.Orders.Select(o => new
            {
                o.Ordertypeid,
                o.OrderType,
                OrderAmount = o.Totalprice.GetValueOrDefault(),
                BillSubtotal = b.Subtotal.GetValueOrDefault(),
                BillTax = b.Tax.GetValueOrDefault(),
                BillDiscount = b.Discount.GetValueOrDefault(),
                BillExtra = b.Extraamount.GetValueOrDefault(),
                // The settled total: subtotal + tax - discount + extra charges, rounded (BillCalculator).
                BillTotal = b.Totalamount.GetValueOrDefault(),
                b.Billid,
                b.Status,
                b.Iscomplementary
            }))
            .GroupBy(x => new { x.Ordertypeid, x.OrderType })
            .Select(g => new
            {
                OrderTypeId = g.Key.Ordertypeid,
                Ordertype = g.Key.OrderType,
                OrderCount = g.Count(),
                SubTotalAmount = g.Select(x => x.Billid).Distinct().Sum(id => g.First(x => x.Billid == id).BillSubtotal),
                TotalTax = g.Select(x => x.Billid).Distinct().Sum(id => g.First(x => x.Billid == id).BillTax),
                TotalDiscount = g.Select(x => x.Billid).Distinct().Sum(id => g.First(x => x.Billid == id).BillDiscount),
                TotalExtraCharges = g.Select(x => x.Billid).Distinct().Sum(id => g.First(x => x.Billid == id).BillExtra),
                TotalWithTax = g.Select(x => x.Billid).Distinct().Sum(id => g.First(x => x.Billid == id).BillTotal),
                PaidAmount = g.Where(x => x.Status == "paid" && !x.Iscomplementary.GetValueOrDefault())
                    .Select(x => x.Billid).Distinct()
                    .Sum(id => g.First(x => x.Billid == id).BillTotal),
                UnpaidAmount = g.Where(x => x.Status == "unpaid" && !x.Iscomplementary.GetValueOrDefault())
                    .Select(x => x.Billid).Distinct()
                    .Sum(id => g.First(x => x.Billid == id).BillTotal),
                ComplementaryAmount = g.Where(x => x.Iscomplementary.GetValueOrDefault())
                    .Select(x => x.Billid).Distinct()
                    .Sum(id => g.First(x => x.Billid == id).BillTotal)
            })
            .ToList();

        var itemWiseOrders = counted
            .SelectMany(b => b.Orders)
            .SelectMany(o => o.OrderDetails)
            .Where(x => x.Qty > 0)
            .GroupBy(x => new { x.Itemid, x.Name })
            .Select(g => new
            {
                g.Key.Itemid,
                ItemName = g.Key.Name,
                Qty = g.Sum(x => x.Qty),
                Amount = g.Sum(x => x.Sumofprice.GetValueOrDefault())
            })
            .Where(x => x.Qty > 0)
            .OrderByDescending(x => x.Qty)
            .ToList();

        return Ok(new
        {
            status = "Success",
            message = "Bill order report retrieved successfully",
            totalAmount,
            subtotal,
            orderTypeWiseTotals,
            data = list,
            itemWiseOrders
        });
    }

    [HttpGet("GetDashbordReport")]
    public async Task<IActionResult> GetDashbordReport(DateTime? fromDate, DateTime? toDate, int? branchId = null)
    {
        var tenant = await _tenant.GetAsync();
        var query = _context.Billheaders.NotCancelled().ForBranch(tenant, branchId)
            .Include(b => b.Billdetails)
                .ThenInclude(d => d.Order)
            .AsQueryable();

        if (fromDate.HasValue)
        {
            query = query.Where(b => b.Businessdate.HasValue && b.Businessdate.Value.Date >= fromDate.Value.Date);
        }
        if (toDate.HasValue)
        {
            query = query.Where(b => b.Businessdate.HasValue && b.Businessdate.Value.Date <= toDate.Value.Date);
        }

        // Flat rows (bill x order), in the same order as before (bill id, then bill detail id).
        var rows = await (from b in query.AsNoTracking()
                          join d in _context.Billdetails.AsNoTracking() on b.Billid equals d.Billid
                          join o in _context.Orders.AsNoTracking() on d.Orderid equals o.Orderid
                          orderby b.Billid, d.Billdetailid
                          select new
                          {
                              o.Totalprice, o.Ordertypeid, o.Status, o.ComplimentaryF,
                              BillAmount = b.Subtotal ?? 0m,
                              Tax = b.Tax ?? 0m
                          })
            .ToListAsync();

        if (!rows.Any() && !await query.AnyAsync())
        {
            return Ok(new { status = "Success", message = "No bills found", data = (object)null });
        }

        var typeNames = await _context.Ordertypes.AsNoTracking().ToDictionaryAsync(o => o.Ordertypeid, o => o.Ordertypename);
        var allOrders = rows.Select(r => new
        {
            r.Totalprice, r.Ordertypeid, r.Status, r.ComplimentaryF,
            OrderTypeName = r.Ordertypeid is int tid ? typeNames.GetValueOrDefault(tid) : null,
            r.BillAmount, r.Tax
        }).ToList();

        var orderTypeWiseTotals = allOrders
            .Where(o => o.Status == "approved")
            .GroupBy(o => new { o.Ordertypeid, o.OrderTypeName })
            .Select(g => new
            {
                OrderTypeId = g.Key.Ordertypeid,
                g.Key.OrderTypeName,
                TotalOrderAmount = g.Sum(x => x.Totalprice.GetValueOrDefault()),
                SubTotalAmount = g.Sum(x => x.BillAmount),
                TotalTax = g.Sum(x => x.Tax),
                OrderCount = g.Count()
            })
            .ToList();

        decimal canceledOrdersTotalAmount = allOrders
            .Where(o => o.Status == "cancelled")
            .Sum(o => o.Totalprice.GetValueOrDefault());

        decimal complimentaryTotalAmount = allOrders
            .Where(o => o.Status == "complementary" && o.ComplimentaryF.GetValueOrDefault())
            .Sum(o => o.Totalprice.GetValueOrDefault());

        return Ok(new
        {
            status = "Success",
            message = "Order type-wise totals retrieved successfully",
            orderTypeWiseTotals,
            canceledOrdersTotalAmount,
            complimentaryTotalAmount
        });
    }

    [Authorize(Roles = "Admin,SuperAdmin")]
    [HttpGet("GetTableWiseBillSummary")]
    public async Task<IActionResult> GetTableWiseBillSummary(DateTime? fromDate, DateTime? toDate, int? branchId = null)
    {
        var tenant = await _tenant.GetAsync();
        var query = _context.Billheaders.NotCancelled().ForBranch(tenant, branchId)
            .Include(b => b.Billdetails)
                .ThenInclude(d => d.Order)
            .AsQueryable();

        if (fromDate.HasValue)
        {
            query = query.Where(b => (b.Businessdate ?? DateTime.MinValue).Date >= fromDate.Value.Date);
        }
        if (toDate.HasValue)
        {
            query = query.Where(b => (b.Businessdate ?? DateTime.MinValue).Date <= toDate.Value.Date);
        }

        var list = await query
            .SelectMany(b => b.Billdetails
                .Where(d => d.Order != null && d.Order.Ordertypeid == 1)
                .Select(d => new
                {
                    TableId = d.Order.Tableid,
                    OrderDate = d.Order.Timedate,
                    Amount = d.Order.Totalprice
                }))
            .GroupBy(x => x.TableId)
            .Select(g => new
            {
                TableId = g.Key,
                TotalAmount = g.Sum(x => x.Amount),
                Count = g.Count()
            })
            .ToListAsync();

        if (!list.Any())
        {
            return Ok(new { status = "Success", message = "No records found for selected date range", data = (object)null });
        }

        return Ok(new { status = "Success", message = "Table-wise bill summary retrieved successfully", data = list });
    }

    [Authorize(Roles = "Admin,SuperAdmin")]
    [HttpGet("GetItemWiseSalesReport")]
    public async Task<IActionResult> GetItemWiseSalesReport(DateTime? fromDate, DateTime? toDate, int? itemid = 0, int? branchId = null)
    {
        var tenant = await _tenant.GetAsync();
        var branchIds = tenant.BranchesFor(branchId);
        var query = _context.Orderdetails
            .Where(od => od.Order.Status == "approved" && od.Order.Branchid != null && branchIds.Contains(od.Order.Branchid.Value));

        if (fromDate.HasValue && toDate.HasValue)
        {
            query = query.Where(od => od.Order.Businessdate >= fromDate && od.Order.Businessdate <= toDate && ((int?)od.Itemid == itemid || itemid == 0));
        }

        var data = await query
            .GroupBy(od => new { od.Itemid })
            .Select(g => new
            {
                ItemId = g.Key.Itemid,
                ItemName = _context.Items
                    .Where(i => i.Itemid == g.Key.Itemid)
                    .Select(i => i.Itemname)
                    .FirstOrDefault(),
                TotalQuantity = g.Sum(od => od.Qty),
                ItemWiseTotalPrice = g.Sum(od => od.Sumofprice),
                OrderLevelTotalPrice = g.Sum(od => od.Order.Totalprice)
            })
            .OrderByDescending(r => r.ItemWiseTotalPrice)
            .ToListAsync();

        return Ok(new { status = "Success", message = "Item-wise sales report generated successfully", data });
    }

    [HttpGet("GetBillOrderIdsReport")]
    public async Task<IActionResult> GetBillOrderIdsReport(DateTime? fromDate, DateTime? toDate, string? status, string? orderType, int? branchId = null, int? orderTypeId = null)
    {
        var tenant = await _tenant.GetAsync();

        var query = _context.Billheaders.NotCancelled();

        query = query.ForBranch(tenant, branchId);
        if (fromDate.HasValue)
        {
            query = query.Where(b => b.Businessdate.Value.Date >= fromDate.Value.Date);
        }
        if (toDate.HasValue)
        {
            query = query.Where(b => b.Businessdate.Value.Date <= toDate.Value.Date);
        }
        if (!string.IsNullOrWhiteSpace(status) && !status.Equals("all", StringComparison.OrdinalIgnoreCase))
        {
            query = query.Where(b => b.Status.ToLower() == status.ToLower());
        }
        if (orderTypeId.HasValue && orderTypeId.Value > 0)
        {
            // Each order screen (Take away / Express Stall / Home Delivery) lists only its own bills.
            query = query.Where(b => b.Billdetails.Any(d => d.Order.Ordertypeid == orderTypeId.Value));
        }
        else if (!string.IsNullOrWhiteSpace(orderType) && !orderType.Equals("all", StringComparison.OrdinalIgnoreCase))
        {
            query = query.Where(b => b.Billdetails.Any(d =>
                _context.Ordertypes
                    .Where(o => (int?)o.Ordertypeid == d.Order.Ordertypeid)
                    .Select(o => o.Ordertypename.ToLower())
                    .FirstOrDefault() == orderType.ToLower()));
        }

        var data = await query
            .Select(b => new
            {
                BillId = b.Billid,
                TotalAmount = b.Totalamount,
                Orders = b.Billdetails.Select(d => d.Orderid).Distinct().ToList()
            })
            .OrderByDescending(x => x.BillId)
            .ToListAsync();

        return Ok(new { status = "Success", message = "Data retrieved successfully", data });
    }

    [Authorize(Roles = "Admin,SuperAdmin,Captain")]
    [HttpGet("GetComplementaryReport")]
    public async Task<IActionResult> GetComplementaryReport(DateTime? fromDate, DateTime? toDate, int? branchId = null)
    {
        var tenant = await _tenant.GetAsync();

        var query = _context.Billheaders.NotCancelled().Where(x => x.Iscomplementary == true);

        query = query.ForBranch(tenant, branchId);
        if (fromDate.HasValue)
        {
            query = query.Where(x => x.Businessdate >= fromDate.Value.Date);
        }
        if (toDate.HasValue)
        {
            query = query.Where(x => x.Businessdate <= toDate.Value.Date);
        }

        var list = await query
            .Select(x => new
            {
                x.Billid,
                x.Billnumber,
                x.Businessdate,
                x.Billname,
                x.Phone,
                x.Subtotal,
                x.Tax,
                x.Totalamount,
                x.Complementaryreason,
                CreatedBy = _context.Users
                    .Where(u => (int?)u.Userid == x.CreatedBy)
                    .Select(u => u.Username)
                    .FirstOrDefault()
            })
            .OrderByDescending(x => x.Billid)
            .ToListAsync();

        return Ok(new
        {
            status = "Success",
            count = list.Count,
            totalAmount = list.Sum(x => x.Totalamount.GetValueOrDefault()),
            data = list
        });
    }

    [Authorize(Roles = "Admin,SuperAdmin,Captain")]
    [HttpGet("GetPaymentWiseReport")]
    public async Task<IActionResult> GetPaymentWiseReport(DateTime? fromDate, DateTime? toDate, int? branchId = null, bool detail = false)
    {
        var tenant = await _tenant.GetAsync();

        var query = _context.Billheaders.NotCancelled();

        query = query.ForBranch(tenant, branchId);
        if (fromDate.HasValue)
        {
            query = query.Where(x => x.Businessdate >= fromDate.Value.Date);
        }
        if (toDate.HasValue)
        {
            query = query.Where(x => x.Businessdate <= toDate.Value.Date);
        }

        var bills = await query.AsNoTracking()
            .Select(x => new { x.Billid, Date = x.Businessdate!.Value.Date, x.Paymentmode, x.Firstpart, x.Totalamount, x.Paidamount })
            .ToListAsync();

        // A two-mode bill (Cash + UPI, Cash + Card, UPI + Card) counts each part under its own mode
        // (so it is in both modes' bill counts); billCount / dayBillCount count each bill once.
        var parts = bills.SelectMany(b =>
            PaymentSplit.Parts(b.Paymentmode, b.Firstpart, b.Totalamount ?? 0m)
                .Zip(PaymentSplit.Parts(b.Paymentmode, b.Firstpart, b.Paidamount ?? 0m),
                     (t, p) => new { b.Billid, b.Date, t.Mode, Total = t.Amount, Paid = p.Amount }))
            .ToList();

        // detail = true ("In detail" on the report page): one row per business date and payment mode, latest date first.
        if (detail)
        {
            var daily = parts
                .GroupBy(x => new { x.Date, x.Mode })
                .Select(g => new
                {
                    BusinessDate = (DateTime?)g.Key.Date,
                    PaymentMode = g.Key.Mode,
                    BillCount = g.Select(x => x.Billid).Distinct().Count(),
                    TotalAmount = g.Sum(x => x.Total),
                    PaidAmount = g.Sum(x => x.Paid)
                })
                .OrderByDescending(x => x.BusinessDate).ThenByDescending(x => x.TotalAmount)
                .ToList();
            var dayBillCount = bills.GroupBy(b => b.Date).ToDictionary(g => g.Key.ToString("yyyy-MM-dd"), g => g.Count());
            return Ok(new { status = "Success", data = daily, billCount = bills.Count, dayBillCount });
        }

        var data = parts
            .GroupBy(x => x.Mode)
            .Select(g => new
            {
                PaymentMode = g.Key,
                BillCount = g.Select(x => x.Billid).Distinct().Count(),
                TotalAmount = g.Sum(x => x.Total),
                PaidAmount = g.Sum(x => x.Paid)
            })
            .OrderByDescending(x => x.TotalAmount)
            .ToList();

        return Ok(new { status = "Success", data, billCount = bills.Count });
    }

    // Tax collected by rate. Bills keep only their total tax, so the split is worked out from each bill's
    // items the way BillCalculator does (item tax %, inclusive / exclusive; Express Stall untaxed when set).
    // Rates use the items' current tax %: if an item's rate changed later, the difference shows as "Other".
    [Authorize(Roles = "Admin,SuperAdmin")]
    [HttpGet("GetTaxWiseReport")]
    public async Task<IActionResult> GetTaxWiseReport(DateTime? fromDate, DateTime? toDate, int? branchId = null)
    {
        var tenant = await _tenant.GetAsync();
        var query = _context.Billheaders.NotCancelled().ForBranch(tenant, branchId);
        if (fromDate.HasValue) query = query.Where(x => x.Businessdate >= fromDate.Value.Date);
        if (toDate.HasValue) query = query.Where(x => x.Businessdate <= toDate.Value.Date);

        var bills = await query.AsNoTracking().Select(b => new { b.Billid, b.Tax, b.Subtotal }).ToListAsync();
        var billIds = bills.Select(b => b.Billid).ToList();

        var lines = await (from bd in _context.Billdetails
                           join o in _context.Orders on bd.Orderid equals o.Orderid
                           join d in _context.Orderdetails on o.Orderid equals d.Orderid
                           where billIds.Contains(bd.Billid) && o.Status != "cancelled"
                           select new
                           {
                               bd.Billid,
                               d.Orderdetailid,
                               Amount = d.Sumofprice ?? d.Qty * d.Price,
                               OrderType = _context.Ordertypes.Where(t => t.Ordertypeid == o.Ordertypeid).Select(t => t.Ordertypename).FirstOrDefault(),
                               Rate = _context.Items.Where(i => i.Itemid == d.Itemid).Select(i => i.Taxpercent).FirstOrDefault(),
                               Inclusive = _context.Items.Where(i => i.Itemid == d.Itemid).Select(i => (bool?)i.Taxinclusive).FirstOrDefault()
                           }).Distinct().ToListAsync();

        bool expressNoTax = _calc.Settings.ExpressStallNoTax;
        var byRate = new SortedDictionary<decimal, (decimal Taxable, decimal Tax, HashSet<int> Bills)>();
        foreach (var l in lines)
        {
            decimal rate = expressNoTax && ExpressStall.IsOrderType(l.OrderType) ? 0m : (l.Rate ?? 0m);
            decimal amount = l.Amount;
            decimal tax = 0m, taxable = amount;
            if (rate > 0 && amount != 0)
            {
                bool inclusive = l.Inclusive ?? true;
                tax = inclusive ? amount - amount / (1 + rate / 100) : amount * rate / 100;
                taxable = inclusive ? amount - tax : amount;
            }
            (decimal Taxable, decimal Tax, HashSet<int> Bills) cur = byRate.TryGetValue(rate, out var v) ? v : (0m, 0m, new HashSet<int>());
            cur.Bills.Add(l.Billid);
            byRate[rate] = (cur.Taxable + taxable, cur.Tax + tax, cur.Bills);
        }

        var data = byRate.Select(r => new
        {
            TaxRate = r.Key,
            BillCount = r.Value.Bills.Count,
            TaxableAmount = Math.Round(r.Value.Taxable, 2),
            TaxAmount = Math.Round(r.Value.Tax, 2),
            Cgst = Math.Round(r.Value.Tax / 2, 2),
            Sgst = Math.Round(r.Value.Tax / 2, 2)
        }).ToList();

        decimal billTax = bills.Sum(b => b.Tax ?? 0m);
        decimal other = Math.Round(billTax - data.Sum(d => d.TaxAmount), 2);
        return Ok(new
        {
            status = "Success",
            data,
            billCount = bills.Count,
            totalTax = Math.Round(billTax, 2),
            totalTaxable = Math.Round(bills.Sum(b => b.Subtotal ?? 0m), 2),
            otherTax = Math.Abs(other) >= 0.05m ? other : 0m
        });
    }

    [Authorize(Roles = "Admin,SuperAdmin,Captain")]
    [HttpGet("GetCaptainWiseSalesReport")]
    public async Task<IActionResult> GetCaptainWiseSalesReport(DateTime? fromDate, DateTime? toDate, int? branchId = null)
    {
        var tenant = await _tenant.GetAsync();

        var query = _context.Billheaders.NotCancelled()
            .Include(b => b.Billdetails)
                .ThenInclude(d => d.Order)
            .AsQueryable();

        query = query.ForBranch(tenant, branchId);
        if (fromDate.HasValue)
        {
            query = query.Where(b => b.Businessdate >= fromDate.Value.Date);
        }
        if (toDate.HasValue)
        {
            query = query.Where(b => b.Businessdate <= toDate.Value.Date);
        }

        // A party's orders belong to the captain who created the party (even when another captain
        // took a round); other orders to their captain as before. Cancelled lines are already out of totalprice.
        var rows = await query
            .SelectMany(b => b.Billdetails)
            .Where(d => d.Order != null)
            .Select(d => new
            {
                d.Orderid,
                CaptainId = d.Order.Partyid != null
                    ? _context.Parties.Where(p => p.Partyid == d.Order.Partyid).Select(p => p.Captainid).FirstOrDefault() ?? d.Order.Waiterid
                    : d.Order.Waiterid,
                Amount = d.Order.Totalprice ?? 0m
            })
            .ToListAsync();
        var captainIds = rows.Select(r => r.CaptainId).Distinct().ToList();
        var names = await _context.Users.AsNoTracking().Where(u => captainIds.Contains(u.Userid)).ToDictionaryAsync(u => u.Userid, u => u.Username);
        var data = rows
            .GroupBy(r => r.CaptainId)
            .Select(g =>
            {
                var orders = g.GroupBy(r => r.Orderid).Select(o => o.First()).ToList();
                return new
                {
                    CaptainId = g.Key,
                    CaptainName = names.GetValueOrDefault(g.Key),
                    OrderCount = orders.Count,
                    SalesAmount = orders.Sum(o => o.Amount)
                };
            })
            .OrderByDescending(x => x.SalesAmount)
            .ToList();

        return Ok(new { status = "Success", data });
    }

    [Authorize(Roles = "Admin,SuperAdmin,Captain")]
    [HttpGet("GetCustomerWiseReport")]
    public async Task<IActionResult> GetCustomerWiseReport(DateTime? fromDate, DateTime? toDate, int? branchId = null)
    {
        var tenant = await _tenant.GetAsync();

        var query = _context.Billheaders.NotCancelled();

        query = query.ForBranch(tenant, branchId);
        if (fromDate.HasValue)
        {
            query = query.Where(x => x.Businessdate >= fromDate.Value.Date);
        }
        if (toDate.HasValue)
        {
            query = query.Where(x => x.Businessdate <= toDate.Value.Date);
        }

        var bills = await query
            .Select(x => new { x.Customerid, x.Billname, x.Phone, x.Totalamount, x.Paidamount, x.Status, x.Iscomplementary, x.Complementaryreason, x.Businessdate, x.Datetime })
            .ToListAsync();

        // One row per customer (bills without a customer together, Customerid null/0), latest bill first.
        // UnpaidReason says where the unpaid amount comes from: complimentary bills, bills not settled yet, short payment.
        var data = bills
            .GroupBy(x => x.Customerid ?? 0)
            .Select(g =>
            {
                var latest = g.OrderByDescending(x => x.Datetime).First();
                decimal compAmount = g.Where(x => x.Iscomplementary == true).Sum(x => (x.Totalamount ?? 0m) - (x.Paidamount ?? 0m));
                var compReasons = g.Where(x => x.Iscomplementary == true && !string.IsNullOrWhiteSpace(x.Complementaryreason))
                    .Select(x => x.Complementaryreason!.Trim()).Distinct().ToList();
                var notSettled = g.Where(x => x.Iscomplementary != true && x.Status != "paid").ToList();
                decimal notSettledAmount = notSettled.Sum(x => (x.Totalamount ?? 0m) - (x.Paidamount ?? 0m));
                decimal shortPaid = g.Where(x => x.Iscomplementary != true && x.Status == "paid").Sum(x => (x.Totalamount ?? 0m) - (x.Paidamount ?? 0m));

                var reasons = new List<string>();
                if (compAmount > 0) reasons.Add($"Complimentary {compAmount:0.00}" + (compReasons.Count > 0 ? $" ({string.Join(", ", compReasons)})" : ""));
                if (notSettledAmount > 0) reasons.Add($"Not settled {notSettledAmount:0.00} ({notSettled.Count} bill{(notSettled.Count == 1 ? "" : "s")})");
                if (shortPaid > 0) reasons.Add($"Short paid {shortPaid:0.00}");

                return new
                {
                    CustomerId = g.Key,
                    CustomerName = g.Key == 0 ? null : latest.Billname,
                    Phone = g.Key == 0 ? null : latest.Phone,
                    BillCount = g.Count(),
                    TotalAmount = g.Sum(x => x.Totalamount ?? 0m),
                    PaidAmount = g.Sum(x => x.Paidamount ?? 0m),
                    UnpaidAmount = g.Sum(x => (x.Totalamount ?? 0m) - (x.Paidamount ?? 0m)),
                    UnpaidReason = string.Join("; ", reasons),
                    LastBillDate = latest.Businessdate ?? latest.Datetime,
                    LastBillAt = latest.Datetime
                };
            })
            .OrderByDescending(x => x.LastBillAt)
            .ToList();

        return Ok(new { status = "Success", data });
    }
}
