import { Component, EventEmitter, Input, OnInit, Output } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { DineinService } from '@appservices/dinein.service';

export interface ApprovalResult {
  qty: number;
  reasonId: number | null;
  note: string;
  approverId: number | null;
  approverPin: string;
}

// Cancel / approval dialog: cancel reason (from the cancel_reason master), free note, quantity,
// and — when a manager has to approve — the manager and their PIN.
@Component({
  selector: 'app-approval-dialog',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="ad-backdrop" (click)="closed.emit()"></div>
    <div class="ad-box" role="dialog" aria-modal="true" [attr.aria-label]="title">
      <h3>{{ title }}</h3>
      @if (subtitle) { <p class="ad-sub">{{ subtitle }}</p> }

      @if (maxQty > 1) {
        <label>Quantity to cancel
          <div class="ad-qty">
            <button type="button" (click)="qty = qty > 1 ? qty - 1 : 1">-</button>
            <span>{{ qty }} / {{ maxQty }}</span>
            <button type="button" (click)="qty = qty < maxQty ? qty + 1 : maxQty">+</button>
          </div>
        </label>
      }

      @if (askReason) {
        <label>Reason</label>
        <div class="ad-chips">
          @for (r of reasons; track r.cancelreasonid) {
            <button type="button" class="ad-chip" [class.on]="reasonId === r.cancelreasonid" (click)="reasonId = r.cancelreasonid">{{ r.reasonname }}</button>
          }
        </div>
      }
      @if (askNote) {
        <label>Note
          <input class="form-control" [(ngModel)]="note" maxlength="200" [placeholder]="notePlaceholder" />
        </label>
      }

      @if (needPin) {
        <div class="ad-pin">
          <label>Manager
            <select class="form-select" [(ngModel)]="approverId">
              <option [ngValue]="null">Choose</option>
              @for (a of approvers; track a.userid) { <option [ngValue]="a.userid">{{ a.username }}</option> }
            </select>
          </label>
          <label>PIN
            <input class="form-control" type="password" inputmode="numeric" autocomplete="off" maxlength="8" [(ngModel)]="pin" (keyup.enter)="ok()" />
          </label>
          @if (!approvers.length) { <p class="ad-err">No manager has an approval PIN yet (Master &gt; Dine-in setup).</p> }
        </div>
      }

      @if (error) { <p class="ad-err">{{ error }}</p> }

      <div class="ad-actions">
        <button type="button" class="btn btn-outline-secondary" (click)="closed.emit()">Back</button>
        <button type="button" class="btn btn-primary" [disabled]="busy" (click)="ok()">{{ okLabel }}</button>
      </div>
    </div>
  `,
  styles: `
    .ad-backdrop{ position:fixed; inset:0; background:rgba(0,0,0,.45); z-index:1060; }
    .ad-box{ position:fixed; z-index:1061; left:50%; top:50%; transform:translate(-50%,-50%); width:min(440px, calc(100vw - 32px));
      max-height:calc(100vh - 32px); overflow:auto; background:var(--rp-surface-solid, var(--rp-surface)); color:var(--rp-text);
      border:1px solid var(--rp-border); border-radius:var(--rp-radius-lg); box-shadow:var(--rp-shadow-lg); padding:18px; }
    .ad-box h3{ font-size:var(--rp-fs-md); font-weight:700; margin:0 0 4px; }
    .ad-sub{ color:var(--rp-text-muted); font-size:var(--rp-fs-sm); margin:0 0 10px; }
    label{ display:block; font-size:var(--rp-fs-sm); font-weight:600; margin:10px 0 4px; }
    .ad-chips{ display:flex; flex-wrap:wrap; gap:6px; }
    .ad-chip{ border:1px solid var(--rp-border); background:var(--rp-surface); color:var(--rp-text); border-radius:var(--rp-radius-pill);
      padding:6px 12px; font-size:var(--rp-fs-sm); }
    .ad-chip.on{ background:var(--rp-primary); color:var(--rp-on-primary); border-color:var(--rp-primary); }
    .ad-qty{ display:flex; align-items:center; gap:10px; }
    .ad-qty button{ width:36px; height:36px; border-radius:var(--rp-radius); border:1px solid var(--rp-border); background:var(--rp-surface); color:var(--rp-text); }
    .ad-pin{ display:grid; grid-template-columns:1fr 1fr; gap:10px; }
    .ad-err{ color:var(--rp-danger); font-size:var(--rp-fs-sm); margin:8px 0 0; }
    .ad-actions{ display:flex; justify-content:flex-end; gap:8px; margin-top:16px; }
  `
})
export class ApprovalDialogComponent implements OnInit {
  @Input() title = 'Cancel item';
  @Input() subtitle = '';
  @Input() maxQty = 1;
  @Input() askReason = true;
  @Input() askNote = true;
  @Input() needPin = false;
  @Input() okLabel = 'Cancel item';
  @Input() notePlaceholder = 'Optional';
  @Input() error = '';
  @Input() busy = false;
  @Output() confirmed = new EventEmitter<ApprovalResult>();
  @Output() closed = new EventEmitter<void>();

  reasons: any[] = [];
  approvers: any[] = [];
  qty = 1;
  reasonId: number | null = null;
  note = '';
  approverId: number | null = null;
  pin = '';

  constructor(private dinein: DineinService) {}

  ngOnInit(): void {
    this.qty = this.maxQty;
    if (this.askReason) {
      this.dinein.cancelReasons().subscribe({ next: (r: any) => this.reasons = r?.data || [] });
    }
    if (this.needPin) {
      this.dinein.approvers().subscribe({ next: (r: any) => this.approvers = r?.data || [] });
    }
  }

  ok(): void {
    if (this.askReason && !this.reasonId) { this.error = 'Choose a reason'; return; }
    if (this.needPin && (!this.approverId || !this.pin)) { this.error = 'Choose the manager and enter the PIN'; return; }
    this.error = '';
    this.confirmed.emit({ qty: this.qty, reasonId: this.reasonId, note: this.note.trim(), approverId: this.approverId, approverPin: this.pin });
  }
}
