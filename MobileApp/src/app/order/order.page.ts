import { ChangeDetectionStrategy, ChangeDetectorRef, Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { DecimalPipe, DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  IonButtons, IonContent, IonFooter, IonHeader, IonIcon, IonModal, IonSpinner, IonTitle, IonToolbar, NavController,
} from '@ionic/angular/standalone';
import { addIcons } from 'ionicons';
import {
  add, addOutline, arrowBack, cardOutline, cashOutline, checkmarkCircle, chevronForward, closeCircle, closeOutline,
  giftOutline, personOutline, phonePortraitOutline, printOutline, pricetagOutline, receiptOutline, removeOutline, searchOutline,
  sendOutline, trashOutline, chatbubbleOutline, restaurantOutline, refreshOutline,
} from 'ionicons/icons';
import { Subject, catchError, debounceTime, filter, firstValueFrom, forkJoin, merge, of, switchMap } from 'rxjs';
import { QueryService } from '../core/services/query.service';
import { AuthService } from '../core/services/auth.service';
import { UiService } from '../core/services/ui.service';
import { LiveHubService } from '../core/services/live-hub.service';
import { apiError } from '../core/guards/auth-interceptor.service';
import { BillLine, Totals, discountLabel, previewTotals, samePhone } from './bill-math';

// seatid / seatname / note: dine-in seat flow (seat the item is served to, null = All; note for the kitchen).
interface DraftLine { itemid: number; name: string; code?: string; price: number; qty: number; seatid?: number | null; seatname?: string; note?: string; }
type PayMode = 'cash' | 'card' | 'upi' | 'cash_upi' | 'cash_card' | 'upi_card';

/** Two-mode payments: the modes as shown, and the mode saved on the bill (as on the web). */
const SPLIT_MODES: Record<string, { first: string; second: string; saved: string }> = {
  cash_upi: { first: 'Cash', second: 'UPI', saved: 'cash+upi' },
  cash_card: { first: 'Cash', second: 'Card', saved: 'cash+card' },
  upi_card: { first: 'UPI', second: 'Card', saved: 'upi+card' },
};

// Dine-in order screen (web: /order/:tableId/:floorId/1/:tableName).
// New items stay on the phone (kept per table if the screen is left) until "Send KOT".
// Sent orders and their amounts come from the API; billing goes through Bill/CreateBill / UpdateBill.
@Component({
  selector: 'app-order',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    FormsModule, DecimalPipe, DatePipe, IonHeader, IonToolbar, IonTitle, IonButtons, IonContent, IonFooter,
    IonIcon, IonModal, IonSpinner,
  ],
  templateUrl: './order.page.html',
  styleUrls: ['./order.page.scss'],
})
export class OrderPage implements OnInit {
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private nav = inject(NavController);
  private query = inject(QueryService);
  private auth = inject(AuthService);
  private ui = inject(UiService);
  private hub = inject(LiveHubService);
  private destroyRef = inject(DestroyRef);
  private cdr = inject(ChangeDetectorRef);

  readonly discountLabel = discountLabel;

  tableId = 0;
  floorId = 0;
  typeId = 1;
  readonly tableName = signal('');

  // ---- dine-in seat flow: this screen orders and bills a PARTY (route party/:partyId) instead of a table.
  // Ordering, totals, discount, print bill and settle are the same as for a table.
  partyId = 0;
  readonly party = signal<any>(null);
  /** Seat the next items are served to; null = All. */
  readonly partySeatId = signal<number | null>(null);
  /** Same colour as the party's seats on the seat board: its stage, red once it is being billed. */
  readonly partyColour = computed(() => {
    const p = this.party();
    if (p?.status !== 'open') return 'var(--ion-color-danger)';
    return `var(--seat-${['ordered', 'ready', 'served'].includes(p.stage) ? p.stage : 'seated'})`;
  });
  readonly quickNotes = signal<string[]>([]);
  private pinAfterKot = true;
  /** New item whose note chips are open (one at a time). */
  readonly noteLine = signal<DraftLine | null>(null);
  // cancel an item that was sent
  readonly cancelLineItem = signal<any>(null);
  readonly cancelReasons = signal<any[]>([]);
  readonly approverList = signal<any[]>([]);
  cancelReasonId: number | null = null;
  cancelNote = '';
  cancelQty = 1;
  approverId: number | null = null;
  approverPin = '';
  readonly cancelBusy = signal(false);
  readonly cancelError = signal('');

  // menu
  readonly categories = signal<any[]>([]);
  readonly activeCat = signal<number | null>(null);
  readonly search = signal('');
  readonly menuLoading = signal(true);

  // masters
  private taxes: any[] = [];
  private extras: any[] = [];
  readonly discounts = signal<any[]>([]);

  // orders
  readonly sent = signal<any[]>([]);
  readonly savedTotals = signal<any>(null);
  readonly draft = signal<DraftLine[]>([]);
  comment = '';
  readonly ordersLoading = signal(true);
  updateBillId = -1;
  readonly isPrinted = signal(false);

