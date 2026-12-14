import { Component } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ReportShellComponent } from '../../shared/component/report-shell.component';
import { ReportPageBase } from './report-page.base';
import { menuList, managerMenuList, cashierMenuList, captainMenuList, chefMenuList } from '../../core/constants/Appsettings';

// Every edit / cancel / delete of bills, orders, order items and cash, and every add / edit / delete of a
// master: who did it, from which page, which record, and each changed field (old -> new).
@Component({
  selector: 'app-activity-log-report',
  standalone: true,
  imports: [CommonModule, FormsModule, ReportShellComponent],
  template: `
    <app-report-shell title="Activity Log" fileName="ActivityLog" (load)="run($event)"
      hint="Dates are the day of the change. Edits, cancellations and deletes of bills, orders and cash, and every master change.">
      @if (error) { <div class="alert alert-danger">{{ error }}</div> }
      @if (res) {
        <div class="al-filters">
          <select class="form-select form-select-sm" [(ngModel)]="user"><option [ngValue]="null">All users</option>
            @for (u of users; track u) { <option [ngValue]="u">{{ u }}</option> }</select>
          <select class="form-select form-select-sm" [(ngModel)]="area"><option [ngValue]="null">All areas</option>
            @for (a of areas; track a) { <option [ngValue]="a">{{ a }}</option> }</select>
          <select class="form-select form-select-sm" [(ngModel)]="module"><option [ngValue]="null">All records</option>
            @for (m of modules; track m) { <option [ngValue]="m">{{ m }}</option> }</select>
          <select class="form-select form-select-sm" [(ngModel)]="action"><option [ngValue]="null">All actions</option>
            @for (a of actions; track a) { <option [ngValue]="a">{{ a }}</option> }</select>
          <select class="form-select form-select-sm" [(ngModel)]="page"><option [ngValue]="null">All pages</option>
            @for (p of pages; track p) { <option [ngValue]="p">{{ p }}</option> }</select>
          <input class="form-control form-control-sm" placeholder="Search record / value" [(ngModel)]="search">
          <span class="rp-muted">{{ rows.length }} of {{ res.data.length }}</span>
        </div>
        @if (res.more) { <div class="alert alert-warning py-1">Showing the latest {{ res.data.length }} changes only. Pick fewer days to see all.</div> }
        <table class="table custom-table export" data-sheet="Activity">
          <thead><tr>
            <th>When</th><th>User</th><th>Page</th><th>Area</th><th>Record</th><th>Action</th><th>Changes</th><th>Branch</th>
          </tr></thead>
          <tbody>
            @for (r of rows; track r.logid) {
              <tr>
                <td class="text-nowrap">{{ r.at | date:'dd-MM-yyyy hh:mm a' }}</td>
                <td>{{ r.user || '-' }}@if (r.role) { <div class="rp-muted small">{{ r.role }}</div> }</td>
                <td>{{ pageName(r.page) }}</td>
                <td>{{ r.area }}</td>
                <td>{{ r.module }}@if (r.recordname || r.recordid) { <div class="small"><b>{{ r.recordname }}</b>@if (r.recordid) { <span class="rp-muted"> #{{ r.recordid }}</span> }</div> }</td>
                <td><span class="al-act" [ngClass]="actClass(r.action)">{{ r.action }}</span></td>
                <td class="al-changes">
                  @for (c of r.changes; track $index) {
                    <div><span class="rp-muted">{{ c.f }}:</span>
                      @if (c.o !== null && c.o !== undefined) { <s>{{ c.o }}</s> }
                      @if ((c.o !== null && c.o !== undefined) && (c.n !== null && c.n !== undefined)) { → }
                      @if (c.n !== null && c.n !== undefined) { <b>{{ c.n }}</b> }
                    </div>
                  } @empty { - }
                </td>
                <td>{{ r.branch }}</td>
              </tr>
            } @empty { <tr><td colspan="8" class="text-center">No activity for these filters</td></tr> }
          </tbody>
        </table>
      }
    </app-report-shell>
  `,
  styles: [`
    .al-filters { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-bottom: 10px; }
    .al-filters select, .al-filters input { width: auto; min-width: 140px; }
    .al-changes { font-size: 12px; min-width: 220px; }
    .al-act { padding: 2px 8px; border-radius: 10px; font-size: 12px; white-space: nowrap; background: #eef2ff; color: #3730a3; }
    .al-act.bad { background: #fee2e2; color: #b91c1c; }
    .al-act.new { background: #dcfce7; color: #15803d; }
  `]
})
export class ActivityLogReportComponent extends ReportPageBase {
  protected readonly report = 'ActivityLog';
  user: string | null = null;
  area: string | null = null;
  module: string | null = null;
  action: string | null = null;
  page: string | null = null;
  search = '';
  users: string[] = [];
  areas: string[] = [];
  modules: string[] = [];
  actions: string[] = [];
  pages: string[] = [];

  private static readonly pageNames = ActivityLogReportComponent.buildPageNames();

  protected override loaded(): void {
    const data: any[] = this.res?.data || [];
    const distinct = (f: (r: any) => string | null | undefined) =>
      [...new Set(data.map(f).filter((v): v is string => !!v))].sort((a, b) => a.localeCompare(b));
    this.users = distinct(r => r.user);
    this.areas = distinct(r => r.area);
    this.modules = distinct(r => r.module);
    this.actions = distinct(r => r.action);
    this.pages = distinct(r => this.pageName(r.page));
    // A choice that is not in the new data is dropped.
    if (this.user && !this.users.includes(this.user)) this.user = null;
    if (this.area && !this.areas.includes(this.area)) this.area = null;
    if (this.module && !this.modules.includes(this.module)) this.module = null;
    if (this.action && !this.actions.includes(this.action)) this.action = null;
    if (this.page && !this.pages.includes(this.page)) this.page = null;
  }

  get rows(): any[] {
    const q = this.search.trim().toLowerCase();
    return (this.res?.data || []).filter((r: any) =>
      (!this.user || r.user === this.user) &&
      (!this.area || r.area === this.area) &&
      (!this.module || r.module === this.module) &&
      (!this.action || r.action === this.action) &&
      (!this.page || this.pageName(r.page) === this.page) &&
      (!q || [r.recordname, r.recordid, ...(r.changes || []).flatMap((c: any) => [c.o, c.n])]
        .some((v: any) => v && String(v).toLowerCase().includes(q))));
  }

  // Menu name of the page the change came from (the route when it is not in a menu).
  // No page: the web app always sends one, so the change came from the mobile app.
  pageName(path: string | null | undefined): string {
    if (!path) return 'Mobile';
    const map = ActivityLogReportComponent.pageNames;
    let p = path;
    while (p) {
      if (map.has(p)) return map.get(p)!;
      p = p.substring(0, p.lastIndexOf('/'));
    }
    return path;
  }

  actClass(action: string): string {
    if (/cancel|delet|reopen/i.test(action)) return 'bad';
    if (/^added|item added/i.test(action)) return 'new';
    return '';
  }

  private static buildPageNames(): Map<string, string> {
    const map = new Map<string, string>();
    const walk = (items: any[]) => (items || []).forEach(m => {
      if (m.url && !map.has(m.url)) map.set(m.url, m.name);
      walk(m.submenu);
    });
    [menuList, managerMenuList, cashierMenuList, captainMenuList, chefMenuList].forEach((l: any) => walk(l?.menu));
    return map;
  }
}
