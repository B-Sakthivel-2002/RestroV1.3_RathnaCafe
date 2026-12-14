import { CommonModule } from '@angular/common';
import { Component, OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { QueryService } from '@appservices/query.service';
import { StateService } from '@appservices/state.service';
import { finalize } from 'rxjs';

// Tax collected by rate (CGST / SGST = half each). Styles: src/styles/_reports.scss (pm-* classes, shared with
// the Payment Mode Report).
@Component({
  selector: 'app-tax-wise-report',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="wrapper">
      <div class="right-side">
        <div class="sub-header">
          <div class="tt">
            <h2 class="cs-mn-tt">Tax Wise Report</h2>
            <h3 class="cs-spl-tt">
              Report Date : ({{ post.fromDate | date: 'dd-MM-yyyy' }} - {{ post.toDate | date: 'dd-MM-yyyy' }})
            </h3>
          </div>
          <div class="btn-bg spl-bg">
            <div class="fl-spl-bg">
              <div class="dt-bg">
                <label class="ssb-tt">From Date</label>
                <input type="date" class="form-control" [(ngModel)]="post.fromDate" />
              </div>
              <div class="dt-bg">
                <label class="ssb-tt">To Date</label>
                <input type="date" class="form-control" [(ngModel)]="post.toDate" />
              </div>
              <button (click)="load()" class="btn btn-primary">Submit</button>
              <button class="btn btn-outline-secondary" title="Today" (click)="today()">
                <i class="pi pi-refresh"></i>
              </button>
            </div>
          </div>
        </div>
        <div class="cnt pm-page">
          <div class="pm-cards">
            <div class="pm-card pm-hero">
              <div class="pm-card-top">
                <span class="pm-label">Total tax</span>
                <span class="pm-ico"><i class="pi pi-percentage"></i></span>
              </div>
              <div class="pm-amt">₹{{ totalTax | number: '1.2-2' }}</div>
              <div class="pm-sub">{{ billCount }} bill(s)</div>
            </div>
            <div class="pm-card" style="--tone: var(--rp-tone-2)">
              <div class="pm-card-top">
                <span class="pm-label">Taxable value</span>
                <span class="pm-ico"><i class="pi pi-wallet"></i></span>
              </div>
              <div class="pm-amt">₹{{ sumTaxable | number: '1.2-2' }}</div>
              <div class="pm-sub">Item amounts before tax</div>
            </div>
            <div class="pm-card" style="--tone: var(--rp-tone-1)">
              <div class="pm-card-top">
                <span class="pm-label">CGST</span>
                <span class="pm-ico"><i class="pi pi-building"></i></span>
              </div>
              <div class="pm-amt">₹{{ totalTax / 2 | number: '1.2-2' }}</div>
              <div class="pm-sub">Half of the tax</div>
            </div>
            <div class="pm-card" style="--tone: var(--rp-tone-4)">
              <div class="pm-card-top">
                <span class="pm-label">SGST</span>
                <span class="pm-ico"><i class="pi pi-map"></i></span>
              </div>
              <div class="pm-amt">₹{{ totalTax / 2 | number: '1.2-2' }}</div>
              <div class="pm-sub">Half of the tax</div>
            </div>
          </div>

          <div class="pm-panel">
            <div class="pm-panel-head">
              <h3>Tax by rate</h3>
              <span class="pm-count">{{ rows.length }} rate(s)</span>
            </div>
            <table class="table pm-table">
              <thead>
                <tr>
                  <th>Tax Rate</th>
                  <th class="text-end">Bills</th>
                  <th class="text-end">Taxable Amount</th>
                  <th class="text-end">CGST</th>
                  <th class="text-end">SGST</th>
                  <th class="text-end">Total Tax</th>
                </tr>
              </thead>
              <tbody>
                @for (r of rows; track r.taxRate) {
                  <tr>
                    <td>
                      <span class="pm-mode" [style.--tone]="r.taxRate > 0 ? 'var(--rp-tone-3)' : 'var(--rp-text-muted)'">
                        <i class="pi pi-percentage"></i>{{ r.taxRate > 0 ? (r.taxRate | number: '1.0-2') + '%' : 'No tax' }}
                      </span>
                    </td>
                    <td class="text-end">{{ r.billCount }}</td>
                    <td class="text-end">₹{{ r.taxableAmount | number: '1.2-2' }}</td>
                    <td class="text-end">₹{{ r.cgst | number: '1.2-2' }}</td>
                    <td class="text-end">₹{{ r.sgst | number: '1.2-2' }}</td>
                    <td class="text-end">₹{{ r.taxAmount | number: '1.2-2' }}</td>
                  </tr>
                } @empty {
                  <tr><td colspan="6" class="pm-empty">No data found</td></tr>
                }
                @if (otherTax) {
                  <tr class="pm-subtotal">
                    <td title="Tax on the bills that does not match the items' current tax rates (a rate was changed after billing)">Other</td>
                    <td></td><td></td>
                    <td class="text-end">₹{{ otherTax / 2 | number: '1.2-2' }}</td>
                    <td class="text-end">₹{{ otherTax / 2 | number: '1.2-2' }}</td>
                    <td class="text-end">₹{{ otherTax | number: '1.2-2' }}</td>
                  </tr>
                }
              </tbody>
              @if (rows.length) {
                <tfoot>
                  <tr>
                    <td>Grand total</td>
                    <td class="text-end">{{ billCount }}</td>
                    <td class="text-end">₹{{ sumTaxable | number: '1.2-2' }}</td>
                    <td class="text-end">₹{{ totalTax / 2 | number: '1.2-2' }}</td>
                    <td class="text-end">₹{{ totalTax / 2 | number: '1.2-2' }}</td>
                    <td class="text-end">₹{{ totalTax | number: '1.2-2' }}</td>
                  </tr>
                </tfoot>
              }
            </table>
          </div>
        </div>
      </div>
    </div>
  `,
  styles: ``,
})
export class TaxWiseReportComponent implements OnInit {
  post = { fromDate: this.formatDate(new Date()), toDate: this.formatDate(new Date()) };

  rows: any[] = [];
  billCount = 0;
  totalTax = 0;
  totalTaxable = 0;
  otherTax = 0;

  constructor(private query: QueryService, private stateService: StateService) {}

  ngOnInit() {
    this.load();
  }

  get sumTaxable(): number {
    return this.rows.reduce((a, r) => a + (r.taxableAmount || 0), 0);
  }

  formatDate(date: Date) {
    return date.toISOString().substring(0, 10); // YYYY-MM-DD
  }

  today() {
    this.post = { fromDate: this.formatDate(new Date()), toDate: this.formatDate(new Date()) };
    this.load();
  }

  load() {
    this.stateService.setLoadingState(true);
    this.query
      .getTaxWiseReport(this.post.fromDate, this.post.toDate)
      .pipe(finalize(() => this.stateService.setLoadingState(false)))
      .subscribe({
        next: (res: any) => {
          this.rows = res?.data || [];
          this.billCount = res?.billCount || 0;
          this.totalTax = res?.totalTax || 0;
          this.totalTaxable = res?.totalTaxable || 0;
          this.otherTax = res?.otherTax || 0;
        },
        error: () => {
          this.rows = [];
          this.billCount = this.totalTax = this.totalTaxable = this.otherTax = 0;
        },
      });
  }
}