  // discount
  readonly discountIndex = signal(-1);
  readonly customDiscount = signal(0);
  readonly calcTotals = signal<Totals | null>(null);
  private calc$ = new Subject<void>();

  // customer
  customerId = 0;
  customerName = '';
  customerPhone = '';
  customerAddress = '';
  private lockedPhone = '';
  readonly phoneMatches = signal<any[]>([]);
  readonly nameLocked = signal(false);
  private phone$ = new Subject<string>();

  // ui
  readonly cartOpen = signal(false);
  readonly settleOpen = signal(false);
  readonly sending = signal(false);
  readonly billing = signal(false);
  payMode: PayMode = 'cash';
  cashReceived: number | null = null;
  payRef = '';
  complimentary = false;
  compReason = '';
  /** Complimentary bills need a manager's PIN (API SeatOrderingSettings:PinForComplimentary). */
  private pinForComp = true;
  compApproverId: number | null = null;
  compPin = '';
  /** Two-mode payment: the second mode's amount, and whether the cashier typed it (else it follows the first). */
  otherPaid: number | null = null;
  private otherTouched = false;
  /** Bill-wise discount at Settle (after tax, manager's PIN), as on the web. */
  readonly billDiscType = signal<'percentage' | 'flat'>('percentage');
  readonly billDiscValue = signal<number | null>(null);
  discApproverId: number | null = null;
  discPin = '';
  readonly billDiscActive = computed(() => (Number(this.billDiscValue()) || 0) > 0);

  // ---- derived
  readonly allItems = computed(() => this.categories().flatMap(c => (c.orderdetail || []).map((i: any) => ({ ...i, cat: c.id }))));
  readonly visibleItems = computed(() => {
    const q = this.search().trim().toLowerCase();
    if (q) {
      return this.allItems().filter(i => String(i.name).toLowerCase().includes(q) || String(i.code ?? '').toLowerCase().includes(q));
    }
    const cat = this.categories().find(c => c.id === this.activeCat());
    return cat?.orderdetail || [];
  });
  readonly qtyById = computed(() => {
    const m = new Map<number, number>();
    for (const l of this.draft()) m.set(l.itemid, (m.get(l.itemid) || 0) + l.qty);
    return m;
  });
  readonly draftCount = computed(() => this.draft().reduce((s, l) => s + l.qty, 0));
  readonly draftTotal = computed(() => this.draft().reduce((s, l) => s + l.qty * l.price, 0));
  readonly includedOrders = computed(() => this.sent().filter(o => o.flag));
  readonly sentCount = computed(() => this.sent().reduce((s, o) => s + (o.orderdetail || []).reduce((a: number, d: any) => a + (d.qty || 0), 0), 0));
  readonly hasDraft = computed(() => this.draft().length > 0);
  readonly selectedDiscount = computed(() => this.discounts()[this.discountIndex()] ?? null);

  /** Server amounts for saved orders; a browser estimate while new items are unsent (as on the web). */
  readonly totals = computed<Totals>(() => {
    const saved = this.savedTotals();
    if (this.hasDraft() || !saved) return this.preview();
    if (!this.needsCalc()) return { subtotal: saved.subtotal, tax: saved.tax, discount: saved.discount ?? 0, extraamount: saved.extraamount, total: saved.total, discounts: saved.discounts || [] };
    return this.calcTotals() ?? this.preview();
  });
  /** Saved totals cover every open order without discount; anything else is asked from Bill/Calculate. */
  private needsCalc(): boolean {
    return !!this.selectedDiscount() || this.billDiscActive() || !this.sent().every(o => o.flag);
  }
  private recalc(): void {
    this.calcTotals.set(null);
    if (!this.hasDraft() && this.includedOrders().length && this.needsCalc()) this.calc$.next();
  }
  /** The "customize" discount of the master (cashier's typed extra amount); -1 = none. Others apply by themselves. */
  readonly customIndex = computed(() => this.discounts().findIndex(d => d.discountname == 'customize'));

  constructor() {
    addIcons({
      add, addOutline, arrowBack, cardOutline, cashOutline, checkmarkCircle, chevronForward, closeCircle, closeOutline,
      giftOutline, personOutline, phonePortraitOutline, printOutline, pricetagOutline, receiptOutline, removeOutline, searchOutline,
      sendOutline, trashOutline, chatbubbleOutline, restaurantOutline, refreshOutline,
    });
  }

