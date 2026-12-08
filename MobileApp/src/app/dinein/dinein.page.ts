import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { DecimalPipe, NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  IonContent, IonHeader, IonIcon, IonRefresher, IonRefresherContent, IonTitle, IonToolbar, IonButtons,
} from '@ionic/angular/standalone';
import { addIcons } from 'ionicons';
import { peopleOutline, refreshOutline, gridOutline, timeOutline } from 'ionicons/icons';
import { debounceTime, forkJoin, merge } from 'rxjs';
import { QueryService } from '../core/services/query.service';
import { LiveHubService } from '../core/services/live-hub.service';
import { AuthService } from '../core/services/auth.service';
import { UiService } from '../core/services/ui.service';
import { samePhone } from '../order/bill-math';
import { apiError } from '../core/guards/auth-interceptor.service';

// Same four looks as the web Dine in screen: Available (white), Order in Kitchen (red),
// Ready for bill (green), Merged (red). Keep both in step.
type TileKind = 'free' | 'kitchen' | 'billed' | 'merged';

interface Tile {
  t: any;
  kind: TileKind;
  label: string;
  sub: string;
}

// Seat states in the order they happen; same as the web seat board. "billing" = bill printed.
const SEAT_KEYS = [
  { id: 'free', label: 'Free', colour: '' },
  { id: 'held', label: 'Held', colour: 'var(--seat-held)' },
  { id: 'seated', label: 'Seated', colour: 'var(--seat-seated)' },
  { id: 'ordered', label: 'Ordered', colour: 'var(--seat-ordered)' },
  { id: 'ready', label: 'Ready', colour: 'var(--seat-ready)' },
  { id: 'served', label: 'Served', colour: 'var(--seat-served)' },
  { id: 'billing', label: 'Billing', colour: 'var(--ion-color-danger)' },
];
// The table border takes the most urgent state of its seats.
const SEAT_URGENCY = ['billing', 'ready', 'ordered', 'held', 'served', 'seated'];
const SEAT_VIEW_KEY = 'seatBoardView';

function readView(): 'cards' | 'plan' {
  try { return localStorage.getItem(SEAT_VIEW_KEY) === 'plan' ? 'plan' : 'cards'; } catch { return 'cards'; }
}

@Component({
  selector: 'app-dinein',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IonHeader, IonToolbar, IonTitle, IonButtons, IonContent, IonIcon, IonRefresher, IonRefresherContent, DecimalPipe, NgTemplateOutlet, FormsModule],
  templateUrl: './dinein.page.html',
  styleUrls: ['./dinein.page.scss'],
})
export class DineinPage {
  private query = inject(QueryService);
  private hub = inject(LiveHubService);
  private router = inject(Router);
  private ui = inject(UiService);
  readonly auth = inject(AuthService);
  readonly liveStatus = this.hub.status;

  readonly floors = signal<any[]>([]);
  readonly tables = signal<any[]>([]);
  readonly loading = signal(true);
  readonly floorId = signal<number | null>(null);

  // ---- dine-in seat flow (API SeatOrderingSettings:Enabled): seats + parties instead of table tiles.
  readonly seatMode = signal(false);
  readonly seatTables = signal<any[]>([]);
  readonly parties = signal<any[]>([]);
  /** Free seats tapped for a new party (or to add to addTo). */
  readonly selected = signal<number[]>([]);
  readonly addTo = signal<any>(null);
  /** Seat action sheet: menu / move / transfer. */
  readonly sheet = signal<{ kind: 'menu' | 'move' | 'transfer' | 'held'; seat: any; party: any } | null>(null);
  readonly busy = signal(false);
  private pressTimer: any = null;
  private longPressed = false;

  readonly seatTablesOfFloor = computed(() => {
    const f = this.floorId();
    return this.seatTables().filter(t => f == null || t.floorid === f);
  });
  readonly freeSeats = computed(() => this.seatTables().flatMap(t => t.seats).filter((s: any) => !s.partyid));
  readonly selectedNames = computed(() => this.selected().map(id => this.seatById(id)?.seatname).join(', '));

  readonly tiles = computed<Tile[]>(() => this.tables().map(t => DineinPage.tile(t)));
  readonly visible = computed(() => {
    const f = this.floorId();
    return this.tiles().filter(x => f == null || x.t.floorid === f);
  });
  readonly counts = computed(() => {
    const c = { free: 0, kitchen: 0, billed: 0, merged: 0 };
    for (const x of this.visible()) c[x.kind]++;
    return c;
  });

