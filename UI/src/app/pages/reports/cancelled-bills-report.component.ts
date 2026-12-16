import { Component, ElementRef, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import * as XLSX from 'xlsx';
import { QueryService } from '@appservices/query.service';
import { AuthService } from '@appservices/auth.service';
import { ReportShellComponent } from '../../shared/component/report-shell.component';
import { ReportPageBase } from './report-page.base';

// Settled bills that were cancelled: reason, who and when (they are left out of every sales total).
// Header: title only. In the page: From / To date, captain, order type; then branch, Submit, Today
// and Export. Totals of each order type above the table.
@Component({
  selector: 'app-cancelled-bills-report',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="wrapper">
      <div class="right-side rp-report">
        <div class="sub-header">
          <div class="tt">
            <h2 class="cs-mn-tt">Cancelled Bill Report</h2>
            <h3 class="cs-spl-tt">Report Date : ({{ fromDate | date: 'dd-MM-yyyy' }} - {{ toDate | date: 'dd-MM-yyyy' }})</h3>
          </div>
        </div>

        <div class="cnt">
          <div class="card mb-3">
            <div class="card-body">
              <div class="row g-3">
                <div class="col-md-3">
                  <label class="form-label">From Date</label>
                  <input type="date" class="form-control" [(ngModel)]="fromDate" />
                </div>
                <div class="col-md-3">
                  <label class="form-label">To Date</label>
                  <input type="date" class="form-control" [(ngModel)]="toDate" />
                </div>
                <div class="col-md-3">
                  <label class="form-label">Captain</label>
                  <select class="form-select" [(ngModel)]="captainId">
                    <option [ngValue]="null">All</option>
                    @for (c of res?.captains || []; track c.id) { <option [ngValue]="c.id">{{ c.name }}</option> }
                  </select>
                </div>
                <div class="col-md-3">
                  <label class="form-label">Order Type</label>
                  <select class="form-select" [(ngModel)]="orderTypeId">
                    <option [ngValue]="null">All order types</option>
                    @for (t of orderTypes; track t.ordertypeid) { <option [ngValue]="t.ordertypeid">{{ t.ordertypename }}</option> }
                  </select>
                </div>
              </div>
              <div class="row g-3 mt-1 align-items-end">
                @if (branches.length > 1) {
                  <div class="col-md-3">
                    <label class="form-label">Branch</label>
                    <select class="form-select" [(ngModel)]="branchId">
                      <option [ngValue]="null">All branches</option>
                      @for (b of branches; track b.branchid) { <option [ngValue]="b.branchid">{{ b.branchname }}</option> }
                    </select>
                  </div>
                }
                <div class="col-auto d-flex gap-2 ms-auto">
                  <button class="btn btn-primary" (click)="submit()">Submit</button>
                  <button class="btn btn-outline-secondary" title="Today" (click)="today()"><i class="pi pi-refresh"></i> Today</button>
                  <button class="btn btn-success" (click)="export()"><i class="pi pi-file-excel"></i> Export</button>
                </div>
              </div>
            </div>
          </div>

          <p class="text-muted small">Settled bills cancelled from the Sales Report. They are not counted in any sales figure.</p>
          @if (error) { <div class="alert alert-danger">{{ error }}</div> }
          @if (res) {
            <div class="rp-kpis">
              @for (t of res.byType || []; track t.name) {
                <div class="rp-kpi"><span>{{ t.name }} Total</span><b>{{ t.amount | number:'1.2-2' }}</b></div>
              }
              <div class="rp-kpi"><span>Total ({{ res.summary.count }} bills)</span><b>{{ res.summary.amount | number:'1.2-2' }}</b></div>
            </div>
            <div class="table-responsive">
              <table class="table custom-table export" data-sheet="Cancelled bills">
                <thead><tr>
                  <th>S.No</th><th>Bill No</th><th>Order ID</th>
                  @if (branches.length > 1) { <th>Branch</th> }
                  <th>Order Type</th><th>Bill Type</th><th class="rp-right">Order Price</th><th>Captain</th>
                  <th class="rp-right">Total Price</th><th>Date &amp; Time</th><th>Remarks</th><th>Cancelled Time</th>
                  <th>Cancelled By</th><th>Payment</th><th>Billed By</th>
                </tr></thead>
                <tbody>
                  @for (r of res.data; track r.billid; let i = $index) {
                    <tr>
                      <td>{{ i + 1 }}</td><td>{{ r.billnumber }}</td><td>{{ r.orderids }}</td>
                      @if (branches.length > 1) { <td>{{ r.branch }}</td> }
                      <td>{{ r.ordertype }}</td><td>{{ r.billtype }}</td>
                      <td class="rp-right">{{ r.orderprice | number:'1.2-2' }}</td><td>{{ r.captain }}</td>
                      <td class="rp-right">{{ r.amount | number:'1.2-2' }}</td>
                      <td>{{ r.datetime | date:'dd-MM-yyyy hh:mm a' }}</td><td>{{ r.reason }}</td>
                      <td>{{ r.cancelledat | date:'dd-MM-yyyy hh:mm a' }}</td><td>{{ r.cancelledby }}</td>
                      <td>{{ r.paymentmode }}</td><td>{{ r.billedby }}</td>
                    </tr>
                  } @empty { <tr><td [attr.colspan]="branches.length > 1 ? 15 : 14" class="text-center">No cancelled bills for these dates</td></tr> }
                </tbody>
              </table>
            </div>
          }
        </div>
      </div>
    </div>
  `,
})
export class CancelledBillsReportComponent extends ReportPageBase implements OnInit {
  protected readonly report = 'CancelledBills';

  fromDate = ReportShellComponent.day(new Date());
  toDate = ReportShellComponent.day(new Date());
  branchId: number | null = null;
  captainId: number | null = null;
  orderTypeId: number | null = null;

  branches: any[] = [];
  orderTypes: any[] = [];

  constructor(
    private query: QueryService,
    private auth: AuthService,
    private host: ElementRef<HTMLElement>,
  ) {
    super();
  }

  ngOnInit(): void {
    if (this.auth.isOutletOwner()) {
      this.query.getBranchDirectory().subscribe((list: any[]) => (this.branches = list || []));
    }
    this.query.getOrderTypes().subscribe({ next: (res: any) => (this.orderTypes = res?.data || []), error: () => {} });
    this.submit();
  }

  protected override extra(): Record<string, any> {
    return { captainId: this.captainId, orderTypeId: this.orderTypeId };
  }

  submit(): void {
    this.run({ fromDate: this.fromDate, toDate: this.toDate, branchId: this.branchId });
  }

  today(): void {
    this.fromDate = this.toDate = ReportShellComponent.day(new Date());
    this.submit();
  }

  export(): void {
    const table = this.host.nativeElement.querySelector('table.export') as HTMLTableElement | null;
    if (!table) return;
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, XLSX.utils.table_to_sheet(table), 'Cancelled bills');
    XLSX.writeFile(book, `CancelledBills_${this.fromDate}_${this.toDate}.xlsx`);
  }
}
