import { Component, OnDestroy, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { Subscription, debounceTime, merge } from 'rxjs';
import { DineinService } from '@appservices/dinein.service';
import { LiveHubService } from '@appservices/live-hub.service';
import { AuthService } from '@appservices/auth.service';
import { AlertService } from '@appservices/alert.service';
import { BsModalService } from 'ngx-bootstrap/modal';
import { QueryService } from '@appservices/query.service';

// Seat states, in the order they happen. Colours: --rp-seat-* in styles.scss.
// "billing" = bill printed / quotation made; "free" = no party.
const KEYS = [
  { id: 'free', label: 'Free', hint: 'no party, tap to select', colour: '' },
  { id: 'held', label: 'Held', hint: 'kept for a waitlist token', colour: 'var(--rp-seat-held)' },
  { id: 'seated', label: 'Seated', hint: 'captain attended, no order yet', colour: 'var(--rp-seat-seated)' },
  { id: 'ordered', label: 'Ordered', hint: 'KOT sent, cooking', colour: 'var(--rp-seat-ordered)' },
  { id: 'ready', label: 'Ready', hint: 'prepared, not served', colour: 'var(--rp-seat-ready)' },
  { id: 'served', label: 'Served', hint: 'all items served', colour: 'var(--rp-seat-served)' },
  { id: 'billing', label: 'Billing', hint: 'bill printed', colour: 'var(--rp-danger)' },
];
// The table card border takes the most urgent state of its seats.
const URGENCY = ['billing', 'ready', 'ordered', 'held', 'served', 'seated'];
const VIEW_KEY = 'seatBoardView';

type SeatAction = 'menu' | 'move' | 'transfer' | 'held';
type View = 'cards' | 'plan';

// Dine-in seat board: the captain taps the guests' seats and creates a party (people = seats tapped).
// Seat colour = the party's stage (worked out by the API). The legend chips filter the board.
// Long-press a seat to move, transfer or release it. Live through SignalR (no polling).
// Styles: src/styles/_seat-board.scss (scoped under .sb-wrap).
@Component({
  selector: 'app-seat-board',
  standalone: true,
  imports: [CommonModule, FormsModule],
  providers: [BsModalService, AlertService],
  template: `
  <div class="sb-wrap" [class.filtering]="filter">
    <div class="sb-bar">
      <div class="sb-floors">
        @for (f of floors; track f.floorid) {
          <button type="button" class="sb-tab" [class.on]="f.floorid === floorId" (click)="floorId = f.floorid; build()">{{ f.floorname }}</button>
        }
      </div>
      <div class="sb-tools">
        <div class="sb-seg" role="group" aria-label="View">
          <button type="button" [class.on]="view === 'cards'" (click)="setView('cards')">Cards</button>
          <button type="button" [class.on]="view === 'plan'" (click)="setView('plan')">Floor plan</button>
        </div>
        <button type="button" class="btn btn-outline-secondary btn-sm" (click)="load()"><i class="pi pi-refresh"></i> Refresh</button>
      </div>
    </div>

    <!-- Legend + filter: tap a state to dim everything else, tap again to clear. -->
    <div class="sb-chips">
      @for (k of keys; track k.id) {
        <button type="button" class="sb-chip" [class.on]="filter === k.id" [title]="k.label + ': ' + k.hint"
          (click)="setFilter(k.id)">
          <i class="dot" [class.free]="k.id === 'free'" [style.background]="k.colour || null" [style.border-color]="k.colour || null"></i>
          {{ k.label }} <b>{{ counts[k.id] || 0 }}</b>
        </button>
      }
    </div>

    <ng-template #seatTpl let-s>
      <button type="button" class="seat"
        [class.sel]="selected.has(s.seatid)"
        [class.taken]="s.key !== 'free'"
        [class.dim]="filter && filter !== s.key"
        [style.background]="s.colour"
        [style.border-color]="s.colour"
        [title]="seatTitle(s)"
        (pointerdown)="pressStart(s, $event)" (pointerup)="pressEnd(s)" (pointerleave)="pressCancel()"
        (contextmenu)="$event.preventDefault()">
        <span>{{ s.seatname }}</span>
        @if (s.party) { <small>{{ s.party.partycode }}</small> }
      </button>
    </ng-template>

    @if (view === 'cards') {
      <div class="sb-grid">
        @for (t of cards; track t.tableid) {
          <div class="sb-table" [class.dim]="filter && !t.match" [style.border-color]="t.border">
            <div class="sb-thead">
              <h3>{{ t.tablename }}</h3>
              <span class="sb-cap">{{ t.seats.length }} seats{{ t.captainname ? ' · ' + t.captainname : '' }}</span>
            </div>
            <div class="sb-sub">{{ t.summary }}</div>
            <div class="sb-seats">
              @for (s of t.seats; track s.seatid) { <ng-container *ngTemplateOutlet="seatTpl; context: { $implicit: s }"></ng-container> }
            </div>
            @if (t.free) {
              <button type="button" class="btn btn-outline-secondary btn-sm w-100" (click)="wholeTable(t)">
                {{ t.allSelected ? 'Clear whole table' : 'Book whole table' }}
              </button>
            }
            @if (t.parties.length) {
              <div class="sb-parties">
                @for (p of t.parties; track p.partyid) {
                  <button type="button" class="pchip" [style.border-color]="partyColour(p)" (click)="openParty(p)">
                    <i class="pdot" [style.background]="partyColour(p)"></i>
                    <b>{{ p.partycode }}</b> · {{ p.people }} · {{ p.amount | number:'1.0-2' }}
                    <em [style.color]="partyColour(p)">{{ stageLabel(p) }}</em>
                  </button>
                }
              </div>
            }
            @if (t.legacyorders > 0) {
              <button type="button" class="sb-legacy" (click)="openLegacy(t)">Old orders ({{ t.legacyorders }}) · {{ t.legacyamount | number:'1.0-2' }}</button>
            }
          </div>
        } @empty {
          <p class="sb-hint">No tables on this floor.</p>
        }
      </div>
    } @else {
      <!-- Floor plan: seats around the table, odd seat at the side. Tap the table to book all its free seats. -->
      <div class="sb-plan">
        @for (t of cards; track t.tableid) {
          <div class="fp" [class.dim]="filter && !t.match">
            <div class="fp-row">
              @for (s of t.top; track s.seatid) { <ng-container *ngTemplateOutlet="seatTpl; context: { $implicit: s }"></ng-container> }
            </div>
            <div class="fp-mid">
              <button type="button" class="fp-table" [style.border-color]="t.border" [style.min-width.px]="t.width"
                [title]="t.free ? 'Tap to select all free seats' : t.tablename" (click)="t.free && wholeTable(t)">
                <b>{{ t.tablename }}</b>
                <span>{{ t.seatedCount ? (t.amount | number:'1.0-0') : t.heldCount ? 'Held' : 'Free' }}</span>
                @if (t.minutes !== null) { <small>{{ t.minutes }} min</small> }
              </button>
              @for (s of t.side; track s.seatid) { <ng-container *ngTemplateOutlet="seatTpl; context: { $implicit: s }"></ng-container> }
            </div>
            <div class="fp-row">
              @for (s of t.bottom; track s.seatid) { <ng-container *ngTemplateOutlet="seatTpl; context: { $implicit: s }"></ng-container> }
            </div>
            @if (t.legacyorders > 0) {
              <button type="button" class="link" (click)="openLegacy(t)">Old orders ({{ t.legacyorders }})</button>
            }
          </div>
        } @empty {
          <p class="sb-hint">No tables on this floor.</p>
        }
      </div>
    }

    @if (selected.size) {
      <div class="sb-dock">
        <span><b>{{ selected.size }}</b> seat(s): {{ selectedNames }}</span>
        <!-- New or existing customer: typing a name or number lists the matches of the customer master. -->
        <div class="sb-cust">
          <input class="form-control form-control-sm" placeholder="Name (optional)" aria-label="Customer name" autocomplete="off" maxlength="100"
            [(ngModel)]="newName" (ngModelChange)="suggest($event, 'name')" (focus)="loadCustomers()" [readonly]="nameLocked" />
          <input class="form-control form-control-sm" placeholder="Phone (optional)" aria-label="Customer phone" autocomplete="off" maxlength="15" inputmode="tel"
            [(ngModel)]="newPhone" (ngModelChange)="onPhone($event)" (focus)="loadCustomers()" />
          @if (customer) {
            <span class="sb-known"><i class="pi pi-check-circle"></i> Existing customer</span>
            <button type="button" class="btn btn-link btn-sm" (click)="clearCustomer()">Change</button>
          }
          @if (matches.length) {
            <div class="sb-matches">
              <small>Existing customers</small>
              @for (c of matches; track c.customerid) {
                <button type="button" (click)="pickCustomer(c)"><b>{{ c.name || 'No name' }}</b><span>{{ c.contactnumber || 'No phone' }}</span></button>
              }
            </div>
          }
        </div>
        @if (addTo) {
          <button type="button" class="btn btn-primary btn-sm" [disabled]="busy" (click)="addSeatsToParty()">Add to {{ addTo.partycode }}</button>
        }
        <button type="button" class="btn btn-primary btn-sm" [disabled]="busy" (click)="newParty()">New party ({{ selected.size }})</button>
        <button type="button" class="btn btn-outline-secondary btn-sm" (click)="clearSelection()">Clear</button>
      </div>
    }

    @if (pending) {
      <div class="ad-backdrop" (click)="pending = null"></div>
      <div class="sb-sheet" role="dialog" aria-modal="true">
        @if (pending.kind === 'held') {
          <h3>{{ pending.seat.seatname }} · held for {{ pending.party?.partycode }}</h3>
          <p class="sb-hint">{{ pending.party?.customername || 'Guest' }}{{ pending.party?.phone ? ' · ' + pending.party.phone : '' }} · {{ pending.party?.people }} seat(s).
            The guests have been called from the waitlist.</p>
          <button type="button" class="btn btn-primary w-100" [disabled]="busy" (click)="seatToken(pending.party)">Guests arrived: seat now</button>
          <button type="button" class="btn btn-outline-secondary w-100" (click)="openWaitlist()">Change seats in Waitlist</button>
          <button type="button" class="btn btn-outline-danger w-100" [disabled]="busy" (click)="noShow(pending.party)">No-show (free the seats)</button>
          <button type="button" class="btn btn-link w-100" (click)="pending = null">Close</button>
        } @else if (pending.kind === 'menu') {
          <h3>{{ pending.seat.seatname }} · {{ pending.party?.partycode }}</h3>
          <button type="button" class="btn btn-primary w-100" (click)="openParty(pending.party)">Open party / order</button>
          <button type="button" class="btn btn-outline-secondary w-100" (click)="pending.kind = 'move'">Move to another seat</button>
          <button type="button" class="btn btn-outline-secondary w-100" (click)="pending.kind = 'transfer'">Transfer to another party</button>
          <button type="button" class="btn btn-outline-secondary w-100" (click)="addSeatsMode(pending.party)">Add seats to {{ pending.party?.partycode }}</button>
          <button type="button" class="btn btn-outline-danger w-100" (click)="release()">Release seat</button>
          @if (pending.party?.status === 'open' && !pending.party?.orders) {
            <button type="button" class="btn btn-danger w-100" [disabled]="busy" (click)="clearParty(pending.party)">Clear party {{ pending.party?.partycode }}</button>
          }
          <button type="button" class="btn btn-link w-100" (click)="pending = null">Close</button>
        } @else if (pending.kind === 'move') {
          <h3>Move {{ pending.seat.seatname }}</h3>
          <p class="sb-hint">Tap the free seat the guest moved to. Items tagged to {{ pending.seat.seatname }} follow.</p>
          <div class="sb-seats">
            @for (s of freeSeats; track s.seatid) {
              <button type="button" class="seat" (click)="move(s)"><span>{{ s.seatname }}</span></button>
            }
          </div>
          <button type="button" class="btn btn-link w-100" (click)="pending.kind = 'menu'">Back</button>
        } @else {
          <h3>Transfer {{ pending.seat.seatname }}</h3>
          <p class="sb-hint">The guest belongs to another party. The seat and its tagged items go there.</p>
          @for (p of otherParties; track p.partyid) {
            <button type="button" class="pchip wide" [style.border-color]="partyColour(p)" (click)="transfer(p)">
              <i class="pdot" [style.background]="partyColour(p)"></i><b>{{ p.partycode }}</b> · {{ p.tables }} · {{ p.people }} people
            </button>
          } @empty { <p class="sb-hint">No other open party.</p> }
          <button type="button" class="btn btn-link w-100" (click)="pending.kind = 'menu'">Back</button>
        }
      </div>
    }
  </div>
  `
})
export class SeatBoardComponent implements OnInit, OnDestroy {
  keys = KEYS;
  floors: any[] = [];
  tables: any[] = [];
  parties: any[] = [];
  floorId: any = null;
  view: View = 'cards';
  filter: string | null = null;
  // Built from the board for the floor shown: tables with their seats' state, counts per state.
  cards: any[] = [];
  counts: Record<string, number> = {};
  selected = new Set<number>();
  addTo: any = null;
  newName = '';
  newPhone = '';
  // Existing customer picked for the new party (null = new customer or none).
  customer: any = null;
  matches: any[] = [];
  private customers: any[] | null = null;
  busy = false;
  pending: { kind: SeatAction; seat: any; party: any } | null = null;

  private sub?: Subscription;
  private pressTimer: any = null;
  private clock: any = null;
  private longPressed = false;

  constructor(private dinein: DineinService, private hub: LiveHubService, private router: Router,
              private auth: AuthService, private alert: AlertService, private query: QueryService) {}

  ngOnInit(): void {
    try { if (localStorage.getItem(VIEW_KEY) === 'plan') this.view = 'plan'; } catch { }
    // Seat flow switched off in the API: the table screen as before.
    this.dinein.settings().subscribe({
      next: (r: any) => { if (r?.data && r.data.enabled === false) this.router.navigate(['/dinein-tables']); },
      error: () => { }
    });
    this.load();
    this.sub = merge(this.hub.on('SeatingChanged'), this.hub.on('OrderUpdated'), this.hub.on('OrderSettled'),
      this.hub.on('TableStatus'), this.hub.on('WaitlistChanged'), this.hub.resync$).pipe(debounceTime(400)).subscribe(() => this.load());
    // Only the "minutes seated" text moves with time; no server call.
    this.clock = setInterval(() => this.build(), 60000);
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
    clearTimeout(this.pressTimer);
    clearInterval(this.clock);
  }

  load(): void {
    // Every table of the branch, for every role.
    this.dinein.board(true).subscribe({
      next: (r: any) => {
        const d = r?.data || {};
        this.floors = d.floors || [];
        this.tables = d.tables || [];
        this.parties = d.parties || [];
        const withTables = this.floors.filter(f => this.tables.some(t => t.floorid === f.floorid));
        if (!this.floors.some(f => f.floorid === this.floorId)) this.floorId = (withTables[0] || this.floors[0])?.floorid ?? null;
        // Seats taken meanwhile drop out of the selection.
        for (const id of Array.from(this.selected)) if (this.seatById(id)?.partyid) this.selected.delete(id);
        this.build();
      },
      error: (e: any) => this.fail(e)
    });
  }

  build(): void {
    const now = Date.now();
    const counts: Record<string, number> = {};
    this.cards = this.tables.filter(t => t.floorid === this.floorId).map(t => {
      const seats = t.seats.map((s: any) => {
        const party = this.partyOf(s);
        const key = this.keyOf(party);
        counts[key] = (counts[key] || 0) + 1;
        return { ...s, party, key, colour: party ? this.partyColour(party) : null };
      });
      const parties = this.parties.filter(p => (p.tableids || []).includes(t.tableid));
      const taken = seats.filter((s: any) => s.party);
      const seatedCount = taken.filter((s: any) => s.key !== 'held').length;
      const heldCount = taken.length - seatedCount;
      const free = seats.length - taken.length;
      const amount = parties.reduce((a, p) => a + (p.amount || 0), 0);
      const opened = parties.filter(p => p.status !== 'held').map(p => new Date(p.openedat).getTime()).filter(x => !isNaN(x));
      const minutes = opened.length ? Math.max(0, Math.floor((now - Math.min(...opened)) / 60000)) : null;
      const top = URGENCY.find(k => seats.some((s: any) => s.key === k));
      // Floor plan: odd seat count puts the last seat at the side, the rest split top / bottom.
      const side = seats.length >= 3 && seats.length % 2 ? seats.slice(-1) : [];
      const around = seats.slice(0, seats.length - side.length);
      const half = Math.ceil(around.length / 2);
      return {
        ...t, seats, parties, free, amount, minutes, seatedCount, heldCount,
        allSelected: free > 0 && seats.every((s: any) => s.party || this.selected.has(s.seatid)),
        match: !!this.filter && seats.some((s: any) => s.key === this.filter),
        border: top ? `color-mix(in srgb, ${KEYS.find(k => k.id === top)!.colour} 60%, transparent)` : null,
        summary: !taken.length ? 'Free' : [
          seatedCount ? `${seatedCount} of ${seats.length} seated` : '',
          heldCount ? `${heldCount} held` : '',
          seatedCount ? amount.toLocaleString(undefined, { maximumFractionDigits: 2 }) : '',
          minutes !== null ? minutes + ' min' : ''
        ].filter(Boolean).join(' · '),
        top: around.slice(0, half), bottom: around.slice(half), side,
        width: Math.max(2, half) * 46 + 16,
      };
    });
    this.counts = counts;
  }

  setFilter(id: string): void {
    this.filter = this.filter === id ? null : id;
    this.build();
  }

  setView(v: View): void {
    this.view = v;
    try { localStorage.setItem(VIEW_KEY, v); } catch { }
  }

  get freeSeats(): any[] { return this.tables.flatMap(t => t.seats).filter((s: any) => !s.partyid); }
  get otherParties(): any[] { return this.parties.filter(p => p.partyid !== this.pending?.party?.partyid && p.status !== 'billed' && p.status !== 'held'); }
  get selectedNames(): string { return Array.from(this.selected).map(id => this.seatById(id)?.seatname).join(', '); }

  seatById(id: number): any { for (const t of this.tables) { const s = t.seats.find((x: any) => x.seatid === id); if (s) return s; } return null; }
  partyOf(seat: any): any { return seat.partyid ? this.parties.find(p => p.partyid === seat.partyid) : null; }
  keyOf(p: any): string {
    if (!p) return 'free';
    if (p.status === 'held') return 'held';
    return p.status !== 'open' ? 'billing' : (KEYS.some(k => k.id === p.stage) ? p.stage : 'seated');
  }
  partyColour(p: any): string { return KEYS.find(k => k.id === this.keyOf(p))!.colour; }
  stageLabel(p: any): string { return p.status !== 'open' && p.status !== 'held' ? p.status : KEYS.find(k => k.id === this.keyOf(p))!.label; }
  seatTitle(s: any): string {
    const p = s.party;
    if (p?.status === 'held') return `${s.seatname}: held for token ${p.partycode} (${p.customername || 'guest'}). Tap to seat them.`;
    return p ? `${s.seatname}: ${p.partycode}, ${p.people} people, ${this.stageLabel(p).toLowerCase()}. Long-press for move / transfer / release.` : `${s.seatname}: free. Tap to select.`;
  }

  // Tap = select a free seat / open the party; long-press (or right click) on a taken seat = seat actions.
  pressStart(seat: any, ev: PointerEvent): void {
    this.longPressed = false;
    clearTimeout(this.pressTimer);
    if (seat.party?.status === 'held') return;
    if (ev.button === 2 && seat.partyid) { this.longPressed = true; this.seatMenu(seat); return; }
    this.pressTimer = setTimeout(() => {
      if (seat.partyid) { this.longPressed = true; this.seatMenu(seat); }
    }, 550);
  }

  pressCancel(): void { clearTimeout(this.pressTimer); }

  pressEnd(seat: any): void {
    clearTimeout(this.pressTimer);
    if (this.longPressed) return;
    if (seat.party?.status === 'held') {
      if (!this.addTo && !this.selected.size) this.pending = { kind: 'held', seat, party: seat.party };
      return;
    }
    if (seat.partyid) {
      if (this.addTo || this.selected.size) return;
      this.openParty(this.partyOf(seat));
      return;
    }
    if (this.selected.has(seat.seatid)) this.selected.delete(seat.seatid); else this.selected.add(seat.seatid);
    if (!this.selected.size) this.addTo = null;
    this.build();
  }

  private seatMenu(seat: any): void {
    this.pending = { kind: 'menu', seat, party: this.partyOf(seat) };
  }

  wholeTable(t: any): void {
    const free = t.seats.filter((s: any) => !s.partyid);
    const allOn = free.length && free.every((s: any) => this.selected.has(s.seatid));
    free.forEach((s: any) => allOn ? this.selected.delete(s.seatid) : this.selected.add(s.seatid));
    if (!this.selected.size) this.addTo = null;
    this.build();
  }

  clearSelection(): void { this.selected.clear(); this.addTo = null; this.clearCustomer(); this.customers = null; this.build(); }

  // ---- customer of the new party

  // Read once per selection, so customers added on other devices are found.
  loadCustomers(): void {
    if (this.customers) return;
    this.customers = [];
    this.query.getBranchCustomers().subscribe({
      next: (r: any) => {
        this.customers = r?.data || [];
        // Typed before the list arrived.
        if (this.newPhone) this.onPhone(this.newPhone); else this.suggest(this.newName, 'name');
      },
      error: () => { this.customers = null; }
    });
  }

  // "Guest" = saved earlier with a phone number only; the name can still be given.
  private unnamed(c: any): boolean { return !c?.name?.trim() || c.name === 'Guest'; }
  get nameLocked(): boolean { return !!this.customer && !this.unnamed(this.customer); }

  private digits(v: any): string { return String(v ?? '').replace(/\D/g, ''); }

  // Same rule as the API (PhoneMatch): digits only, last 10 when both have that many.
  private samePhone(a: any, b: any): boolean {
    const x = this.digits(a), y = this.digits(b);
    if (x.length < 6 || y.length < 6) return false;
    return x.length >= 10 && y.length >= 10 ? x.slice(-10) === y.slice(-10) : x === y;
  }

  suggest(value: string, by: 'name' | 'phone'): void {
    const text = by === 'name' ? (value || '').trim().toLowerCase() : this.digits(value);
    this.matches = this.customer || text.length < (by === 'name' ? 2 : 3) ? [] : (this.customers || [])
      .filter(c => (by === 'name' ? (c.name || '').toLowerCase() : this.digits(c.contactnumber)).includes(text)).slice(0, 6);
  }

  onPhone(value: string): void {
    // Another number = another customer. A picked customer without a number gets the one typed.
    if (this.customer?.contactnumber && !this.samePhone(this.customer.contactnumber, value)) this.customer = null;
    if (this.customer) return;
    const same = (this.customers || []).filter(c => this.samePhone(c.contactnumber, value));
    if (same.length === 1) this.pickCustomer(same[0]);
    else if (same.length) this.matches = same;
    else this.suggest(value, 'phone');
  }

  pickCustomer(c: any): void {
    this.customer = c;
    if (!this.unnamed(c) || !this.newName.trim()) this.newName = this.unnamed(c) ? '' : c.name;
    this.newPhone = c.contactnumber || '';
    this.matches = [];
  }

  clearCustomer(): void { this.customer = null; this.newName = ''; this.newPhone = ''; this.matches = []; }

  addSeatsMode(party: any): void {
    this.pending = null;
    this.selected.clear();
    this.addTo = party;
    this.build();
    this.alert.showAlert('Add seats', `Tap the free seats to add to ${party.partycode}, then "Add to ${party.partycode}".`);
  }

  newParty(): void {
    if (!this.selected.size || this.busy) return;
    this.busy = true;
    this.dinein.createParty({ seatIds: Array.from(this.selected), customerId: this.customer?.customerid, customerName: this.newName, phone: this.newPhone }).subscribe({
      next: (r: any) => {
        this.busy = false;
        this.clearSelection();
        this.query.clearCustomerCache(); // the order screen's list includes the new customer
        if (r?.data?.partyid) this.router.navigate(['/party', r.data.partyid]);
      },
      error: (e: any) => { this.busy = false; this.fail(e); this.load(); }
    });
  }

  addSeatsToParty(): void {
    if (!this.addTo || this.busy) return;
    this.busy = true;
    this.dinein.addSeats(this.addTo.partyid, Array.from(this.selected)).subscribe({
      next: () => { this.busy = false; this.clearSelection(); this.load(); },
      error: (e: any) => { this.busy = false; this.fail(e); this.load(); }
    });
  }

  move(target: any): void {
    const p = this.pending!;
    this.dinein.moveSeat(p.party.partyid, p.seat.seatid, target.seatid).subscribe({
      next: () => { this.pending = null; this.load(); }, error: (e: any) => this.fail(e)
    });
  }

  transfer(to: any): void {
    const p = this.pending!;
    this.dinein.transferSeat(p.party.partyid, p.seat.seatid, to.partyid).subscribe({
      next: () => { this.pending = null; this.load(); }, error: (e: any) => this.fail(e)
    });
  }

  release(): void {
    const p = this.pending!;
    this.alert.showAlert('Release seat', `Release ${p.seat.seatname} from ${p.party.partycode}? The party keeps its items.`, () => {
      this.dinein.releaseSeat(p.party.partyid, p.seat.seatid).subscribe({
        next: () => { this.pending = null; this.load(); }, error: (e: any) => this.fail(e)
      });
    });
  }

  // Clear party: created by mistake, nothing ordered yet. Frees all its seats.
  clearParty(p: any): void {
    if (!p) return;
    this.alert.showAlert('Clear party', `Clear ${p.partycode}? All its seats are freed.`, () => {
      this.busy = true;
      this.dinein.closeParty(p.partyid).subscribe({
        next: () => { this.busy = false; this.pending = null; this.load(); },
        error: (e: any) => { this.busy = false; this.fail(e); },
      });
    });
  }

  openParty(p: any): void {
    this.pending = null;
    if (p?.status === 'held') { this.pending = { kind: 'held', seat: { seatname: p.partycode }, party: p }; return; }
    if (p) this.router.navigate(['/party', p.partyid]);
  }

  // ---- seats held for a waitlist token

  seatToken(p: any): void {
    if (!p?.tokenid || this.busy) return;
    this.busy = true;
    this.query.seatWaitlistToken(p.tokenid).subscribe({
      next: (r: any) => {
        this.busy = false;
        this.pending = null;
        if (r?.data?.partyid) this.router.navigate(['/party', r.data.partyid]); else this.load();
      },
      error: (e: any) => { this.busy = false; this.fail(e); this.load(); }
    });
  }

  noShow(p: any): void {
    if (!p?.tokenid) return;
    this.alert.showAlert('No-show', `Mark token ${p.partycode} (${p.customername || 'guest'}) as no-show? The seats go to the next token.`, () => {
      this.busy = true;
      this.query.noShowWaitlistToken(p.tokenid).subscribe({
        next: () => { this.busy = false; this.pending = null; this.load(); },
        error: (e: any) => { this.busy = false; this.fail(e); this.load(); }
      });
    });
  }

  openWaitlist(): void {
    this.pending = null;
    this.router.navigate(['/waitlist']);
  }

  // Orders taken before parties: billed on the order screen as before.
  openLegacy(t: any): void {
    this.router.navigate(['/order/' + t.tableid + '/' + t.floorid + '/1/' + t.tablename]);
  }

  private fail(e: any): void {
    this.alert.showAlert('Dine in', e?.error?.message || 'Something went wrong. Try again.');
  }
}
