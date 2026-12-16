import { Injectable, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { AppSettings } from '../constants/Appsettings';

export interface WorkPeriodStatus {
  open: boolean;
  date: string | null; // yyyy-mm-dd business date of the open work period
}

/* The open work period of the user's branch, shown in the top menu. Refreshed by the header on
   every page change and by the Work Period page after it opens or closes one. */
@Injectable({ providedIn: 'root' })
export class WorkPeriodService {
  /** Null until the first answer (or when the API cannot be reached). */
  readonly current = signal<WorkPeriodStatus | null>(null);

  constructor(private http: HttpClient) {}

  refresh(): void {
    this.http.get<any>(AppSettings.apiUrl + 'WorkPeriodStatus').subscribe({
      next: (res) => this.current.set({ open: !!res?.open, date: res?.date ?? null }),
      error: () => {},
    });
  }

  /** With appsettings MakeworkPeriodOpen on: the open work period's date (yyyy-mm-dd), so its orders
   *  stay listed after midnight until it is closed. Null otherwise: the screen keeps using today. */
  async keepOpenDate(): Promise<string | null> {
    try {
      const res: any = await firstValueFrom(this.http.get<any>(AppSettings.apiUrl + 'WorkPeriodStatus'));
      this.current.set({ open: !!res?.open, date: res?.date ?? null });
      return res?.keepOpen && res?.open && res?.date ? res.date : null;
    } catch {
      return null;
    }
  }
}
