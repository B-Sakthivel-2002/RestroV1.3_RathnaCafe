import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { AppSettings } from '../constants/Appsettings';

export interface ReportFilter {
  fromDate: string;            // yyyy-MM-dd (business date)
  toDate: string;
  branchId?: number | null;    // outlet owner only; empty = every branch
  [key: string]: any;          // report-specific extras (e.g. targetMinutes)
}

// Read-only reports of api/Reports (built from data the app already stores).
@Injectable({ providedIn: 'root' })
export class ReportsService {
  constructor(private http: HttpClient) {}

  get(report: string, filter: ReportFilter): Observable<any> {
    const params: any = {};
    Object.entries(filter).forEach(([k, v]) => { if (v !== null && v !== undefined && v !== '') params[k] = v; });
    return this.http.get(AppSettings.apiUrl + 'Reports/' + report, { params });
  }
}
