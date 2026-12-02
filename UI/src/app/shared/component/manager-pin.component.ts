import { Component, Input, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Observable, map } from 'rxjs';
import { DineinService } from '@appservices/dinein.service';

export interface ManagerApproval {
  approverId: number | null;
  pin: string;
}

/** true when a complimentary bill needs a manager's PIN (API SeatOrderingSettings:PinForComplimentary). */
export function complimentaryPinRequired(dinein: DineinService): Observable<boolean> {
  return dinein.settings().pipe(map((r: any) => r?.data?.pinForComplimentary !== false));
}

// Manager + PIN fields shown inside a billing form (complimentary bills). The host keeps the value
// and sends approverid / approverpin with the bill; the API checks the PIN again.
@Component({
  selector: 'app-manager-pin',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    @if (inline) {
      <select class="form-select form-select-sm" [(ngModel)]="value.approverId" aria-label="Manager"
              [title]="loaded && !approvers.length ? 'No manager has an approval PIN yet (Master > Dine-in setup)' : 'Manager approval'">
        <option [ngValue]="null">{{ loaded && !approvers.length ? 'No manager PIN set' : 'Manager' }}</option>
        @for (a of approvers; track a.userid) { <option [ngValue]="a.userid">{{ a.username }}</option> }
      </select>
      <input class="form-control form-control-sm" type="password" inputmode="numeric" autocomplete="off" maxlength="8"
             placeholder="PIN" aria-label="Manager PIN" [(ngModel)]="value.pin" />
    } @else {
    <div class="mp-box">
      <div class="mp-title">Manager approval</div>
      <div class="mp-row">
        <select class="form-select" [(ngModel)]="value.approverId" aria-label="Manager">
          <option [ngValue]="null">Choose manager</option>
          @for (a of approvers; track a.userid) { <option [ngValue]="a.userid">{{ a.username }}</option> }
        </select>
        <input class="form-control" type="password" inputmode="numeric" autocomplete="off" maxlength="8"
               placeholder="PIN" aria-label="Manager PIN" [(ngModel)]="value.pin" />
      </div>
      @if (loaded && !approvers.length) { <p class="mp-err">No manager has an approval PIN yet (Master &gt; Dine-in setup).</p> }
    </div>
    }
  `,
  styles: `
    :host(.mp-inline){ display:contents; }
    .mp-box{ border:1px solid var(--rp-border); border-radius:var(--rp-radius); padding:8px 10px; margin-top:8px; background:var(--rp-surface); }
    .mp-title{ font-size:var(--rp-fs-sm); font-weight:600; margin-bottom:6px; color:var(--rp-text); }
    .mp-row{ display:grid; grid-template-columns:1fr 1fr; gap:8px; }
    .mp-err{ color:var(--rp-danger); font-size:var(--rp-fs-xs); margin:6px 0 0; }
  `
})
export class ManagerPinComponent implements OnInit {
  @Input({ required: true }) value!: ManagerApproval;
  /** true = just the two fields, laid out by the host's row (no box or title). */
  @Input() inline = false;
  approvers: any[] = [];
  loaded = false;

  constructor(private dinein: DineinService) {}

  ngOnInit(): void {
    this.dinein.approvers().subscribe({
      next: (r: any) => { this.approvers = r?.data || []; this.loaded = true; },
      error: () => this.loaded = true
    });
  }
}