  constructor() {
    addIcons({ peopleOutline, refreshOutline, gridOutline, timeOutline });
    const snap = this.query.tablesSnapshot;
    if (snap) {
      this.floors.set(snap.floors);
      this.tables.set(snap.tables);
      this.pickFloor();
      this.loading.set(false);
    }
    // Live: any order, bill, table or token change in the branch reloads the board.
    merge(
      this.hub.on('OrderUpdated'), this.hub.on('OrderSettled'), this.hub.on('TableStatus'),
      this.hub.on('WaitlistChanged'), this.hub.on('SeatingChanged'), this.hub.resync$,
    ).pipe(debounceTime(400), takeUntilDestroyed(inject(DestroyRef))).subscribe(() => this.load());
  }

  ionViewWillEnter(): void {
    this.load();
  }

  load(done?: () => void): void {
    // Seat flow on in the API: the seat board; otherwise the table tiles as before.
    this.query.dineinSettings().subscribe({
      next: (r: any) => {
        const on = r?.data?.enabled !== false;
        this.seatMode.set(on);
        on ? this.loadSeats(done) : this.loadTables(done);
      },
      error: () => this.loadTables(done),
    });
  }

  private loadSeats(done?: () => void): void {
    this.query.dineinBoard().subscribe({
      next: (r: any) => {
        const d = r?.data || {};
        this.floors.set(d.floors || []);
        this.seatTables.set(d.tables || []);
        this.parties.set(d.parties || []);
        // Seats taken meanwhile drop out of the selection.
        this.selected.set(this.selected().filter(id => !this.seatById(id)?.partyid));
        this.pickFloor();
        this.loading.set(false);
        done?.();
      },
      error: err => {
        this.loading.set(false);
        done?.();
        this.ui.toast(apiError(err, 'Could not load the seats'), 'error');
      },
    });
  }

  private loadTables(done?: () => void): void {
    forkJoin({ floors: this.query.getActiveFloors(), tables: this.query.getActiveTables() }).subscribe({
      next: res => {
        this.floors.set(res.floors?.data || []);
        this.tables.set(res.tables?.data || []);
        this.query.tablesSnapshot = { floors: this.floors(), tables: this.tables() };
        this.pickFloor();
        this.loading.set(false);
        done?.();
      },
      error: err => {
        this.loading.set(false);
        done?.();
        if (!this.tables().length) this.ui.toast(apiError(err, 'Could not load tables'), 'error');
      },
    });
  }

  // Refresh button in the top bar (same as pull-to-refresh).
  reload(): void {
    this.ui.tap();
    this.query.clearCache();
    this.load();
  }

  refresh(ev: any): void {
    this.query.clearCache();
    this.load(() => ev.target.complete());
  }

  private pickFloor(): void {
    const fl = this.floors();
    if (this.floorId() != null && !fl.some(f => f.floorid === this.floorId())) this.floorId.set(null);
    if (this.floorId() == null && fl.length) this.floorId.set(fl[0].floorid);
  }

  floorCount(floorId: number): number {
    if (this.seatMode()) return this.parties().filter(p => this.seatTables().some(t => t.floorid === floorId && (p.tableids || []).includes(t.tableid))).length;
    return this.tables().filter(t => t.floorid === floorId && !!t.orderStatus).length;
  }

  // ---------------- seat board
  seatById(id: number): any {
    for (const t of this.seatTables()) { const s = t.seats.find((x: any) => x.seatid === id); if (s) return s; }
    return null;
  }
  partyOf(seat: any): any { return seat?.partyid ? this.parties().find(p => p.partyid === seat.partyid) : null; }
  partiesOn(t: any): any[] { return this.parties().filter(p => (p.tableids || []).includes(t.tableid)); }
  isSelected(seat: any): boolean { return this.selected().includes(seat.seatid); }
  keyOf(p: any): string {
    if (!p) return 'free';
    if (p.status === 'held') return 'held';
    return p.status !== 'open' ? 'billing' : (SEAT_KEYS.some(k => k.id === p.stage) ? p.stage : 'seated');
  }
  partyColour(p: any): string { return SEAT_KEYS.find(k => k.id === this.keyOf(p))!.colour; }
  stageLabel(p: any): string { return p.status !== 'open' && p.status !== 'held' ? p.status : SEAT_KEYS.find(k => k.id === this.keyOf(p))!.label; }

