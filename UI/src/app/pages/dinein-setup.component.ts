import { Component, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { DineinService } from '@appservices/dinein.service';
import { QueryService } from '@appservices/query.service';
import { AuthService } from '@appservices/auth.service';
import { AlertService } from '@appservices/alert.service';
import { BsModalService } from 'ngx-bootstrap/modal';

// Dine-in masters: captain-table assignment (stays until changed), cancel reasons, manager approval PINs.
// Seats are not edited here: they follow the table's capacity (Master > Tables).
@Component({
  selector: 'app-dinein-setup',
  standalone: true,
  imports: [CommonModule, FormsModule],
  providers: [BsModalService, AlertService],
  template: `
  <div class="ds-wrap">
    <div class="ds-tabs">
      <button type="button" [class.on]="tab === 'captains'" (click)="tab = 'captains'">Captain tables</button>
      <button type="button" [class.on]="tab === 'reasons'" (click)="tab = 'reasons'">Cancel reasons</button>
      <button type="button" [class.on]="tab === 'pin'" (click)="tab = 'pin'">Manager PIN</button>
    </div>

    @if (tab === 'captains') {
      <div class="ds-card">
        <p class="muted">Tick tables, choose the captain and save. Each table has one captain until it is changed. Captains see only their own tables; managers and admins see all.</p>
        <div class="ds-row">
          <select class="form-select" [(ngModel)]="captainId">
            <option [ngValue]="0">No captain (remove)</option>
            @for (c of captains; track c.userid) { <option [ngValue]="c.userid">{{ c.username }}</option> }
          </select>
          <input class="form-control" placeholder="Shift (optional)" [(ngModel)]="shift" maxlength="50" />
          <button type="button" class="btn btn-primary" [disabled]="!pickedTables.size" (click)="assign()">Save for {{ pickedTables.size }} table(s)</button>
        </div>
        <div class="ds-tables">
          @for (t of tables; track t.tableid) {
            <label class="ds-table" [class.on]="pickedTables.has(t.tableid)">
              <input type="checkbox" [checked]="pickedTables.has(t.tableid)" (change)="toggleTable(t.tableid)" />
              <b>{{ t.tablename }}</b>
              <span class="muted">{{ captainOf(t.tableid) || 'No captain' }}</span>
            </label>
          }
        </div>
      </div>
    }

    @if (tab === 'reasons') {
      <div class="ds-card">
        <div class="ds-row">
          <input class="form-control" placeholder="New reason" [(ngModel)]="newReason" maxlength="100" (keyup.enter)="addReason()" />
          <button type="button" class="btn btn-primary" (click)="addReason()">Add</button>
        </div>
        <table class="table ds-table-list">
          <thead><tr><th>Reason</th><th>Order</th><th>Active</th><th></th></tr></thead>
          <tbody>
            @for (r of reasons; track r.cancelreasonid) {
              <tr>
                <td><input class="form-control form-control-sm" [(ngModel)]="r.reasonname" maxlength="100" /></td>
                <td><input class="form-control form-control-sm ds-num" type="number" [(ngModel)]="r.sortorder" /></td>
                <td><input type="checkbox" [(ngModel)]="r.active" /></td>
                <td><button type="button" class="btn btn-outline-primary btn-sm" (click)="saveReason(r)">Save</button></td>
              </tr>
            }
          </tbody>
        </table>
      </div>
    }

    @if (tab === 'pin') {
      <div class="ds-card">
        <p class="muted">A manager's PIN approves item cancels after the KOT and payment-mode changes. 4 to 8 digits, stored one-way hashed.</p>
        <div class="ds-row">
          @if (isAdmin) {
            <select class="form-select" [(ngModel)]="pinUserId">
              @for (u of managers; track u.userid) { <option [ngValue]="u.userid">{{ u.username }} ({{ u.role }})</option> }
            </select>
          } @else { <span>Your PIN</span> }
          <input class="form-control" type="password" inputmode="numeric" autocomplete="new-password" maxlength="8" placeholder="New PIN" [(ngModel)]="pin" />
          <input class="form-control" type="password" inputmode="numeric" autocomplete="new-password" maxlength="8" placeholder="Repeat PIN" [(ngModel)]="pin2" />
          <button type="button" class="btn btn-primary" (click)="savePin()">Set PIN</button>
        </div>
      </div>
    }
  </div>
  `,
  styles: `
    .ds-wrap{ padding:12px 16px 24px; color:var(--rp-text); }
    .muted{ color:var(--rp-text-muted); font-size:var(--rp-fs-sm); }
    .ds-tabs{ display:flex; flex-wrap:wrap; gap:6px; margin-bottom:12px; }
    .ds-tabs button{ border:1px solid var(--rp-border); background:var(--rp-surface); color:var(--rp-text); border-radius:var(--rp-radius-pill); padding:6px 14px; font-weight:600; }
    .ds-tabs button.on{ background:var(--rp-primary); color:var(--rp-on-primary); border-color:var(--rp-primary); }
    .ds-card{ background:var(--rp-surface); border:1px solid var(--rp-border); border-radius:var(--rp-radius-lg); padding:14px; }
    .ds-row{ display:flex; flex-wrap:wrap; gap:8px; align-items:center; margin-bottom:12px; }
    .ds-row .form-select, .ds-row .form-control{ width:auto; min-width:160px; }
    .ds-tables{ display:grid; grid-template-columns:repeat(auto-fill, minmax(160px, 1fr)); gap:8px; }
    .ds-table{ display:flex; flex-direction:column; gap:2px; border:1px solid var(--rp-border); border-radius:var(--rp-radius); padding:8px 10px; cursor:pointer; margin:0; }
    .ds-table.on{ outline:2px solid var(--rp-primary); }
    .ds-table-list{ color:var(--rp-text); }
    .ds-num{ width:80px; }
  `
})
export class DineinSetupComponent implements OnInit {
  tab: 'captains' | 'reasons' | 'pin' = 'captains';
  captains: any[] = [];
  assignments: any[] = [];
  tables: any[] = [];
  pickedTables = new Set<number>();
  captainId = 0;
  shift = '';
  reasons: any[] = [];
  newReason = '';
  managers: any[] = [];
  pinUserId: number | null = null;
  pin = '';
  pin2 = '';
  isAdmin = false;

  constructor(private dinein: DineinService, private query: QueryService, private auth: AuthService, private alert: AlertService) {}

  ngOnInit(): void {
    this.isAdmin = this.auth.hasAnyRole(['Admin', 'SuperAdmin']);
    this.loadCaptains();
    this.loadReasons();
    if (this.isAdmin) {
      this.query.getUserList().subscribe({
        next: (r: any) => {
          this.managers = (r?.data || []).filter((u: any) => ['Manager', 'Admin', 'SuperAdmin'].includes(u.role));
          this.pinUserId = this.managers[0]?.userid ?? null;
        }
      });
    }
  }

  loadCaptains(): void {
    this.dinein.captainTables().subscribe({
      next: (r: any) => { this.captains = r?.data?.captains || []; this.assignments = r?.data?.assignments || []; }
    });
    this.dinein.board(true).subscribe({ next: (r: any) => this.tables = r?.data?.tables || [] });
  }

  captainOf(tableId: number): string {
    const a = this.assignments.find(x => x.tableid === tableId);
    if (!a) return '';
    return (this.captains.find(c => c.userid === a.userid)?.username || 'User ' + a.userid) + (a.shift ? ' · ' + a.shift : '');
  }

  toggleTable(id: number): void { this.pickedTables.has(id) ? this.pickedTables.delete(id) : this.pickedTables.add(id); }

  assign(): void {
    this.dinein.assignTables({ userId: this.captainId, tableIds: Array.from(this.pickedTables), shift: this.shift }).subscribe({
      next: (r: any) => { this.pickedTables.clear(); this.loadCaptains(); this.alert.showAlert('Captain tables', r?.message || 'Saved'); },
      error: (e: any) => this.fail(e)
    });
  }

  loadReasons(): void { this.dinein.cancelReasons(true).subscribe({ next: (r: any) => this.reasons = r?.data || [] }); }

  addReason(): void {
    if (!this.newReason.trim()) return;
    this.dinein.saveCancelReason({ cancelreasonid: 0, reasonname: this.newReason.trim(), active: true, sortorder: this.reasons.length + 1 }).subscribe({
      next: () => { this.newReason = ''; this.loadReasons(); }, error: (e: any) => this.fail(e)
    });
  }

  saveReason(r: any): void {
    this.dinein.saveCancelReason(r).subscribe({ next: () => this.loadReasons(), error: (e: any) => this.fail(e) });
  }

  savePin(): void {
    if (this.pin !== this.pin2) { this.alert.showAlert('Manager PIN', 'The two PINs are not the same'); return; }
    const userId = this.isAdmin ? (this.pinUserId || 0) : 0;
    this.dinein.setPin(userId, this.pin).subscribe({
      next: (r: any) => { this.pin = ''; this.pin2 = ''; this.alert.showAlert('Manager PIN', r?.message || 'Saved'); },
      error: (e: any) => this.fail(e)
    });
  }

  private fail(e: any): void { this.alert.showAlert('Dine-in setup', e?.error?.message || 'Something went wrong. Try again.'); }
}
