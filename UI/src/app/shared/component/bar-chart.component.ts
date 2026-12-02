import { Component, Input } from '@angular/core';
import { CommonModule } from '@angular/common';

export interface BarPoint {
  label: string;
  value: number;
  // Optional comparison value (e.g. the previous period), drawn as a lighter bar beside it.
  compare?: number;
}

// Plain HTML/CSS bar chart (no chart package): vertical columns, or horizontal bars for long labels.
// Styles: src/styles/_reports.scss (.rp-chart).
@Component({
  selector: 'app-bar-chart',
  standalone: true,
  imports: [CommonModule],
  template: `
    <div class="rp-chart" [class.horizontal]="horizontal">
      @if (title) { <h4 class="rp-chart-title">{{ title }}</h4> }
      @if (!points.length || max === 0) {
        <p class="rp-hint">No data for these dates.</p>
      } @else if (horizontal) {
        @for (p of points; track p.label) {
          <div class="rp-hrow" [title]="p.label + ': ' + (p.value | number:'1.0-2')">
            <span class="rp-hlabel">{{ p.label }}</span>
            <span class="rp-htrack">
              <i class="rp-bar" [style.width.%]="pct(p.value)"></i>
              @if (p.compare !== undefined) { <i class="rp-bar prev" [style.width.%]="pct(p.compare)"></i> }
            </span>
            <span class="rp-hval">{{ p.value | number:'1.0-0' }}</span>
          </div>
        }
      } @else {
        <div class="rp-cols">
          @for (p of points; track p.label) {
            <div class="rp-col" [title]="p.label + ': ' + (p.value | number:'1.0-2') + (p.compare !== undefined ? ' (before: ' + (p.compare | number:'1.0-2') + ')' : '')">
              <div class="rp-col-bars">
                @if (p.compare !== undefined) { <i class="rp-bar prev" [style.height.%]="pct(p.compare)"></i> }
                <i class="rp-bar" [style.height.%]="pct(p.value)"></i>
              </div>
              <span class="rp-col-label">{{ p.label }}</span>
            </div>
          }
        </div>
      }
      @if (legend) { <p class="rp-legend"><i class="rp-bar"></i> {{ legend[0] }} @if (legend[1]) { <i class="rp-bar prev"></i> {{ legend[1] }} }</p> }
    </div>
  `
})
export class BarChartComponent {
  @Input() title = '';
  @Input() points: BarPoint[] = [];
  @Input() horizontal = false;
  @Input() legend: string[] | null = null;

  get max(): number {
    return Math.max(0, ...this.points.map(p => Math.max(p.value || 0, p.compare || 0)));
  }

  pct(v: number | undefined): number {
    const m = this.max;
    return m > 0 ? Math.max(0, Math.round(((v || 0) / m) * 1000) / 10) : 0;
  }
}
