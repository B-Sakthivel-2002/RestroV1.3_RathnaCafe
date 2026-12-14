import { Component, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { DineinService } from '@appservices/dinein.service';
import { QueryService } from '@appservices/query.service';
import { AlertService } from '@appservices/alert.service';
import { BsModalService } from 'ngx-bootstrap/modal';

// Cancelled items (never deleted): party, table, seat, item, qty, ordered at, cancelled at, by, approved by,
// reason, kitchen status at the cancel, bill time. Filter by date, captain, item, reason.
// Second tab: payment mode changes (old -> new, who, approver, when).
@Component({
  selector: 'app-cancellation-report',
  standalone: true,
  imports: [CommonModule, FormsModule],
  providers: [BsModalService, AlertService],
  template: `
  <div class="cr-wrap">
    <div class="cr-tabs">
      <button type="button" [class.on]="tab === 'cancel'" (click)="tab = 'cancel'; load()">Cancelled items</button>
      <button type="button" [class.on]="tab === 'mode'" (click)="tab = 'mode'; load()">Payment mode changes</button>
    </div>
    <div class="cr-filters">
      <label>From <input type="date" class="form-control" [(ngModel)]="fromDate" /></label>
      <label>To <input type="date" class="form-control" [(ngModel)]="toDate" /></label>
      @if (tab === 'cancel') {
        <label>Captain
          <select class="form-select" [(ngModel)]="captainId">
            <option [ngValue]="0">All</option>
            @for (c of captains; track c.userid) { <option [ngValue]="c.userid">{{ c.username }}</option> }
          </select>
        </label>
        <label>Item
          <select class="form-select" [(ngModel)]="itemId">
            <option [ngValue]="0">All</option>
            @for (i of items; track i.itemid) { <option [ngValue]="i.itemid">{{ i.name }}</option> }
          </select>
        </label>
        <label>Reason
          <select class="form-select" [(ngModel)]="reasonId">
            <option [ngValue]="0">All</option>
            @for (r of reasons; track r.cancelreasonid) { <option [ngValue]="r.cancelreasonid">{{ r.reasonname }}</option> }
          </select>
        </label>
      }
      <button type="button" class="btn btn-primary" (click)="load()">Show</button>
    </div>

    @if (tab === 'cancel') {
      @if (summary) {
        <p class="cr-sum">{{ summary.lines }} line(s) · qty {{ summary.qty }} · amount {{ summary.amount | number:'1.2-2' }} · wastage {{ summary.wastageAmount | number:'1.2-2' }}</p>
      }
      <div class="cr-scroll">
        <table class="table cr-table">
          <thead><tr>
            <th>Order No</th><th>Party</th><th>Table</th><th>Seat</th><th>Item</th><th class="r">Qty</th><th class="r">Amount</th><th>Ordered at</th>
            <th>Cancelled at</th><th>Cancelled by</th><th>Approved by</th><th>Captain</th><th>Reason</th><th>Kitchen status</th><th>Bill No</th><th>Bill time</th><th>Type</th>
          </tr></thead>
          <tbody>
            @for (r of rows; track r.orderdetailid) {
              <tr [class.waste]="r.wastage">
                <td>{{ r.ordernumber || '-' }}</td><td>{{ r.party || '-' }}</td><td>{{ r.table || '-' }}</td><td>{{ r.seat || '-' }}</td><td>{{ r.item }}</td>
                <td class="r">{{ r.qty }}</td><td class="r">{{ r.amount | number:'1.2-2' }}</td>
                <td>{{ r.orderedat | date:'dd/MM hh:mm a' }}</td><td>{{ r.cancelledat ? (r.cancelledat | date:'dd/MM hh:mm a') : '-' }}</td>
                <td>{{ r.cancelledby || '-' }}</td><td>{{ r.approvedby || '-' }}</td><td>{{ r.captain || '-' }}</td>
                <td>
                  @if (r.wholeorder) { <span class="cr-whole">Whole order</span> } @else { {{ r.reason || '-' }} }
                  @if (r.cancelnote) { <div class="muted">{{ r.cancelnote }}</div> }
                </td>
                <td>{{ kitchenLabel(r) }}</td>
                <td>{{ r.billnumber || '-' }}</td>
                <td>{{ r.billtime ? (r.billtime | date:'dd/MM hh:mm a') : '-' }}</td>
                <td>{{ r.ordertype }}</td>
              </tr>
            } @empty { <tr><td colspan="17" class="muted">No cancelled items.</td></tr> }
          </tbody>
        </table>
      </div>
    } @else {
      <table class="table cr-table">
        <thead><tr><th>When</th><th>Bill</th><th class="r">Amount</th><th>Old mode</th><th>New mode</th><th>By</th><th>Approved by</th><th>Why</th></tr></thead>
        <tbody>
          @for (m of modeRows; track $index) {
            <tr><td>{{ m.createdat | date:'dd/MM hh:mm a' }}</td><td>{{ m.billnumber }}</td><td class="r">{{ m.amount | number:'1.2-2' }}</td>
              <td>{{ m.oldvalue }}</td><td>{{ m.newvalue }}</td><td>{{ m.user }}</td><td>{{ m.approvedby || '-' }}</td><td>{{ m.notes }}</td></tr>
          } @empty { <tr><td colspan="8" class="muted">No payment mode changes.</td></tr> }
        </tbody>
      </table>
    }
  </div>
  `,
  styles: `
    .cr-wrap{ padding:12px 16px 24px; color:var(--rp-text); }
    .muted{ color:var(--rp-text-muted); }
    .cr-tabs{ display:flex; gap:6px; margin-bottom:12px; flex-wrap:wrap; }
    .cr-tabs button{ border:1px solid var(--rp-border); background:var(--rp-surface); color:var(--rp-text); border-radius:var(--rp-radius-pill); padding:6px 14px; font-weight:600; }
    .cr-tabs button.on{ background:var(--rp-primary); color:var(--rp-on-primary); border-color:var(--rp-primary); }
    .cr-filters{ display:flex; flex-wrap:wrap; gap:10px; align-items:flex-end; margin-bottom:10px; }
    .cr-filters label{ font-size:var(--rp-fs-sm); font-weight:600; display:flex; flex-direction:column; gap:4px; }
    .cr-sum{ font-size:var(--rp-fs-sm); font-weight:600; }
    .cr-scroll{ overflow-x:auto; }
    .cr-table{ color:var(--rp-text); font-size:var(--rp-fs-sm); white-space:nowrap; }
    .cr-table .r{ text-align:right; }
    .cr-table tr.waste td{ color:var(--rp-danger); }
    .cr-whole{ display:inline-block; padding:1px 8px; border-radius:var(--rp-radius-pill); background:var(--rp-danger-soft); color:var(--rp-danger-ink); font-weight:600; }
  `
})
export class CancellationReportComponent implements OnInit {
  tab: 'cancel' | 'mode' = 'cancel';
  fromDate = this.today();
  toDate = this.today();
  captainId = 0;
  itemId = 0;
  reasonId = 0;
  captains: any[] = [];
  items: any[] = [];
  reasons: any[] = [];
  rows: any[] = [];
  summary: any = null;
  modeRows: any[] = [];

  constructor(private dinein: DineinService, private query: QueryService, private alert: AlertService) {}

  ngOnInit(): void {
    this.dinein.captainTables().subscribe({ next: (r: any) => this.captains = r?.data?.captains || [], error: () => { } });
    this.dinein.cancelReasons(true).subscribe({ next: (r: any) => this.reasons = r?.data || [] });
    this.query.getFoodMenuList().subscribe({
      next: (res: any) => this.items = (res?.menu || []).flatMap((c: any) => c.orderdetail || []).sort((a: any, b: any) => (a.name || '').localeCompare(b.name || ''))
    });
    this.load();
  }

  load(): void {
    if (this.tab === 'cancel') {
      const params: any = { fromDate: this.fromDate, toDate: this.toDate };
      if (this.captainId) params.captainId = this.captainId;
      if (this.itemId) params.itemId = this.itemId;
      if (this.reasonId) params.reasonId = this.reasonId;
      this.dinein.cancellations(params).subscribe({
        next: (r: any) => { this.rows = r?.data || []; this.summary = r?.summary; },
        error: (e: any) => this.alert.showAlert('Report', e?.error?.message || 'Could not load the report')
      });
    } else {
      this.dinein.paymentModeChanges(this.fromDate, this.toDate).subscribe({
        next: (r: any) => this.modeRows = r?.data || [],
        error: (e: any) => this.alert.showAlert('Report', e?.error?.message || 'Could not load the report')
      });
    }
  }

  kitchenLabel(r: any): string {
    switch (r.kitchenstatus) {
      case 'notsent': return 'Before KOT';
      case 'sent': return 'In kitchen';
      case 'readytoserve': return 'Cooked (ready)';
      case 'submitted': return 'Served';
      default: return r.kitchenstatus || '-';
    }
  }

  private today(): string {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
}
