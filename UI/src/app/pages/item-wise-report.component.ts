import { Component, ElementRef, OnInit, TemplateRef, ViewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { finalize } from 'rxjs';
import * as XLSX from 'xlsx';
import { BsModalRef, BsModalService } from 'ngx-bootstrap/modal';
import { QueryService } from '@appservices/query.service';
import { ReportsService } from '@appservices/reports.service';
import { AuthService } from '@appservices/auth.service';
import { ReportShellComponent } from '../shared/component/report-shell.component';
import { ReportPageBase } from './reports/report-page.base';

// Item Wise Sales Report (api/Reports/ItemWiseSales): count, amount and share of each item sold.
// Header: title only. In the page (two rows): From / To date, category, captain / cashier; then
// branch, order type, item name or code, Submit, Today and Export.
@Component({
  selector: 'app-item-wise-report',
  standalone: true,
  imports: [CommonModule, FormsModule],
  providers: [BsModalService],
  template: `
    <div class="wrapper">
      <div class="right-side rp-report">
        <div class="sub-header">
          <div class="tt">
            <h2 class="cs-mn-tt">Item Wise Sales Report</h2>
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
                  <label class="form-label">Category</label>
                  <select class="form-select" [(ngModel)]="categoryId">
                    <option [ngValue]="null">All categories</option>
                    @for (c of categories; track c.categoryid) { <option [ngValue]="c.categoryid">{{ c.categoryname }}</option> }
                  </select>
                </div>
                <div class="col-md-3">
                  <label class="form-label">Captain/Cashier</label>
                  <select class="form-select" [(ngModel)]="userId">
                    <option [ngValue]="null">All</option>
                    @for (p of res?.people || []; track p.id) { <option [ngValue]="p.id">{{ p.name }}</option> }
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
                <div class="col-md-3">
                  <label class="form-label">Order Type</label>
                  <select class="form-select" [(ngModel)]="orderTypeId">
                    <option [ngValue]="null">All order types</option>
                    @for (t of orderTypes; track t.ordertypeid) { <option [ngValue]="t.ordertypeid">{{ t.ordertypename }}</option> }
                  </select>
                </div>
                <div class="col">
                  <label class="form-label">Item Name</label>
                  <input type="text" class="form-control" placeholder="Search by item name or code" [(ngModel)]="itemName" (keydown.enter)="submit()" />
                </div>
                <div class="col-auto d-flex gap-2">
                  <button class="btn btn-primary" (click)="submit()">Submit</button>
                  <button class="btn btn-outline-secondary" title="Today" (click)="today()"><i class="pi pi-refresh"></i> Today</button>
                  <button class="btn btn-success" (click)="export()"><i class="pi pi-file-excel"></i> Export</button>
                </div>
              </div>
            </div>
          </div>

          @if (error) { <div class="alert alert-danger">{{ error }}</div> }
          @if (res) {
            <div class="rp-kpis">
              <div class="rp-kpi"><span>Total Cost Value</span><b>{{ res.total | number:'1.2-2' }}</b></div>
            </div>
            <table class="table custom-table export" data-sheet="Item wise sales">
              <thead><tr>
                <th>S.No</th><th>Item Name</th><th>Item Code</th><th>Category</th>
                <th class="rp-right">Count</th><th class="rp-right">Cost</th><th class="rp-right">Percentage</th><th>View</th>
              </tr></thead>
              <tbody>
                @for (r of res.data; track r.itemid; let i = $index) {
                  <tr>
                    <td>{{ i + 1 }}</td><td>{{ r.itemname }}</td><td>{{ r.itemcode }}</td><td>{{ r.category }}</td>
                    <td class="rp-right">{{ r.count }}</td><td class="rp-right">{{ r.amount | number:'1.2-2' }}</td>
                    <td class="rp-right">{{ r.percentage | number:'1.2-2' }}%</td>
                    <td><a href="javascript:void(0)" (click)="view(r)">View</a></td>
                  </tr>
                } @empty { <tr><td colspan="8" class="text-center">No items sold for these dates</td></tr> }
              </tbody>
            </table>
          }
        </div>
      </div>
    </div>

    <ng-template #billsTemplate>
      <div class="modal-header">
        <h5 class="modal-title">{{ viewItem?.itemname }} – Bills</h5>
        <button type="button" class="btn-close" (click)="viewRef?.hide()"></button>
      </div>
      <div class="modal-body">
        <table class="table custom-table">
          <thead><tr><th>Bill No</th><th>Date &amp; Time</th><th class="rp-right">Count</th><th class="rp-right">Cost</th></tr></thead>
          <tbody>
            @for (b of viewBills; track b.billid) {
              <tr>
                <td>{{ b.billnumber }}</td><td>{{ b.datetime | date:'dd-MM-yyyy hh:mm a' }}</td>
                <td class="rp-right">{{ b.qty }}</td><td class="rp-right">{{ b.amount | number:'1.2-2' }}</td>
              </tr>
            } @empty { <tr><td colspan="4" class="text-center">{{ viewLoading ? 'Loading…' : 'No bills' }}</td></tr> }
          </tbody>
        </table>
      </div>
    </ng-template>
  `,
})
export class ItemWiseReportComponent extends ReportPageBase implements OnInit {
  protected readonly report = 'ItemWiseSales';

  fromDate = ReportShellComponent.day(new Date());
  toDate = ReportShellComponent.day(new Date());
  branchId: number | null = null;
  categoryId: number | null = null;
  userId: number | null = null;
  orderTypeId: number | null = null;
  itemName = '';

  branches: any[] = [];
  categories: any[] = [];
  orderTypes: any[] = [];

  @ViewChild('billsTemplate') billsTemplate!: TemplateRef<any>;
  viewRef?: BsModalRef;
  viewItem: any = null;
  viewBills: any[] = [];
  viewLoading = false;

  constructor(
    private query: QueryService,
    private reportsApi: ReportsService,
    private modal: BsModalService,
    private auth: AuthService,
    private host: ElementRef<HTMLElement>,
  ) {
    super();
  }

  ngOnInit(): void {
    if (this.auth.isOutletOwner()) {
      this.query.getBranchDirectory().subscribe((list: any[]) => (this.branches = list || []));
    }
    this.query.getCategories().subscribe({ next: (res: any) => (this.categories = res?.data || []), error: () => {} });
    this.query.getOrderTypes().subscribe({ next: (res: any) => (this.orderTypes = res?.data || []), error: () => {} });
    this.submit();
  }

  protected override extra(): Record<string, any> {
    return { categoryId: this.categoryId, userId: this.userId, orderTypeId: this.orderTypeId, itemName: this.itemName.trim() };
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
    XLSX.utils.book_append_sheet(book, XLSX.utils.table_to_sheet(table), 'Item wise sales');
    XLSX.writeFile(book, `ItemWiseSales_${this.fromDate}_${this.toDate}.xlsx`);
  }

  // View: the bills the item is on, with the same filters.
  view(r: any): void {
    if (!this.last) return;
    this.viewItem = r;
    this.viewBills = [];
    this.viewLoading = true;
    this.viewRef = this.modal.show(this.billsTemplate, { class: 'modal-lg' });
    this.reportsApi
      .get(this.report, { ...this.last, ...this.extra(), itemId: r.itemid })
      .pipe(finalize(() => (this.viewLoading = false)))
      .subscribe({ next: (res: any) => (this.viewBills = res?.data || []), error: () => {} });
  }
}
