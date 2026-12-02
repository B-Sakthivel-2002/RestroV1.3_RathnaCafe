import { Component, ElementRef, EventEmitter, Input, OnInit, Output } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import * as XLSX from 'xlsx';
import { AuthService } from '@appservices/auth.service';
import { QueryService } from '@appservices/query.service';
import { ReportFilter } from '@appservices/reports.service';

// Frame of the reports: title, From / To date, branch (outlet owner with several branches),
// Submit, Today and Export to Excel (every <table class="export"> inside the report, one sheet each).
// Emits (load) with the filter on open and on every Submit / Today.
@Component({
  selector: 'app-report-shell',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="wrapper">
      <div class="right-side rp-report">
        <div class="sub-header">
          <div class="tt">
            <h2 class="cs-mn-tt">{{ title }}</h2>
            <h3 class="cs-spl-tt">Report Date : ({{ fromDate | date: 'dd-MM-yyyy' }} - {{ toDate | date: 'dd-MM-yyyy' }})</h3>
            @if (hint) { <p class="rp-hint">{{ hint }}</p> }
          </div>
          <div class="btn-bg spl-bg">
            <div class="fl-spl-bg">
              <div class="dt-bg">
                <label class="ssb-tt">From Date</label>
                <input type="date" class="form-control" [(ngModel)]="fromDate" />
              </div>
              <div class="dt-bg">
                <label class="ssb-tt">To Date</label>
                <input type="date" class="form-control" [(ngModel)]="toDate" />
              </div>
              @if (branchPicker && branches.length > 1) {
                <div class="dt-bg">
                  <label class="ssb-tt">Branch</label>
                  <select class="form-select" [(ngModel)]="branchId">
                    <option [ngValue]="null">All branches</option>
                    @for (b of branches; track b.branchid) { <option [ngValue]="b.branchid">{{ b.branchname }}</option> }
                  </select>
                </div>
              }
              <ng-content select="[filters]"></ng-content>
              <button class="btn btn-primary" (click)="submit()">Submit</button>
              <button class="btn btn-outline-secondary" title="Today" (click)="today()"><i class="pi pi-refresh"></i></button>
              @if (exportable) {
                <button class="btn btn-success" (click)="export()"><i class="pi pi-file-excel"></i> Export</button>
              }
            </div>
          </div>
        </div>
        <div class="cnt">
          <ng-content></ng-content>
        </div>
      </div>
    </div>
  `
})
export class ReportShellComponent implements OnInit {
  @Input() title = '';
  @Input() hint = '';
  @Input() fileName = 'Report';
  @Input() exportable = true;
  @Input() branchPicker = true;
  @Output() load = new EventEmitter<ReportFilter>();

  fromDate = ReportShellComponent.day(new Date());
  toDate = ReportShellComponent.day(new Date());
  branchId: number | null = null;
  branches: any[] = [];

  constructor(private auth: AuthService, private query: QueryService, private host: ElementRef<HTMLElement>) {}

  static day(d: Date): string {
    const local = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
    return local.toISOString().substring(0, 10);
  }

  ngOnInit(): void {
    if (this.branchPicker && this.auth.isOutletOwner()) {
      this.query.getBranchDirectory().subscribe((list: any[]) => this.branches = list || []);
    }
    setTimeout(() => this.submit());
  }

  submit(): void {
    this.load.emit({ fromDate: this.fromDate, toDate: this.toDate, branchId: this.branchId });
  }

  today(): void {
    this.fromDate = this.toDate = ReportShellComponent.day(new Date());
    this.submit();
  }

  export(): void {
    const tables = Array.from(this.host.nativeElement.querySelectorAll('table.export')) as HTMLTableElement[];
    if (!tables.length) return;
    const book = XLSX.utils.book_new();
    tables.forEach((t, i) => {
      const name = (t.getAttribute('data-sheet') || `Sheet ${i + 1}`).substring(0, 31);
      XLSX.utils.book_append_sheet(book, XLSX.utils.table_to_sheet(t), name);
    });
    XLSX.writeFile(book, `${this.fileName}_${this.fromDate}_${this.toDate}.xlsx`);
  }
}