  readonly seatKeys = SEAT_KEYS;
  readonly seatFilter = signal<string | null>(null);
  readonly seatView = signal<'cards' | 'plan'>(readView());
  /** Moves once a minute for the "38 min" text only; no server call. */
  private readonly now = signal(Date.now());
  private readonly clock = (() => {
    const id = setInterval(() => this.now.set(Date.now()), 60000);
    inject(DestroyRef).onDestroy(() => clearInterval(id));
    return id;
  })();

  setSeatFilter(id: string): void { this.seatFilter.set(this.seatFilter() === id ? null : id); }
  setSeatView(v: 'cards' | 'plan'): void {
    this.seatView.set(v);
    try { localStorage.setItem(SEAT_VIEW_KEY, v); } catch { }
  }

  /** Tables of the floor with each seat's state, the summary line and the floor-plan split. */
  readonly seatCards = computed(() => {
    const now = this.now(), filter = this.seatFilter(), sel = this.selected();
    return this.seatTablesOfFloor().map(t => {
      const seats = t.seats.map((s: any) => {
        const party = this.partyOf(s);
        return { ...s, party, key: this.keyOf(party), colour: party ? this.partyColour(party) : null };
      });
      const parties = this.partiesOn(t);
      const taken = seats.filter((s: any) => s.party).length;
      const seatedCount = seats.filter((s: any) => s.party && s.key !== 'held').length;
      const heldCount = taken - seatedCount;
      const free = seats.length - taken;
      const amount = parties.reduce((acc, p) => acc + (p.amount || 0), 0);
      const opened = parties.filter(p => p.status !== 'held').map(p => new Date(p.openedat).getTime()).filter(x => !isNaN(x));
      const minutes = opened.length ? Math.max(0, Math.floor((now - Math.min(...opened)) / 60000)) : null;
      const urgent = SEAT_URGENCY.find(k => seats.some((s: any) => s.key === k));
      const side = seats.length >= 3 && seats.length % 2 ? seats.slice(-1) : [];
      const around = seats.slice(0, seats.length - side.length);
      const half = Math.ceil(around.length / 2);
      return {
        ...t, seats, parties, free, amount, minutes, seatedCount, heldCount,
        allSelected: free > 0 && seats.every((s: any) => s.party || sel.includes(s.seatid)),
        match: !!filter && seats.some((s: any) => s.key === filter),
        border: urgent ? `color-mix(in srgb, ${SEAT_KEYS.find(k => k.id === urgent)!.colour} 60%, transparent)` : null,
        summary: !taken ? 'Free' : [
          seatedCount ? `${seatedCount} of ${seats.length} seated` : '',
          heldCount ? `${heldCount} held` : '',
          seatedCount ? '₹' + amount.toLocaleString('en-IN', { maximumFractionDigits: 2 }) : '',
          minutes !== null ? minutes + ' min' : '',
        ].filter(Boolean).join(' · '),
        top: around.slice(0, half), bottom: around.slice(half), side,
        width: Math.max(2, half) * 46 + 12,
      };
    });
  });
  readonly seatCounts = computed(() => {
    const c: Record<string, number> = {};
    for (const t of this.seatCards()) for (const s of t.seats) c[s.key] = (c[s.key] || 0) + 1;
    return c;
  });

  // Tap = select a free seat / open the party; press and hold a taken seat = move / transfer / release.
  pressStart(seat: any): void {
    this.longPressed = false;
    clearTimeout(this.pressTimer);
    if (this.partyOf(seat)?.status === 'held') return;
    this.pressTimer = setTimeout(() => {
      if (seat.partyid) {
        this.longPressed = true;
        this.ui.tap();
        this.sheet.set({ kind: 'menu', seat, party: this.partyOf(seat) });
      }
    }, 550);
  }

  pressCancel(): void { clearTimeout(this.pressTimer); }

  pressEnd(seat: any): void {
    clearTimeout(this.pressTimer);
    if (this.longPressed) return;
    this.ui.tap();
    if (seat.partyid) {
      if (!this.selected().length && !this.addTo()) this.openParty(this.partyOf(seat));
      return;
    }
    const sel = this.selected();
    this.selected.set(sel.includes(seat.seatid) ? sel.filter(x => x !== seat.seatid) : [...sel, seat.seatid]);
    if (!this.selected().length) this.addTo.set(null);
  }

  wholeTable(t: any): void {
    this.ui.tap();
    const free = t.seats.filter((s: any) => !s.partyid).map((s: any) => s.seatid);
    const sel = this.selected();
    const allOn = free.length && free.every((id: number) => sel.includes(id));
    this.selected.set(allOn ? sel.filter(id => !free.includes(id)) : [...new Set([...sel, ...free])]);
  }

