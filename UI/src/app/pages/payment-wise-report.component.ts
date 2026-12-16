import { CommonModule } from '@angular/common';
import { ChangeDetectorRef, Component, OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterModule } from '@angular/router';
import { QueryService } from '@appservices/query.service';
import { StateService } from '@appservices/state.service';
import { finalize, map } from 'rxjs';

@Component({
  selector: 'app-payment-wise-report',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule],
  template: `
    <div class="wrapper">
      <div class="right-side">
        <div class="sub-header">
          <div class="tt">
            <h2 class="cs-mn-tt">Payment Mode Report</h2>
            <h3 class="cs-spl-tt">
              Report Date : ({{ post.fromDate | date: 'dd-MM-YYYY' }} -
              {{ post.toDate | date: 'dd-MM-YYYY' }})
            </h3>
          </div>
          <div class="btn-bg spl-bg">
            <div class="fl-spl-bg">
              <div class="dt-bg">
                <label class="ssb-tt">From Date</label>
                <input
                  type="date"
                  class="form-control"
                  [(ngModel)]="post.fromDate"
                />
              </div>
              <div class="dt-bg">
                <label class="ssb-tt">To Date</label>
                <input
                  type="date"
                  class="form-control"
                  [(ngModel)]="post.toDate"
                />
              </div>
              <div class="form-check align-self-end mb-2">
                <input class="form-check-input" type="checkbox" id="payInDetail" [(ngModel)]="inDetail" (ngModelChange)="getByDate()" />
                <label class="form-check-label" for="payInDetail">In detail</label>
              </div>

              <button (click)="getByDate()" class="btn btn-primary">
                Submit
              </button>
              <button class="btn btn-outline-secondary" title="Today" (click)="todayDate()">
                <i class="pi pi-refresh"></i>
              </button>
            </div>
          </div>
        </div>
        <div class="cnt pm-page">
          <!-- One card per payment mode for the whole period (also in detail mode). -->
          <div class="pm-cards">
            <div class="pm-card pm-hero">
              <div class="pm-card-top">
                <span class="pm-label">Total collected</span>
                <span class="pm-ico"><i class="pi pi-chart-bar"></i></span>
              </div>
              <div class="pm-amt">₹{{ grand.paid | number: '1.2-2' }}</div>
              <div class="pm-sub">{{ grand.bills }} bill(s) · billed ₹{{ grand.total | number: '1.2-2' }}</div>
            </div>
            @for (m of modeSummary; track m.mode) {
              <div class="pm-card" [style.--tone]="m.tone">
                <div class="pm-card-top">
                  <span class="pm-label">{{ m.mode }}</span>
                  <span class="pm-ico"><i class="pi" [ngClass]="m.icon"></i></span>
                </div>
                <div class="pm-amt">₹{{ m.paid | number: '1.2-2' }}</div>
                <div class="pm-sub">{{ m.bills }} bill(s) · {{ m.share | number: '1.0-1' }}%</div>
                <div class="pm-bar"><span [style.width.%]="m.share"></span></div>
              </div>
            }
          </div>

          <div class="pm-panel">
            <div class="pm-panel-head">
              <h3>{{ inDetail ? 'Date wise' : 'Cumulative' }}</h3>
              <span class="pm-count">{{ reportList.length }} row(s)</span>
            </div>
            <table class="table pm-table" id="billSummaryTable">
              <thead>
                <tr>
                  @if (inDetail) { <th>Date</th> }
                  <th>Payment Mode</th>
                  <th class="text-end">Bill Count</th>
                  <th class="text-end">Total Amount</th>
                  <th class="text-end">Paid Amount</th>
                </tr>
              </thead>
              <tbody>
                @if (inDetail) {
                  @for (g of dateGroups; track g.date) {
                    @for (item of g.rows; track $index; let first = $first) {
                      <tr>
                        <td class="pm-date">{{ first ? (g.date | date: 'dd-MM-yyyy') : '' }}</td>
                        <td><span class="pm-mode" [style.--tone]="toneOf(item.paymentMode)"><i class="pi" [ngClass]="iconOf(item.paymentMode)"></i>{{ labelOf(item.paymentMode) }}</span></td>
                        <td class="text-end">{{ item.billCount }}</td>
                        <td class="text-end">₹{{ item.totalAmount | number: '1.2-2' }}</td>
                        <td class="text-end">₹{{ item.paidAmount | number: '1.2-2' }}</td>
                      </tr>
                    }
                    <tr class="pm-subtotal">
                      <td></td>
                      <td>Day total</td>
                      <td class="text-end">{{ g.bills }}</td>
                      <td class="text-end">₹{{ g.total | number: '1.2-2' }}</td>
                      <td class="text-end">₹{{ g.paid | number: '1.2-2' }}</td>
                    </tr>
                  } @empty {
                    <tr><td colspan="5" class="pm-empty">No data found</td></tr>
                  }
                } @else {
                  @for (item of reportList; track $index) {
                    <tr>
                      <td><span class="pm-mode" [style.--tone]="toneOf(item.paymentMode)"><i class="pi" [ngClass]="iconOf(item.paymentMode)"></i>{{ labelOf(item.paymentMode) }}</span></td>
                      <td class="text-end">{{ item.billCount }}</td>
                      <td class="text-end">₹{{ item.totalAmount | number: '1.2-2' }}</td>
                      <td class="text-end">₹{{ item.paidAmount | number: '1.2-2' }}</td>
                    </tr>
                  } @empty {
                    <tr><td colspan="4" class="pm-empty">No data found</td></tr>
                  }
                }
              </tbody>
              @if (reportList.length) {
                <tfoot>
                  <tr>
                    @if (inDetail) { <td></td> }
                    <td>Grand total</td>
                    <td class="text-end">{{ grand.bills }}</td>
                    <td class="text-end">₹{{ grand.total | number: '1.2-2' }}</td>
                    <td class="text-end">₹{{ grand.paid | number: '1.2-2' }}</td>
                  </tr>
                </tfoot>
              }
            </table>
          </div>
        </div>
      </div>
    </div>
  `,
  styles: ``, // styles: src/styles/_reports.scss (PAYMENT MODE REPORT)
})
export class PaymentWiseReportComponent implements OnInit {
  post = {
    fromDate: this.formatDate(new Date()),
    toDate: this.formatDate(new Date()),
  };

