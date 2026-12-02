import { Component, OnDestroy, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { Subject, Subscription, debounceTime, merge, switchMap } from 'rxjs';
import { DineinService } from '@appservices/dinein.service';
import { QueryService } from '@appservices/query.service';
import { LiveHubService } from '@appservices/live-hub.service';
import { AlertService } from '@appservices/alert.service';
import { BsModalService } from 'ngx-bootstrap/modal';
import { ApprovalDialogComponent, ApprovalResult } from '../shared/component/approval-dialog.component';
import { ManagerApproval, ManagerPinComponent, complimentaryPinRequired } from '../shared/component/manager-pin.component';

// Club bills (cashier): open parties as cards, tick the ones that are together, see the live people
// count and amount, make ONE quotation (no bill number; print / WhatsApp / change), split it by seat
// or by item, then generate the final bill (bill number, locked) and settle. Amounts come from the API.
@Component({
  selector: 'app-club-bills',
  standalone: true,
  imports: [CommonModule, FormsModule, ApprovalDialogComponent, ManagerPinComponent],
  providers: [BsModalService, AlertService],
  template: `
  <div class="cb-wrap">
    <div class="cb-tabs">
      <button type="button" [class.on]="tab === 'parties'" (click)="tab = 'parties'">Open parties ({{ parties.length }})</button>
      <button type="button" [class.on]="tab === 'quotes'" (click)="tab = 'quotes'">Quotations ({{ quotes.length }})</button>
      <button type="button" [class.on]="tab === 'bills'" (click)="tab = 'bills'; loadBills()">Today's bills</button>
    </div>

    @if (tab === 'parties') {
      <div class="cb-cards">
        @for (p of parties; track p.partyid) {
          <label class="cb-card" [class.on]="ticked.has(p.partyid)" [class.disabled]="p.status === 'billed'" [style.border-left-color]="p.colour">
            <input type="checkbox" [checked]="ticked.has(p.partyid)" [disabled]="p.status === 'billed'" (change)="toggle(p)" />
            <div class="cb-card-body">
              <div class="cb-row"><b class="cb-code">{{ p.partycode }}</b><span>{{ p.amount | number:'1.2-2' }}</span></div>
              <div class="cb-row muted"><span>{{ p.tables || 'No seat' }}</span><span>{{ p.people }} people</span></div>
              <div class="cb-row muted"><span>{{ seatList(p) }}</span><span>{{ p.captainname }}</span></div>
              @if (p.quotationid) { <div class="cb-tag">On quotation Q{{ p.quotationid }}</div> }
              @if (p.status === 'billed') { <div class="cb-tag danger">Bill generated</div> }
            </div>
          </label>
        } @empty { <p class="muted">No open parties.</p> }
      </div>

      @if (ticked.size) {
        <div class="cb-dock">
          <span><b>{{ ticked.size }}</b> parties · <b>{{ preview?.people || 0 }}</b> people</span>
          <span>Total <b>{{ preview?.totals?.total ?? 0 | number:'1.2-2' }}</b>
            @if (preview?.totals?.tax) { <small>(tax {{ preview.totals.tax | number:'1.2-2' }})</small> }</span>
          <select class="form-select form-select-sm" [(ngModel)]="discountId" (ngModelChange)="refreshPreview()">
            <option [ngValue]="null">No discount</option>
            @for (d of discounts; track d.discountid) { <option [ngValue]="d.discountid">{{ d.discountname }}</option> }
          </select>
          @if (isCustomDiscount) {
            <input class="form-control form-control-sm" type="number" min="0" placeholder="Amount" [(ngModel)]="customDiscount" (ngModelChange)="refreshPreview()" />
          }
          @if (ticked.size < 2) {
            <small class="muted">Tick at least two parties to club. A single party is billed on its own order screen.</small>
          }
          @if (editingQuote) {
            <button type="button" class="btn btn-primary btn-sm" [disabled]="busy || ticked.size < 2" (click)="saveQuote()">Update Q{{ editingQuote.quotationid }}</button>
          } @else {
            <button type="button" class="btn btn-primary btn-sm" [disabled]="busy || ticked.size < 2" (click)="saveQuote()">Club into one quotation</button>
          }
          <button type="button" class="btn btn-outline-secondary btn-sm" (click)="clearTicks()">Clear</button>
        </div>
      }
    }

    @if (tab === 'quotes') {
      @for (q of quotes; track q.quotationid) {
        <div class="cb-quote">
          <div class="cb-row">
            <b>Q{{ q.quotationid }} <small class="muted">rev {{ q.revision }}</small></b>
            <span>{{ q.people }} people · <b>{{ q.totalsResponse?.total ?? 0 | number:'1.2-2' }}</b></span>
          </div>
          <div class="cb-parties">
            @for (p of q.parties; track p.partyid) {
              <span class="cb-pchip" [style.border-color]="p.colour">{{ p.partycode }} · {{ p.tables }} · {{ p.people }}</span>
            }
          </div>
          <div class="cb-actions">
            <button type="button" class="btn btn-outline-secondary btn-sm" (click)="openQuote(q)">View / split</button>
            <button type="button" class="btn btn-outline-secondary btn-sm" (click)="printQuote(q)">Print</button>
            <button type="button" class="btn btn-outline-secondary btn-sm" (click)="whatsApp(q)">WhatsApp</button>
            <button type="button" class="btn btn-outline-secondary btn-sm" (click)="editQuote(q)">Change parties</button>
            <button type="button" class="btn btn-outline-danger btn-sm" (click)="voidQuote(q)">Void</button>
            <button type="button" class="btn btn-primary btn-sm" (click)="startFinal(q)">Final bill</button>
          </div>
        </div>
      } @empty { <p class="muted">No open quotations. Tick two or more parties on "Open parties" to club them into one bill.</p> }
    }

    @if (tab === 'bills') {
      <table class="table cb-table">
        <thead><tr><th>Bill</th><th>Parties</th><th>Time</th><th class="r">Amount</th><th>Mode</th><th>State</th><th></th></tr></thead>
        <tbody>
          @for (b of bills; track b.billid) {
            <tr>
              <td>{{ b.billnumber }}</td>
              <td>{{ (b.parties || []).join(', ') }}</td>
              <td>{{ b.datetime | date:'hh:mm a' }}</td>
              <td class="r">{{ b.totalamount | number:'1.2-2' }}</td>
              <td>{{ b.iscomplementary ? 'complementary' : b.paymentmode }}</td>
              <td>{{ b.lifecyclestatus }}</td>
              <td class="r">
                @if (b.lifecyclestatus === 'printed') { <button type="button" class="btn btn-primary btn-sm" (click)="startSettle(b)">Settle</button> }
                @if (b.lifecyclestatus === 'finalized' || b.lifecyclestatus === 'complementary') {
                  <button type="button" class="btn btn-outline-secondary btn-sm" (click)="startModeChange(b)">Change mode</button>
                }
                <button type="button" class="btn btn-link btn-sm" (click)="reprintBill(b)">Reprint</button>
              </td>
            </tr>
          } @empty { <tr><td colspan="7" class="muted">No party bills today.</td></tr> }
        </tbody>
      </table>
    }

    <!-- Quotation detail: lines by party / table / seat, split by seat or by item -->
    @if (detail) {
      <div class="cb-backdrop" (click)="detail = null"></div>
      <div class="cb-sheet" role="dialog" aria-modal="true">
        <div class="cb-row"><h3>Quotation Q{{ detail.quotationid }} <small class="muted">rev {{ detail.revision }} · no bill number</small></h3>
          <button type="button" class="btn btn-link" (click)="detail = null">Close</button></div>
        <div class="cb-split-seats">
          <span class="muted">Split by seat:</span>
          @for (s of detailSeats; track s.seatid) {
            <button type="button" class="cb-chip" [class.on]="splitSeats.has(s.seatid)" (click)="toggleSeat(s.seatid)">{{ s.seatname }}</button>
          }
        </div>
        <table class="table cb-table">
          <thead><tr><th></th><th>Party</th><th>Table</th><th>Seat</th><th>Item</th><th class="r">Qty</th><th class="r">Amount</th></tr></thead>
          <tbody>
            @for (l of detail.lines; track l.orderdetailid) {
              <tr [class.picked]="isPicked(l)">
                <td><input type="checkbox" [checked]="splitLines.has(l.orderdetailid)" (change)="toggleLine(l)" [attr.aria-label]="'Split ' + l.name" /></td>
                <td>{{ l.partycode }}</td><td>{{ l.tablename }}</td><td>{{ l.seatname }}</td>
                <td>{{ l.name }} @if (l.note) { <small class="muted">- {{ l.note }}</small> }</td>
                <td class="r">
                  @if (splitLines.has(l.orderdetailid) && l.qty > 1) {
                    <input class="form-control form-control-sm cb-qty" type="number" min="1" [max]="l.qty" [(ngModel)]="splitQty[l.orderdetailid]" />
                  } @else { {{ l.qty }} }
                </td>
                <td class="r">{{ l.amount | number:'1.2-2' }}</td>
              </tr>
            }
          </tbody>
        </table>
        <div class="cb-row">
          <span>Sub total {{ detail.totalsResponse?.subtotal | number:'1.2-2' }} · Tax {{ detail.totalsResponse?.tax | number:'1.2-2' }}
            @if (detail.totalsResponse?.discount) { · Discount {{ detail.totalsResponse.discount | number:'1.2-2' }} }
            · <b>Total {{ detail.totalsResponse?.total | number:'1.2-2' }}</b></span>
        </div>
        @if (splitLines.size || splitSeats.size) {
          <div class="cb-actions">
            <span>Move the ticked items to</span>
            <select class="form-select form-select-sm cb-target" [(ngModel)]="splitTarget">
              <option [ngValue]="0">A new quotation</option>
              @for (q of quotes; track q.quotationid) { @if (q.quotationid !== detail.quotationid) { <option [ngValue]="q.quotationid">Q{{ q.quotationid }}</option> } }
            </select>
            <button type="button" class="btn btn-primary btn-sm" [disabled]="busy" (click)="doSplit()">Split</button>
          </div>
        }
      </div>
    }

    <!-- Final bill / settle -->
    @if (finalFor || settleFor) {
      <div class="cb-backdrop" (click)="finalFor = null; settleFor = null"></div>
      <div class="cb-sheet small" role="dialog" aria-modal="true">
        <h3>{{ finalFor ? 'Final bill for Q' + finalFor.quotationid : 'Settle ' + settleFor.billnumber }}</h3>
        <p class="muted">Amount {{ (finalFor ? finalFor.totalsResponse?.total : settleFor.totalamount) | number:'1.2-2' }}. The bill is locked once generated.</p>
        <label>Payment mode
          <select class="form-select" [(ngModel)]="payMode">
            @for (m of payModes; track m) { <option [value]="m">{{ m }}</option> }
          </select>
        </label>
        @if (payMode === 'complementary') {
          <label>Complimentary reason <input class="form-control" [(ngModel)]="compReason" maxlength="500" /></label>
          @if (compPin) { <app-manager-pin [value]="compApproval"></app-manager-pin> }
        }
        @if (finalFor) {
          <label>Name (optional) <input class="form-control" [(ngModel)]="billName" maxlength="100" /></label>
          <label>Phone (optional) <input class="form-control" [(ngModel)]="billPhone" maxlength="15" inputmode="tel" /></label>
        }
        <div class="cb-actions">
          @if (finalFor) {
            <button type="button" class="btn btn-outline-primary" [disabled]="busy" (click)="finalize('printed')">Generate bill (pay later)</button>
          }
          <button type="button" class="btn btn-primary" [disabled]="busy || compPinMissing" (click)="finalFor ? finalize('settle') : settle()">Settle now</button>
        </div>
      </div>
    }

    @if (modeFor) {
      <app-approval-dialog
        [title]="'Change payment mode of ' + modeFor.billnumber"
        [subtitle]="'Now: ' + (modeFor.iscomplementary ? 'complementary' : modeFor.paymentmode) + '. New mode: ' + newMode"
        [askReason]="false" [askNote]="true" notePlaceholder="Why the mode changes" [needPin]="true"
        okLabel="Change mode" [error]="modeError" [busy]="busy"
        (confirmed)="changeMode($event)" (closed)="modeFor = null">
      </app-approval-dialog>
      <div class="cb-modepick">
        @for (m of payModes; track m) {
          <button type="button" class="cb-chip" [class.on]="newMode === m" (click)="newMode = m">{{ m }}</button>
        }
      </div>
    }
  </div>
  `,
  styles: `
    .cb-wrap{ padding:12px 16px 90px; color:var(--rp-text); }
    .muted{ color:var(--rp-text-muted); font-size:var(--rp-fs-sm); }
    .cb-tabs{ display:flex; flex-wrap:wrap; gap:6px; margin-bottom:12px; }
    .cb-tabs button{ border:1px solid var(--rp-border); background:var(--rp-surface); color:var(--rp-text); border-radius:var(--rp-radius-pill); padding:6px 14px; font-weight:600; }
    .cb-tabs button.on{ background:var(--rp-primary); color:var(--rp-on-primary); border-color:var(--rp-primary); }
    .cb-cards{ display:grid; grid-template-columns:repeat(auto-fill, minmax(230px, 1fr)); gap:10px; }
    .cb-card{ display:flex; gap:10px; align-items:flex-start; cursor:pointer; background:var(--rp-surface); border:1px solid var(--rp-border);
      border-left:6px solid var(--rp-border-strong); border-radius:var(--rp-radius-lg); padding:10px 12px; box-shadow:var(--rp-shadow-sm); margin:0; }
    .cb-card.on{ outline:2px solid var(--rp-primary); }
    .cb-card.disabled{ opacity:.6; cursor:default; }
    .cb-card input{ margin-top:4px; width:18px; height:18px; }
    .cb-card-body{ flex:1; min-width:0; }
    .cb-row{ display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; }
    .cb-row.muted{ font-size:var(--rp-fs-xs); }
    .cb-code{ font-size:var(--rp-fs-md); }
    .cb-tag{ display:inline-block; margin-top:4px; font-size:var(--rp-fs-xs); color:var(--rp-primary); font-weight:600; }
    .cb-tag.danger{ color:var(--rp-danger); }
    .cb-dock{ position:fixed; left:16px; right:16px; bottom:16px; z-index:1050; display:flex; flex-wrap:wrap; gap:10px; align-items:center;
      background:var(--rp-surface-solid, var(--rp-surface)); border:1px solid var(--rp-border); border-radius:var(--rp-radius-lg); box-shadow:var(--rp-shadow-lg); padding:10px 12px; }
    .cb-dock select, .cb-dock input{ width:auto; min-width:130px; }
    .cb-quote{ background:var(--rp-surface); border:1px solid var(--rp-border); border-radius:var(--rp-radius-lg); padding:12px; margin-bottom:10px; }
    .cb-parties{ display:flex; flex-wrap:wrap; gap:6px; margin:8px 0; }
    .cb-pchip{ border:2px solid var(--rp-border); border-radius:var(--rp-radius-pill); padding:2px 10px; font-size:var(--rp-fs-xs); }
    .cb-actions{ display:flex; flex-wrap:wrap; gap:6px; align-items:center; margin-top:8px; }
    .cb-table{ color:var(--rp-text); font-size:var(--rp-fs-sm); }
    .cb-table .r{ text-align:right; }
    .cb-table tr.picked td{ background:var(--rp-primary-soft); }
    .cb-qty{ width:70px; display:inline-block; }
    .cb-target{ width:auto; }
    .cb-chip{ border:1px solid var(--rp-border); background:var(--rp-surface); color:var(--rp-text); border-radius:var(--rp-radius-pill); padding:3px 10px; font-size:var(--rp-fs-xs); font-weight:600; }
    .cb-chip.on{ background:var(--rp-primary); color:var(--rp-on-primary); border-color:var(--rp-primary); }
    .cb-split-seats{ display:flex; flex-wrap:wrap; gap:6px; align-items:center; margin:6px 0 10px; }
    .cb-backdrop{ position:fixed; inset:0; background:rgba(0,0,0,.45); z-index:1060; }
    .cb-sheet{ position:fixed; z-index:1061; left:50%; top:50%; transform:translate(-50%,-50%); width:min(900px, calc(100vw - 32px));
      max-height:calc(100vh - 32px); overflow:auto; background:var(--rp-surface-solid, var(--rp-surface)); color:var(--rp-text);
      border:1px solid var(--rp-border); border-radius:var(--rp-radius-lg); box-shadow:var(--rp-shadow-lg); padding:16px; }
    .cb-sheet.small{ width:min(420px, calc(100vw - 32px)); }
    .cb-sheet h3{ font-size:var(--rp-fs-md); font-weight:700; margin:0; }
    .cb-sheet label{ display:block; font-size:var(--rp-fs-sm); font-weight:600; margin-top:10px; }
    .cb-modepick{ position:fixed; z-index:1062; left:50%; transform:translateX(-50%); bottom:24px; display:flex; flex-wrap:wrap; gap:6px;
      background:var(--rp-surface-solid, var(--rp-surface)); border:1px solid var(--rp-border); border-radius:var(--rp-radius-pill); padding:8px 12px; box-shadow:var(--rp-shadow-md); }
  `
})
export class ClubBillsComponent implements OnInit, OnDestroy {
  tab: 'parties' | 'quotes' | 'bills' = 'parties';
  parties: any[] = [];
  quotes: any[] = [];
  bills: any[] = [];
  discounts: any[] = [];
  ticked = new Set<number>();
  preview: any = null;
  discountId: number | null = null;
  customDiscount: number | null = null;
  editingQuote: any = null;
  busy = false;

  detail: any = null;
  splitLines = new Set<number>();
  splitQty: Record<number, number> = {};
  splitSeats = new Set<number>();
  splitTarget = 0;

  finalFor: any = null;
  settleFor: any = null;
  payModes = ['cash', 'upi', 'card', 'complementary'];
  payMode = 'cash';
  compReason = '';
  billName = '';
  billPhone = '';

  modeFor: any = null;
  newMode = 'cash';
  modeError = '';

  private previewReq = new Subject<void>();
  private subs = new Subscription();

  constructor(private dinein: DineinService, private query: QueryService, private hub: LiveHubService,
              private alert: AlertService, private route: ActivatedRoute) {}

  ngOnInit(): void {
    const fromParty = Number(this.route.snapshot.queryParamMap.get('party'));
    this.query.getDiscounts().subscribe({ next: (r: any) => this.discounts = r?.data || [] });
    this.load(fromParty || 0);
    this.subs.add(this.previewReq.pipe(debounceTime(250), switchMap(() =>
      this.dinein.preview(Array.from(this.ticked), this.discountId, this.isCustomDiscount ? this.customDiscount : null)))
      .subscribe({ next: (r: any) => this.preview = r?.data }));
    this.subs.add(merge(this.hub.on('SeatingChanged'), this.hub.on('OrderUpdated'), this.hub.on('OrderSettled'), this.hub.resync$)
      .pipe(debounceTime(500)).subscribe(() => this.load(0)));
  }

  ngOnDestroy(): void { this.subs.unsubscribe(); }

  load(tickParty: number): void {
    this.dinein.parties().subscribe({
      next: (r: any) => {
        this.parties = r?.data || [];
        for (const id of Array.from(this.ticked)) if (!this.parties.some(p => p.partyid === id && p.status !== 'billed')) this.ticked.delete(id);
        if (tickParty && this.parties.some(p => p.partyid === tickParty && p.status !== 'billed')) this.ticked.add(tickParty);
        if (this.ticked.size) this.refreshPreview();
      }
    });
    this.dinein.openQuotes().subscribe({ next: (r: any) => this.quotes = r?.data || [] });
    if (this.tab === 'bills') this.loadBills();
  }

  loadBills(): void { this.dinein.partyBills().subscribe({ next: (r: any) => this.bills = r?.data || [] }); }

  get isCustomDiscount(): boolean {
    return this.discounts.find(d => d.discountid === this.discountId)?.discountname === 'customize';
  }

  seatList(p: any): string { return (p.seats || []).map((s: any) => s.seatname).join(', '); }

  toggle(p: any): void {
    if (p.status === 'billed') return;
    this.ticked.has(p.partyid) ? this.ticked.delete(p.partyid) : this.ticked.add(p.partyid);
    this.refreshPreview();
  }

  refreshPreview(): void {
    if (!this.ticked.size) { this.preview = null; return; }
    this.previewReq.next();
  }

  clearTicks(): void { this.ticked.clear(); this.preview = null; this.editingQuote = null; }

  saveQuote(): void {
    // Clubbing joins two or more parties into one bill.
    if (this.ticked.size < 2) return;
    this.busy = true;
    const body = { partyIds: Array.from(this.ticked), discountId: this.discountId, customDiscount: this.isCustomDiscount ? this.customDiscount : null };
    const req = this.editingQuote ? this.dinein.updateQuote(this.editingQuote.quotationid, body) : this.dinein.createQuote(body);
    req.subscribe({
      next: () => { this.busy = false; this.clearTicks(); this.tab = 'quotes'; this.load(0); },
      error: (e: any) => { this.busy = false; this.fail(e); }
    });
  }

  editQuote(q: any): void {
    this.editingQuote = q;
    this.ticked = new Set((q.parties || []).map((p: any) => p.partyid));
    this.discountId = q.discountid ?? null;
    this.customDiscount = q.customdiscount ?? null;
    this.tab = 'parties';
    this.refreshPreview();
  }

  voidQuote(q: any): void {
    this.alert.showAlert('Void quotation', `Drop quotation Q${q.quotationid}? Its parties stay open.`, () =>
      this.dinein.voidQuote(q.quotationid).subscribe({ next: () => this.load(0), error: (e: any) => this.fail(e) }));
  }

  openQuote(q: any): void {
    this.splitLines.clear(); this.splitSeats.clear(); this.splitQty = {}; this.splitTarget = 0;
    this.dinein.quote(q.quotationid).subscribe({ next: (r: any) => this.detail = r?.data, error: (e: any) => this.fail(e) });
  }

  get detailSeats(): { seatid: number; seatname: string }[] {
    const seen = new Map<number, string>();
    for (const l of this.detail?.lines || []) if (l.seatid) seen.set(l.seatid, l.seatname);
    return Array.from(seen, ([seatid, seatname]) => ({ seatid, seatname }));
  }

  toggleLine(l: any): void {
    if (this.splitLines.has(l.orderdetailid)) { this.splitLines.delete(l.orderdetailid); delete this.splitQty[l.orderdetailid]; }
    else { this.splitLines.add(l.orderdetailid); this.splitQty[l.orderdetailid] = l.qty; }
  }

  toggleSeat(id: number): void { this.splitSeats.has(id) ? this.splitSeats.delete(id) : this.splitSeats.add(id); }
  isPicked(l: any): boolean { return this.splitLines.has(l.orderdetailid) || (l.seatid && this.splitSeats.has(l.seatid)); }

  doSplit(): void {
    this.busy = true;
    const lines = Array.from(this.splitLines).map(id => ({ orderDetailId: id, qty: Number(this.splitQty[id]) || 0 }));
    this.dinein.split(this.detail.quotationid, { lines, seatIds: Array.from(this.splitSeats), targetQuotationId: this.splitTarget }).subscribe({
      next: () => { this.busy = false; const id = this.detail.quotationid; this.load(0); this.openQuote({ quotationid: id }); },
      error: (e: any) => { this.busy = false; this.fail(e); }
    });
  }

  // Printed from the browser; the text is the API's, so screen, print and WhatsApp match.
  printQuote(q: any): void {
    this.dinein.quoteText(q.quotationid).subscribe({
      next: (r: any) => {
        const w = window.open('', '_blank', 'width=420,height=640');
        if (!w) return;
        const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
        w.document.write(`<html><head><title>Quotation Q${q.quotationid}</title></head><body><pre style="font:13px monospace">${esc(r?.data || '')}</pre></body></html>`);
        w.document.close();
        w.focus();
        w.print();
      },
      error: (e: any) => this.fail(e)
    });
  }

  whatsApp(q: any): void {
    this.dinein.quoteText(q.quotationid).subscribe({
      next: (r: any) => {
        const phone = (q.parties || []).map((p: any) => p.phone).find((x: any) => !!x) || '';
        window.open('https://wa.me/' + String(phone).replace(/\D/g, '') + '?text=' + encodeURIComponent(r?.data || ''), '_blank');
      },
      error: (e: any) => this.fail(e)
    });
  }

  startFinal(q: any): void { this.finalFor = q; this.settleFor = null; this.payMode = 'cash'; this.compReason = ''; this.billName = ''; this.billPhone = ''; this.resetCompPin(); }
  startSettle(b: any): void { this.settleFor = b; this.finalFor = null; this.payMode = 'cash'; this.compReason = ''; this.resetCompPin(); }

  // Settling as complimentary needs a manager's PIN (API SeatOrderingSettings:PinForComplimentary).
  compPin = true;
  compApproval: ManagerApproval = { approverId: null, pin: '' };

  private resetCompPin(): void {
    this.compApproval = { approverId: null, pin: '' };
    complimentaryPinRequired(this.dinein).subscribe({ next: v => this.compPin = v });
  }

  get compPinMissing(): boolean {
    return this.payMode === 'complementary' && this.compPin && !(this.compApproval.approverId && this.compApproval.pin);
  }

  private compApprovalBody(comp: boolean): { approverId: number | null; approverPin: string | null } {
    return comp ? { approverId: this.compApproval.approverId, approverPin: this.compApproval.pin } : { approverId: null, approverPin: null };
  }

  finalize(kind: 'printed' | 'settle'): void {
    const comp = this.payMode === 'complementary';
    if (kind === 'settle' && comp && !this.compReason.trim()) { this.alert.showAlert('Final bill', 'Enter the complimentary reason'); return; }
    this.busy = true;
    const amount = this.finalFor?.totalsResponse?.total;
    this.dinein.finalize(this.finalFor.quotationid, {
      lifecyclestatus: kind === 'printed' ? 'printed' : comp ? 'complementary' : 'finalized',
      paymentmode: kind === 'printed' ? null : this.payMode,
      paidamount: kind === 'printed' || comp ? null : amount,
      status: kind === 'printed' ? 'unpaid' : 'paid',
      billName: this.billName || null,
      phone: this.billPhone || null,
      iscomplementary: kind === 'settle' && comp,
      complementaryreason: comp ? this.compReason : null,
      ...this.compApprovalBody(kind === 'settle' && comp)
    }).subscribe({
      next: (r: any) => { this.busy = false; this.finalFor = null; this.alert.showAlert('Final bill', r?.message || 'Bill generated'); this.load(0); },
      error: (e: any) => { this.busy = false; this.fail(e); }
    });
  }

  // A generated (printed) party bill is settled with the same call the order screen uses.
  settle(): void {
    const comp = this.payMode === 'complementary';
    if (comp && !this.compReason.trim()) { this.alert.showAlert('Settle', 'Enter the complimentary reason'); return; }
    this.busy = true;
    this.query.updateBillList({
      billId: this.settleFor.billid,
      lifecycleStatus: comp ? 'complementary' : 'finalized',
      paidamount: comp ? null : this.settleFor.totalamount,
      paymentmode: this.payMode,
      status: 'paid',
      notes: null,
      iscomplementary: comp,
      complementaryreason: comp ? this.compReason : null,
      orderids: [],
      ...this.compApprovalBody(comp)
    }).subscribe({
      next: () => { this.busy = false; this.settleFor = null; this.loadBills(); this.load(0); },
      error: (e: any) => { this.busy = false; this.fail(e); }
    });
  }

  startModeChange(b: any): void { this.modeFor = b; this.modeError = ''; this.newMode = b.iscomplementary ? 'cash' : 'complementary'; }

  changeMode(r: ApprovalResult): void {
    this.busy = true;
    const comp = this.newMode === 'complementary';
    this.dinein.changePaymentMode(this.modeFor.billid, {
      paymentmode: this.newMode, iscomplementary: comp, complementaryreason: comp ? r.note : null,
      reason: r.note, approverId: r.approverId, approverPin: r.approverPin
    }).subscribe({
      next: (res: any) => { this.busy = false; this.modeFor = null; this.alert.showAlert('Payment mode', res?.message || 'Changed'); this.loadBills(); },
      error: (e: any) => { this.busy = false; this.modeError = e?.error?.message || 'Could not change'; }
    });
  }

  reprintBill(b: any): void {
    this.dinein.reprintBill(b.billid).subscribe({ next: (r: any) => this.alert.showAlert('Bill', r?.message || 'Sent to the printer'), error: (e: any) => this.fail(e) });
  }

  private fail(e: any): void { this.alert.showAlert('Club bills', e?.error?.message || 'Something went wrong. Try again.'); }
}