  clearSelection(): void { this.selected.set([]); this.addTo.set(null); this.clearCustomer(); this.customers = null; }

  // ---------------- customer of the new party (same rules as the web seat board)
  newName = '';
  newPhone = '';
  /** Existing customer picked for the new party (null = new customer or none). */
  readonly customer = signal<any>(null);
  readonly matches = signal<any[]>([]);
  readonly nameLocked = computed(() => !!this.customer() && !this.unnamed(this.customer()));
  private customers: any[] | null = null;

  /** Read once per selection, so customers added on other devices are found. */
  loadCustomers(): void {
    if (this.customers) return;
    this.customers = [];
    this.query.getCustomers().subscribe({
      next: (r: any) => {
        this.customers = r?.data || [];
        // Typed before the list arrived.
        if (this.newPhone) this.onPhone(this.newPhone); else this.suggest(this.newName, 'name');
      },
      error: () => { this.customers = null; },
    });
  }

  /** "Guest" = saved earlier with a phone number only; the name can still be given. */
  private unnamed(c: any): boolean { return !c?.name?.trim() || c.name === 'Guest'; }
  private digits(v: any): string { return String(v ?? '').replace(/\D/g, ''); }

  suggest(value: string, by: 'name' | 'phone'): void {
    const text = by === 'name' ? (value || '').trim().toLowerCase() : this.digits(value);
    this.matches.set(this.customer() || text.length < (by === 'name' ? 2 : 3) ? [] : (this.customers || [])
      .filter(c => (by === 'name' ? (c.name || '').toLowerCase() : this.digits(c.contactnumber)).includes(text)).slice(0, 6));
  }

  onPhone(value: string): void {
    // Another number = another customer. A picked customer without a number gets the one typed.
    const picked = this.customer();
    if (picked?.contactnumber && !samePhone(picked.contactnumber, value)) this.customer.set(null);
    if (this.customer()) return;
    const same = (this.customers || []).filter(c => samePhone(c.contactnumber, value));
    if (same.length === 1) this.pickCustomer(same[0]);
    else if (same.length) this.matches.set(same);
    else this.suggest(value, 'phone');
  }

  pickCustomer(c: any): void {
    this.customer.set(c);
    if (!this.unnamed(c) || !this.newName.trim()) this.newName = this.unnamed(c) ? '' : c.name;
    this.newPhone = c.contactnumber || '';
    this.matches.set([]);
  }

  clearCustomer(): void { this.customer.set(null); this.newName = ''; this.newPhone = ''; this.matches.set([]); }

  newParty(): void {
    if (!this.selected().length || this.busy()) return;
    this.busy.set(true);
    this.query.createParty(this.selected(), this.newName, this.newPhone, this.customer()?.customerid).subscribe({
      next: (r: any) => {
        this.busy.set(false);
        this.clearSelection();
        if (r?.data?.partyid) this.router.navigate(['/party', r.data.partyid]);
      },
      error: err => { this.busy.set(false); this.ui.toast(apiError(err, 'Could not seat the party'), 'error'); this.load(); },
    });
  }

  addSeatsMode(p: any): void {
    this.sheet.set(null);
    this.selected.set([]);
    this.addTo.set(p);
    this.ui.toast(`Tap the free seats for ${p.partycode}, then "Add to ${p.partycode}"`, 'info', 3000);
  }

  addSeatsToParty(): void {
    const p = this.addTo();
    if (!p || this.busy()) return;
    this.busy.set(true);
    this.query.addSeats(p.partyid, this.selected()).subscribe({
      next: () => { this.busy.set(false); this.clearSelection(); this.load(); },
      error: err => { this.busy.set(false); this.ui.toast(apiError(err, 'Could not add the seats'), 'error'); this.load(); },
    });
  }

  extraChair(t: any): void {
    this.query.addTempSeat(t.tableid).subscribe({
      next: () => this.load(),
      error: err => this.ui.toast(apiError(err, 'Could not add a chair'), 'error'),
    });
  }

  moveTo(target: any): void {
    const s = this.sheet();
    if (!s) return;
    this.query.moveSeat(s.party.partyid, s.seat.seatid, target.seatid).subscribe({
      next: () => { this.sheet.set(null); this.load(); },
      error: err => this.ui.toast(apiError(err, 'Could not move the seat'), 'error'),
    });
  }