  ngOnInit(): void {
    const p = this.route.snapshot.paramMap;
    this.tableId = Number(p.get('tableId')) || 0;
    this.floorId = Number(p.get('floorId')) || 0;
    this.typeId = Number(p.get('typeId')) || 1;
    this.tableName.set(p.get('tableName') || 'Table');
    this.partyId = Number(p.get('partyId')) || 0;
    if (this.partyId) {
      this.typeId = 1;
      this.tableName.set('Party');
      this.loadParty();
    }
    this.query.dineinSettings().subscribe({
      next: (r: any) => {
        this.quickNotes.set(r?.data?.quickNotes || []);
        this.pinAfterKot = r?.data?.pinAfterKot !== false;
        this.pinForComp = r?.data?.pinForComplimentary !== false;
      },
      error: () => { },
    });
    this.restoreDraft();

    // Bill/Calculate for a discount on saved orders; the latest choice wins.
    this.calc$.pipe(
      switchMap(() => this.query.calculateBill(this.calcRequest()).pipe(catchError(() => of(null)))),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe((res: any) => {
      if (!res?.data) {
        if (this.selectedDiscount()) this.ui.toast('Could not calculate the discount. Choose it again.', 'error');
        return;
      }
      this.calcTotals.set({ subtotal: res.data.subtotal, tax: res.data.tax, discount: res.data.discount, extraamount: res.data.extraamount, total: res.data.total, discounts: res.data.discounts || [] });
    });

    this.phone$.pipe(
      debounceTime(400),
      switchMap(phone => this.query.getCustomersByPhone(phone).pipe(catchError(() => of(null)))),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe((res: any) => this.onPhoneMatches(res?.data || []));

    // Another device changed this table (new KOT, bill printed / settled): reload its orders.
    merge(this.hub.on<any>('OrderUpdated'), this.hub.on<any>('OrderSettled'), this.hub.on('TableStatus'), this.hub.on('SeatingChanged'), this.hub.resync$)
      .pipe(debounceTime(500), filter(() => !this.sending() && !this.billing()), takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        if (this.partyId) this.loadParty();
        this.loadOrders(true);
      });

    this.loadMasters();
    this.loadOrders();
  }

  // ---------------- loading
  private loadMasters(): void {
    forkJoin({
      menu: this.query.getMenu().pipe(catchError(() => of(null))),
      tax: this.query.getTax().pipe(catchError(() => of(null))),
      disc: this.query.getDiscounts().pipe(catchError(() => of(null))),
      extra: this.query.getExtraCharges().pipe(catchError(() => of(null))),
      types: this.query.getOrderTypes().pipe(catchError(() => of(null))),
    }).subscribe(({ menu, tax, disc, extra, types }) => {
      // Express Stall categories belong to the stall screen only (web: applyMenuFilter).
      const branchHasStall = !!types?.expressStall;
      const cats = (menu?.menu || []).filter((c: any) => !branchHasStall || !c.expressstall);
      this.categories.set(cats);
      if (cats.length && this.activeCat() == null) this.activeCat.set(cats[0].id);
      this.taxes = tax?.data || [];
      this.extras = extra?.data || [];
      this.discounts.set(disc?.data || []);
      this.menuLoading.set(false);
      if (!menu) this.ui.toast('Could not load the menu. Pull down on Tables and try again.', 'error');
    });
  }

  // Party header: code, tables, people and its seats (the "Serve to" chips).
  // Clear party: a party created by mistake can be removed until its first KOT is sent.
  readonly clearingParty = signal(false);
  readonly canClearParty = computed(() => {
    const p = this.party();
    return !!p && p.status === 'open' && !p.orders && this.sent().length === 0;
  });

  async clearParty(): Promise<void> {
    const p = this.party();
    if (!p || this.clearingParty()) return;
    const extra = this.draft().length ? ' The items not sent to the kitchen are discarded.' : '';
    if (!(await this.ui.confirm('Clear party', `Clear ${p.partycode}? Its seats are freed.${extra}`, 'Clear', true))) return;
    this.clearingParty.set(true);
    this.query.closeParty(this.partyId).subscribe({
      next: () => {
        this.clearingParty.set(false);
        this.draft.set([]);
        try { localStorage.removeItem(this.draftKey()); } catch { }
        this.ui.toast(`${p.partycode} cleared`, 'success');
        this.nav.navigateBack('/tabs/tables');
      },
      error: err => { this.clearingParty.set(false); this.ui.toast(apiError(err, 'Could not clear the party'), 'error'); },
    });
  }

  private loadParty(): void {
    this.query.getParty(this.partyId).subscribe({
      next: (r: any) => {
        const p = r?.data?.party;
        if (!p || p.status === 'closed') {
          this.nav.navigateBack('/tabs/tables');
          return;
        }
        this.party.set(p);
        this.tableId = p.tableids?.[0] ?? 0;
        this.tableName.set(p.partycode + (p.tables ? ' · ' + p.tables : ''));
        const seat = this.partySeatId();
        if (seat && !(p.seats || []).some((s: any) => s.seatid === seat)) this.partySeatId.set(null);
        this.prefillPartyCustomer(p, r.data.customer);
      },
      error: err => this.ui.toast(apiError(err, 'Could not load the party'), 'error'),
    });
  }

  // The name / phone given on the seat board (or by the waitlist token) start the order. Once only,
  // so a customer cleared here does not come back on the next refresh.
  private partyCustomerFilled = false;
  private prefillPartyCustomer(p: any, customer: any): void {
    if (this.partyCustomerFilled) return;
    this.partyCustomerFilled = true;
    // The orders may have set the same customer already, without the phone number.
    const same = !!customer && this.customerId === customer.customerid && !this.customerPhone;
    if (!same && (this.customerId || this.customerName.trim() || this.customerPhone)) return;
    if (customer) {
      this.applyCustomer(customer);
    } else if (p.customername || p.phone) {
      this.customerName = p.customername || '';
      this.customerPhone = p.phone || '';
      this.onPhoneChange(this.customerPhone);
    }
    this.cdr.markForCheck();
  }

  loadOrders(silent = false): void {
    if (!this.tableId && !this.partyId) {
      this.ordersLoading.set(false);
      return;
    }
    (this.partyId ? this.query.getPartyOrders(this.partyId) : this.query.getOrderByTable(this.tableId)).subscribe({
      next: (res: any) => {
        const flags = new Map(this.sent().map(o => [o.orderid, o.flag]));
        if (res?.status === 'Success' && Array.isArray(res.data)) {
          let printed = false;
          let billId = -1;
          const orders = res.data.map((o: any) => {
            if (o.status === 'printed') {
              printed = true;
              billId = o.billingid;
            } else if (o.billingid > 0) {
              billId = o.billingid; // a settled bill reopened for editing keeps its number
            }
            return { ...o, flag: flags.get(o.orderid) ?? true };
          });
          this.sent.set(orders);
          this.isPrinted.set(printed);
          this.updateBillId = billId;
          this.savedTotals.set(res.totals ?? null);
          this.fillCustomerFromOrders(orders, res.billDetails);
          this.recalc();
        } else {
          this.sent.set([]);
          this.savedTotals.set(null);
          this.isPrinted.set(false);
          this.updateBillId = -1;
          if (!silent && !this.partyId && !this.customerId && !this.customerName.trim()) this.prefillSeatedGuest();
        }
        this.ordersLoading.set(false);
      },
      error: err => {
        this.ordersLoading.set(false);
        if (!silent) this.ui.toast(apiError(err, 'Could not load the orders of this table'), 'error');
      },
    });
  }

  private fillCustomerFromOrders(orders: any[], bill: any): void {
    if (this.customerId || this.customerName.trim()) return;
    const withCustomer = orders.find(o => o.customerid);
    if (!withCustomer) return;
    this.customerId = withCustomer.customerid;
    this.customerName = withCustomer.customername || bill?.billname || '';
    this.customerPhone = bill?.phone || '';
    this.customerAddress = bill?.address || '';
    this.lockedPhone = this.customerPhone;
    this.nameLocked.set(!!this.customerName);
    this.cdr.markForCheck();
  }

  // A table seated from the waitlist starts with the token's customer.
  private prefillSeatedGuest(): void {
    this.query.getSeatedGuest(this.tableId).subscribe({
      next: (res: any) => {
        const g = res?.data;
        if (!g || this.customerId || this.customerName.trim()) return;
        const matches: any[] = g.customers || [];
        if (matches.length === 1) {
          this.applyCustomer(matches[0]);
        } else {
          this.customerName = g.customername || '';
          this.customerPhone = g.mobile || '';
          this.phoneMatches.set(matches);
        }
        this.cdr.markForCheck();
      },
      error: () => { },
    });
  }

  // ---------------- menu / draft
  pickCategory(id: number): void {
    this.search.set('');
    this.activeCat.set(id);
  }

  add(item: any): void {
    this.ui.tap();
    if (this.partyId && this.party()?.status === 'billed') {
      this.ui.toast('The final bill of this party is generated. Items cannot be added.', 'error');
      return;
    }
    // Party: a menu item takes the chosen seat; "+" on a cart line keeps that line's seat.
    const seatid = this.partyId ? ('seatid' in item ? item.seatid ?? null : this.partySeatId()) : undefined;
    const lines = [...this.draft()];
    const i = lines.findIndex(l => l.itemid === item.itemid && (!this.partyId || (l.seatid ?? null) === seatid));
    if (i >= 0) lines[i] = { ...lines[i], qty: lines[i].qty + 1 };
    else lines.push({
      itemid: item.itemid, name: item.name, code: item.code, price: Number(item.price) || 0, qty: 1,
      ...(this.partyId ? { seatid, seatname: this.seatName(seatid ?? null), note: '' } : {}),
    });
    this.setDraft(lines);
  }

  dec(itemid: number): void {
    this.ui.tap();
    // Party: the line of the chosen seat first, else the last line of the item.
    const lines = [...this.draft()];
    let i = this.partyId ? lines.findIndex(l => l.itemid === itemid && (l.seatid ?? null) === this.partySeatId()) : -1;
    if (i < 0) i = lines.map(l => l.itemid).lastIndexOf(itemid);
    if (i < 0) return;
    lines[i] = { ...lines[i], qty: lines[i].qty - 1 };
    this.setDraft(lines.filter(l => l.qty > 0));
  }

  /** One less of this cart line (not its other seats). */
  decLine(line: DraftLine): void {
    this.ui.tap();
    this.setDraft(this.draft().map(l => l === line ? { ...l, qty: l.qty - 1 } : l).filter(l => l.qty > 0));
  }

  seatName(id: number | null): string {
    if (!id) return 'All';
    return (this.party()?.seats || []).find((s: any) => s.seatid === id)?.seatname || '';
  }

  hasNote(line: DraftLine, n: string): boolean {
    return String(line.note || '').split(',').map(x => x.trim()).includes(n);
  }

  toggleNote(line: DraftLine, n: string): void {
    const parts = String(line.note || '').split(',').map(x => x.trim()).filter(Boolean);
    line.note = (parts.includes(n) ? parts.filter(x => x !== n) : [...parts, n]).join(', ');
    this.setDraft([...this.draft()]);
  }

  // ---------------- cancel a sent item (party orders): reason, manager PIN after the KOT printed
  askCancel(line: any): void {
    this.cancelLineItem.set(line);
    this.cancelReasonId = null;
    this.cancelNote = '';
    this.cancelQty = line.qty;
    this.approverId = null;
    this.approverPin = '';
    this.cancelError.set('');
    this.query.cancelReasons().subscribe({ next: (r: any) => this.cancelReasons.set(r?.data || []), error: () => { } });
    if (this.cancelNeedsPin()) this.query.approvers().subscribe({ next: (r: any) => this.approverList.set(r?.data || []), error: () => { } });
  }

  cancelNeedsPin(): boolean {
    return !!this.cancelLineItem()?.kotsent && this.pinAfterKot;
  }

  async doCancel(): Promise<void> {
    const line = this.cancelLineItem();
    if (!line || this.cancelBusy()) return;
    if (!this.cancelReasonId) { this.cancelError.set('Choose a reason'); return; }
    if (this.cancelNeedsPin() && (!this.approverId || !this.approverPin)) { this.cancelError.set('Choose the manager and enter the PIN'); return; }
    this.cancelBusy.set(true);
    try {
      const res: any = await firstValueFrom(this.query.cancelLine({
        orderDetailId: line.orderdetailid, qty: this.cancelQty, reasonId: this.cancelReasonId, note: this.cancelNote.trim(),
        approverId: this.approverId, approverPin: this.approverPin,
      }));
      this.cancelLineItem.set(null);
      this.ui.toast(res?.message || 'Item cancelled', 'success');
      this.loadOrders(true);
    } catch (err: any) {
      this.cancelError.set(apiError(err, 'Could not cancel'));
    } finally {
      this.cancelBusy.set(false);
    }
  }

  removeLine(itemid: number): void {
    this.setDraft(this.draft().filter(l => l.itemid !== itemid));
  }

  async clearDraft(): Promise<void> {
    if (!(await this.ui.confirm('Clear new items?', 'The items not sent to the kitchen will be removed.', 'Clear', true))) return;
    this.setDraft([]);
    this.comment = '';
  }

  private setDraft(lines: DraftLine[]): void {
    this.draft.set(lines);
    this.saveDraft();
  }

  private draftKey(): string {
    return this.partyId ? `draft:party:${this.partyId}` : `draft:${this.typeId}:${this.tableId}`;
  }

  saveDraft(): void {
    try {
      if (this.draft().length) localStorage.setItem(this.draftKey(), JSON.stringify({ lines: this.draft(), comment: this.comment }));
      else localStorage.removeItem(this.draftKey());
    } catch { }
  }

  private restoreDraft(): void {
    try {
      const raw = localStorage.getItem(this.draftKey());
      if (!raw) return;
      const d = JSON.parse(raw);
      this.draft.set(Array.isArray(d?.lines) ? d.lines : []);
      this.comment = d?.comment || '';
    } catch { }
  }

  // ---------------- customer
  onPhoneChange(value: string): void {
    if (this.customerId > 0 && !samePhone(this.lockedPhone, value)) {
      this.customerId = 0;
      this.nameLocked.set(false);
    }
    this.phoneMatches.set([]);
    if (String(value ?? '').replace(/\D/g, '').length >= 6 && !(this.customerId > 0)) this.phone$.next(String(value));
  }

  private onPhoneMatches(matches: any[]): void {
    const fresh = matches.filter(c => samePhone(c.contactnumber, this.customerPhone));
    if (this.customerId > 0 || !fresh.length) this.phoneMatches.set([]);
    else if (fresh.length === 1) this.applyCustomer(fresh[0]);
    else this.phoneMatches.set(fresh);
  }

  applyCustomer(c: any): void {
    this.customerId = c.customerid;
    this.customerName = c.name || '';
    this.customerPhone = c.contactnumber || '';
    this.customerAddress = c.address || '';
    this.lockedPhone = this.customerPhone;
    this.nameLocked.set(!!this.customerName);
    this.phoneMatches.set([]);
    this.cdr.markForCheck();
  }

  clearCustomer(): void {
    this.customerId = 0;
    this.customerName = this.customerPhone = this.customerAddress = this.lockedPhone = '';
    this.nameLocked.set(false);
    this.phoneMatches.set([]);
  }

  /** A typed-in customer is saved in the customer master first, so orders and bills carry its id. */
  private async ensureCustomer(): Promise<void> {
    if (this.customerId || !this.customerName.trim()) return;
    const s = this.auth.session();
    const res: any = await firstValueFrom(this.query.addCustomer({
      customerid: 0,
      name: this.customerName.trim(),
      contactnumber: this.customerPhone?.trim() || null,
      email: '',
      address: this.customerAddress?.trim() || '',
      branchid: s?.branchId || null,
      outletid: s?.outletId || null,
    }));
    this.customerId = res?.data?.customerid || 0;
    this.lockedPhone = this.customerPhone;
    this.nameLocked.set(!!this.customerId);
  }

  // ---------------- KOT
  async sendKot(): Promise<void> {
    if (!this.hasDraft() || this.sending()) return;
    this.sending.set(true);
    try {
      await this.ensureCustomer();
      const lines = this.draft();
      const order = {
        orderid: 0,
        waiterid: this.auth.session()?.userId || 0,
        tableid: this.tableId,
        timedate: new Date().toISOString(),
        customerid: this.customerId || 0,
        bookingid: 0,
        ordertypeid: this.typeId,
        orderdetail: lines.map(l => ({
          itemid: l.itemid, name: l.name, qty: l.qty, price: l.price, sumofprice: +(l.qty * l.price).toFixed(2),
          seatid: this.partyId ? l.seatid ?? null : undefined, note: this.partyId ? (l.note || '').trim() || null : undefined,
        })),
        totalprice: +lines.reduce((s, l) => s + l.qty * l.price, 0).toFixed(2),
        status: this.partyId ? 'submitted' : '',
        billingid: 0,
        comments: this.comment.trim(),
        guestlabel: null,
        partyid: this.partyId || null,
      };
      const res: any = await firstValueFrom(this.query.createOrder(order));
      if (res?.status !== 'Success') {
        this.ui.alert('KOT not sent', res?.message || 'Please check and send again.');
        return;
      }
      this.comment = '';
      this.noteLine.set(null);
      this.setDraft([]);
      if (this.partyId) this.loadParty();
      const failed = (res.printResults || []).filter((r: any) => !r.ok);
      if (failed.length) {
        this.ui.alert('KOT saved — printing failed',
          'Not printed in: ' + failed.map((r: any) => `${r.kitchen} (${r.printer || 'default printer'})`).join(', ') +
          '. Check the printer, then use Reprint KOT on the order.');
      } else {
        this.ui.toast('KOT sent to the kitchen', 'success');
      }
      this.loadOrders(true);
    } catch (err: any) {
      this.ui.alert('KOT not sent', apiError(err, 'KOT could not be sent. Please try again.'));
    } finally {
      this.sending.set(false);
    }
  }

  /** Reprint is for Admin / SuperAdmin (the API's rule). */
  readonly canReprint = computed(() => this.auth.isAdmin());

  reprint(o: any): void {
    this.query.reprintKot(o.orderid).subscribe({
      next: (res: any) => this.ui.toast(res?.message || 'KOT printed', res?.status === 'Success' ? 'success' : 'error'),
      error: err => this.ui.toast(apiError(err, 'Could not reprint'), 'error'),
    });
  }

  toggleInclude(o: any): void {
    this.sent.set(this.sent().map(x => x.orderid === o.orderid ? { ...x, flag: !x.flag } : x));
    this.recalc();
  }

  // ---------------- discount
  chooseDiscount(index: number): void {
    this.discountIndex.set(index);
    const d = this.discounts()[index];
    if (d?.discountname == 'customize') {
      this.calcTotals.set(null); // waits for the amount (Apply)
      return;
    }
    this.recalc();
  }

  applyCustom(): void {
    if (!(Number(this.customDiscount()) > 0)) {
      this.ui.toast('Enter the discount amount', 'error');
      return;
    }
    this.recalc();
  }

  private calcRequest() {
    const d = this.selectedDiscount();
    return {
      orderIds: this.includedOrders().map(o => o.orderid),
      discountId: d?.discountid ?? null,
      customDiscount: d?.discountname == 'customize' ? Number(this.customDiscount()) || 0 : null,
      billDiscountType: this.billDiscActive() ? this.billDiscType() : null,
      billDiscountValue: this.billDiscActive() ? Number(this.billDiscValue()) : null,
    };
  }

  // Item-wise tax of each menu item, by item id (from the menu: taxpercent / taxinclusive).
  private readonly itemTax = computed(() => new Map(this.allItems().map(i =>
    [Number(i.itemid), { taxpercent: Number(i.taxpercent) || 0, taxinclusive: i.taxinclusive !== false }])));

  private preview(): Totals {
    const tax = this.itemTax();
    const line = (itemid: any, amount: number): BillLine =>
      ({ amount, ...(tax.get(Number(itemid)) ?? { taxpercent: 0, taxinclusive: true }) });
    const lines: BillLine[] = [
      ...this.includedOrders().flatMap(o => (o.orderdetail || []).map((d: any) =>
        line(d.itemid, Number(d.sumofprice ?? (Number(d.qty) || 0) * (Number(d.price) || 0)) || 0))),
      ...this.draft().map(l => line(l.itemid, l.qty * l.price)),
    ];
    const custom = this.selectedDiscount()?.discountname == 'customize' ? Number(this.customDiscount()) || 0 : 0;
    return previewTotals(lines, this.discounts(), custom, this.extras, this.typeId);
  }

  // ---------------- bill
  private amt(v: any): number | null {
    return v === null || v === undefined || v === '' || isNaN(Number(v)) ? null : Number(v);
  }
  private round2(v: number): number {
    return Math.round(v * 100) / 100;
  }

  /** The second mode of a two-mode payment ('UPI' / 'Card'), '' for any other mode. */
  splitOther(mode: string): string {
    return SPLIT_MODES[mode]?.second ?? '';
  }
  /** Label of the first amount: 'Cash received', or 'UPI amount' for UPI + Card. */
  firstLabel(mode: string): string {
    const first = SPLIT_MODES[mode]?.first;
    return !first || first === 'Cash' ? 'Cash received' : first + ' amount';
  }

  setPayMode(mode: PayMode): void {
    this.payMode = mode;
    this.cashReceived = null;
    this.otherPaid = null;
    this.otherTouched = false;
    this.payRef = '';
  }

  /** First amount typed: the second part follows as "bill minus first" until the cashier edits it. */
  onCashTyped(v: any): void {
    this.cashReceived = v;
    if (!this.splitOther(this.payMode) || this.otherTouched) return;
    const first = this.amt(v);
    this.otherPaid = first === null ? null : Math.max(this.round2(this.totals().total - first), 0);
  }
  onOtherTyped(v: any): void {
    this.otherPaid = v;
    this.otherTouched = true;
  }

  /** Amount received minus the bill (cash and two-mode payments): + balance to give back, − still short. */
  get cashChange(): number | null {
    const split = !!this.splitOther(this.payMode);
    if (this.payMode !== 'cash' && !split) return null;
    const first = this.amt(this.cashReceived);
    const other = split ? this.amt(this.otherPaid) : null;
    if (first === null && other === null) return null;
    return this.round2((first || 0) + (other || 0) - this.totals().total);
  }
  balanceText(b: number): string {
    if (b < 0) return 'Short by ₹' + (-b).toFixed(2);
    return this.payMode === 'upi_card' && b > 0 ? 'More than bill by ₹' + b.toFixed(2) : 'Balance ₹' + b.toFixed(2);
  }
  payLabel(): string {
    return SPLIT_MODES[this.payMode] ? `${SPLIT_MODES[this.payMode].first} + ${SPLIT_MODES[this.payMode].second}` : this.payMode.toUpperCase();
  }

  // Bill-wise discount: the total comes from Bill/Calculate.
  setBillDiscType(t: 'percentage' | 'flat'): void {
    this.billDiscType.set(t);
    if (this.billDiscActive()) this.recalc();
  }
  onBillDiscValue(v: any): void {
    const was = this.billDiscActive();
    this.billDiscValue.set(this.amt(v));
    if (was || this.billDiscActive()) this.recalc();
    if (this.splitOther(this.payMode) && !this.otherTouched) this.otherPaid = null;
  }
  private clearBillDisc(): void {
    const was = this.billDiscActive();
    this.billDiscType.set('percentage');
    this.billDiscValue.set(null);
    this.discApproverId = null;
    this.discPin = '';
    if (was) this.recalc();
  }

  openSettle(): void {
    if (!this.canBill()) return;
    this.setPayMode('cash');
    this.complimentary = false;
    this.compReason = '';
    this.compApproverId = null;
    this.compPin = '';
    this.clearBillDisc();
    this.query.approvers().subscribe({ next: (r: any) => this.approverList.set(r?.data || []), error: () => { } });
    this.settleOpen.set(true);
  }

  /** Complimentary ticked: a bill discount does not apply. */
  onComplimentary(): void {
    this.clearBillDisc();
  }

  /** Settle sheet closed: a discount typed there is dropped unless the bill was saved. */
  settleClosed(): void {
    this.settleOpen.set(false);
    this.clearBillDisc();
  }

  canBill(): boolean {
    if (this.hasDraft()) {
      this.ui.toast('Send the new items to the kitchen first', 'error');
      return false;
    }
    if (!this.includedOrders().length) {
      this.ui.toast('Select at least one order for the bill', 'error');
      return false;
    }
    return true;
  }

  printBill(): void {
    if (!this.canBill()) return;
    this.saveBill({ lifecycleStatus: 'printed', status: 'unpaid', paidamount: null, paymentmode: null, notes: null, iscomplementary: false, complementaryreason: '' },
      'Bill printed');
  }

  compNeedsPin(): boolean {
    return this.complimentary && this.pinForComp;
  }

  settle(): void {
    if (this.complimentary) {
      if (!this.compReason.trim()) {
        this.ui.toast('Enter the reason for the complimentary bill', 'error');
        return;
      }
      if (this.compNeedsPin() && (!this.compApproverId || !this.compPin)) {
        this.ui.toast('Choose the manager and enter the PIN', 'error');
        return;
      }
      this.saveBill({ lifecycleStatus: 'complementary', status: 'unpaid', paidamount: 0, paymentmode: null, notes: null, iscomplementary: true, complementaryreason: this.compReason.trim(),
        approverid: this.compNeedsPin() ? this.compApproverId : null, approverpin: this.compNeedsPin() ? this.compPin : null },
        'Bill closed as complimentary');
      return;
    }
    // Bill-wise discount: at most 100 %, a manager's PIN (checked by the API), and the server total.
    let disc: any = {};
    if (this.billDiscActive()) {
      if (this.billDiscType() === 'percentage' && Number(this.billDiscValue()) > 100) {
        this.ui.toast('The discount cannot be more than 100%', 'error');
        return;
      }
      if (!this.discApproverId || !this.discPin) {
        this.ui.toast('A discount needs a manager: choose the manager and enter the PIN', 'error');
        return;
      }
      if (!this.calcTotals()) {
        this.ui.toast('Calculating the discount… try again in a moment', 'error');
        return;
      }
      disc = { billdiscounttype: this.billDiscType(), billdiscountvalue: Number(this.billDiscValue()), approverid: this.discApproverId, approverpin: this.discPin };
    }
    const total = this.totals().total;
    const split = SPLIT_MODES[this.payMode];
    const change = this.cashChange;
    const otherAmt = this.amt(this.otherPaid) || 0;
    if (split && change === null) {
      this.ui.toast(`Enter the ${split.first} and ${split.second} amounts`, 'error');
      return;
    }
    if (split && otherAmt > total) {
      this.ui.toast(`${split.second} amount is more than the bill amount`, 'error');
      return;
    }
    if (change !== null && change < 0) {
      this.ui.toast(`Amount received is short by ₹${(-change).toFixed(2)}`, 'error');
      return;
    }
    if (this.payMode === 'upi_card' && change !== null && change > 0) {
      this.ui.toast(`UPI + Card is more than the bill by ₹${change.toFixed(2)}`, 'error');
      return;
    }
    const ref = this.payRef.trim();
    const first = (this.amt(this.cashReceived) || 0).toFixed(2);
    const giveBack = split?.first === 'Cash' || this.payMode === 'cash' ? `, change ${change?.toFixed(2)}` : '';
    const notes = split
      ? `${split.first} ${first} + ${split.second} ${otherAmt.toFixed(2)}${giveBack}`
      : change !== null
        ? `Cash received ${first}${giveBack}`
        : ref ? `${this.payMode === 'card' ? 'Card' : 'UPI'} ref ${ref}` : '';
    this.saveBill({
      lifecycleStatus: 'finalized', status: 'paid', paidamount: total, paymentmode: split ? split.saved : this.payMode,
      firstpart: split ? this.round2(total - otherAmt) : null, notes, iscomplementary: false, complementaryreason: '', ...disc,
    }, 'Bill settled');
  }

  private async saveBill(p: any, okMsg: string): Promise<void> {
    if (this.billing()) return;
    this.billing.set(true);
    try {
      await this.ensureCustomer();
      const t = this.totals();
      const d = this.selectedDiscount();
      const orderids = this.includedOrders().map(o => o.orderid);
      const call = this.updateBillId > 0
        ? this.query.updateBill({ billId: this.updateBillId, orderids, ...p })
        : this.query.createBill({
          billId: 0,
          dateTime: new Date().toISOString(),
          customerid: this.customerId || 0,
          phone: this.customerPhone || '',
          address: this.customerAddress || '',
          billname: this.customerName || '',
          gstin: '',
          comments: '',
          totalamount: t.total,
          billamount: t.total,
          tax: t.tax,
          extraamount: t.extraamount,
          // Only the typed "customize" amount: the API applies the automatic discounts itself.
          discount: d?.discountname == 'customize' ? Number(this.customDiscount()) || 0 : 0,
          discountid: d ? [d.discountid] : [],
          orderids,
          taxid: this.taxes.map(x => x.taxid),
          extraid: [],
          subtotal: t.subtotal,
          ...p,
        });
      const res: any = await firstValueFrom(call);
      if (res?.status !== 'Success') {
        this.ui.alert('Bill not saved', res?.message || 'Please try again.');
        return;
      }
      this.settleOpen.set(false);
      this.cartOpen.set(false);
      this.ui.toast(okMsg, 'success');
      this.nav.navigateBack('/tabs/tables');
    } catch (err: any) {
      this.ui.alert('Bill not saved', apiError(err, 'The bill could not be saved. Please try again.'));
    } finally {
      this.billing.set(false);
    }
  }

  back(): void {
    this.saveDraft();
    this.nav.navigateBack('/tabs/tables');
  }

  trackCat = (_: number, c: any) => c.id;
}