  $reportList: any;
  reportList: any[] = [];
  // Off: one row per payment mode for the whole period. On: one row per date and payment mode.
  inDetail = false;
  // Bills counted once each (a Cash + UPI bill is in both the Cash and the UPI row): whole period, and by date.
  billCount: number | null = null;
  dayBillCount: Record<string, number> = {};

  labelOf(mode: string | null): string {
    const m = (mode || '').trim();
    if (!m) return 'Not paid';
    return m.toLowerCase().split('+').map(x => (x === 'upi' ? 'UPI' : x.charAt(0).toUpperCase() + x.slice(1))).join(' + ');
  }

  iconOf(mode: string | null): string {
    const m = (mode || '').toLowerCase();
    if (m.includes('cash')) return 'pi-wallet';
    if (m.includes('card')) return 'pi-credit-card';
    if (m.includes('upi')) return 'pi-mobile';
    if (!m) return 'pi-clock';
    return 'pi-money-bill';
  }

  toneOf(mode: string | null): string {
    const m = (mode || '').toLowerCase();
    if (m.includes('cash')) return 'var(--rp-tone-2)';
    if (m.includes('card')) return 'var(--rp-tone-1)';
    if (m.includes('upi')) return 'var(--rp-tone-4)';
    if (!m) return 'var(--rp-text-muted)';
    return 'var(--rp-tone-3)';
  }

  get grand() {
    const sum = this.reportList.reduce(
      (a, r) => ({ bills: a.bills + (r.billCount || 0), total: a.total + (r.totalAmount || 0), paid: a.paid + (r.paidAmount || 0) }),
      { bills: 0, total: 0, paid: 0 },
    );
    return this.billCount === null ? sum : { ...sum, bills: this.billCount };
  }

  // Cards: each payment mode over the whole period, share of the paid amount.
  get modeSummary() {
    const map = new Map<string, { mode: string; icon: string; tone: string; bills: number; paid: number; share: number }>();
    for (const r of this.reportList) {
      const label = this.labelOf(r.paymentMode);
      const m = map.get(label) || { mode: label, icon: this.iconOf(r.paymentMode), tone: this.toneOf(r.paymentMode), bills: 0, paid: 0, share: 0 };
      m.bills += r.billCount || 0;
      m.paid += r.paidAmount || 0;
      map.set(label, m);
    }
    const paid = this.grand.paid;
    return [...map.values()].map(m => ({ ...m, share: paid ? (m.paid / paid) * 100 : 0 })).sort((a, b) => b.paid - a.paid);
  }

  // In detail: rows grouped by date (already latest first from the API), with day totals.
  get dateGroups() {
    const groups: { date: string; rows: any[]; bills: number; total: number; paid: number }[] = [];
    for (const r of this.reportList) {
      let g = groups.find(x => x.date === r.businessDate);
      if (!g) { g = { date: r.businessDate, rows: [], bills: 0, total: 0, paid: 0 }; groups.push(g); }
      g.rows.push(r);
      g.bills += r.billCount || 0;
      g.total += r.totalAmount || 0;
      g.paid += r.paidAmount || 0;
    }
    for (const g of groups) g.bills = this.dayBillCount[String(g.date).substring(0, 10)] ?? g.bills;
    return groups;
  }

  constructor(
    private query: QueryService,
    private stateService: StateService,
    private changeDef: ChangeDetectorRef,
  ) {}

  ngOnInit() {
    this.getReportByDate(new Date(), new Date());
  }

  formatDate(date: Date) {
    return date.toISOString().substring(0, 10); // YYYY-MM-DD
  }

  todayDate() {
    this.getReportByDate(new Date(), new Date());
  }

  getByDate() {
    let fromDate = this.post.fromDate;
    let toDate = this.post.toDate;
    this.getReportByDate(new Date(fromDate), new Date(toDate));
  }

  getReportByDate(fromDate: Date, toDate: Date) {
    let convertFromDate = fromDate.toISOString().split('T')[0];
    let convertToDate = toDate.toISOString().split('T')[0];

    const getObject = {
      fromDate: convertFromDate,
      toDate: convertToDate,
      detail: this.inDetail,
    };

    this.stateService.setLoadingState(true);

    this.query
      .getPaymentWiseReport(getObject)
      .pipe(
        finalize(() => {
          this.stateService.setLoadingState(false);
        }),
      )
      .subscribe({
        next: (res: any) => {
          this.reportList = res.data || [];
          this.billCount = typeof res.billCount === 'number' ? res.billCount : null;
          this.dayBillCount = res.dayBillCount || {};
        },
      });
  }
}