  transferTo(p: any): void {
    const s = this.sheet();
    if (!s) return;
    this.query.transferSeat(s.party.partyid, s.seat.seatid, p.partyid).subscribe({
      next: () => { this.sheet.set(null); this.load(); },
      error: err => this.ui.toast(apiError(err, 'Could not transfer the seat'), 'error'),
    });
  }

  otherParties(): any[] {
    const s = this.sheet();
    return this.parties().filter(p => p.partyid !== s?.party?.partyid && p.status !== 'billed' && p.status !== 'held');
  }

  async release(): Promise<void> {
    const s = this.sheet();
    if (!s) return;
    if (!(await this.ui.confirm('Release seat', `Release ${s.seat.seatname} from ${s.party.partycode}? The party keeps its items.`, 'Release', true))) return;
    this.query.releaseSeat(s.party.partyid, s.seat.seatid).subscribe({
      next: () => { this.sheet.set(null); this.load(); },
      error: err => this.ui.toast(apiError(err, 'Could not release the seat'), 'error'),
    });
  }

  // Clear party: created by mistake, nothing ordered yet (until the first KOT). Frees all its seats.
  async clearParty(p: any): Promise<void> {
    if (!p || this.busy()) return;
    if (!(await this.ui.confirm('Clear party', `Clear ${p.partycode}? All its seats are freed.`, 'Clear', true))) return;
    this.busy.set(true);
    this.query.closeParty(p.partyid).subscribe({
      next: () => {
        this.busy.set(false);
        this.sheet.set(null);
        try { localStorage.removeItem(`draft:party:${p.partyid}`); } catch { }
        this.ui.toast(`${p.partycode} cleared`, 'success');
        this.load();
      },
      error: err => { this.busy.set(false); this.ui.toast(apiError(err, 'Could not clear the party'), 'error'); this.load(); },
    });
  }

  openParty(p: any): void {
    // Seats held for a waitlist token: seat the guests or mark no-show.
    if (p?.status === 'held') { this.sheet.set({ kind: 'held', seat: null, party: p }); return; }
    this.sheet.set(null);
    if (p) this.router.navigate(['/party', p.partyid]);
  }

  seatToken(p: any): void {
    if (!p?.tokenid || this.busy()) return;
    this.busy.set(true);
    this.query.seatToken(p.tokenid, null).subscribe({
      next: (r: any) => {
        this.busy.set(false);
        this.sheet.set(null);
        this.ui.toast(r?.message || 'Seated', 'success');
        if (r?.data?.partyid) this.router.navigate(['/party', r.data.partyid]); else this.load();
      },
      error: err => { this.busy.set(false); this.ui.toast(apiError(err, 'Could not seat the token'), 'error'); this.load(); },
    });
  }

  async noShowToken(p: any): Promise<void> {
    if (!p?.tokenid) return;
    if (!(await this.ui.confirm('No-show', `${p.partycode} (${p.customername || 'guest'}) did not come. The seats go to the next token.`, 'No-show', true))) return;
    this.query.noShowToken(p.tokenid).subscribe({
      next: () => { this.sheet.set(null); this.load(); },
      error: err => this.ui.toast(apiError(err, 'Could not update the token'), 'error'),
    });
  }

  /** Orders taken before parties: billed on the table order screen as before. */
  openLegacy(t: any): void {
    this.router.navigate(['/order', t.tableid, t.floorid, 1, t.tablename]);
  }

  open(x: Tile): void {
    this.ui.tap();
    const t = x.t;
    const main = t.mergedinto ? this.tables().find(m => m.tableid === t.mergedinto) : null;
    const target = main || t;
    this.router.navigate(['/order', target.tableid, target.floorid, 1, target.tablename]);
  }

  // Same rules and wording as the web Dine in tiles (UI dinein.component.ts).
  static tile(t: any): Tile {
    if (t.mergedinto) return { t, kind: 'merged', label: 'Merged', sub: 'with ' + (t.mergedintoname || '') };
    const sub = t.seatedToken ? `Occupied by ${t.seatedToken}${t.seatedName ? ' · ' + t.seatedName : ''}`
      : t.tablestate === 'Reserved' && t.tokencode ? `Reserved for ${t.tokencode}` : '';
    if (t.orderStatus === 'submitted') return { t, kind: 'kitchen', label: 'Order in Kitchen', sub };
    if (t.orderStatus === 'printed') return { t, kind: 'billed', label: 'Ready for bill', sub };
    return { t, kind: 'free', label: 'Available', sub };
  }
}
