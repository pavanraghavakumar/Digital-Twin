import { Component, input } from '@angular/core';

// Inline line icons keep the workspace self-contained, including when disconnected.
const paths = {
  listRows: 'M3 5h2v2H3zM9 6h12M3 11h2v2H3zM9 12h12M3 17h2v2H3zM9 18h12',
  more: 'M4 11a1 1 0 1 1 0 2 1 1 0 1 1 0-2M12 11a1 1 0 1 1 0 2 1 1 0 1 1 0-2M20 11a1 1 0 1 1 0 2 1 1 0 1 1 0-2',
  mountains: 'M2 19 9 5l5 10 3-6 5 10H2ZM6.8 9.5 9 11l2.2-1.5',
  plane: 'm3 17 2 2 2 2 1-4 4-4 6 8 2-2-4-10 4-4q2-2 0-3-1-1-3 1l-4 4L3 3 1 5l8 6-4 4-2 2Z',
  waves: 'M2 6q2.5-3 5 0t5 0 5 0 5 0M2 12q2.5-3 5 0t5 0 5 0 5 0M2 18q2.5-3 5 0t5 0 5 0 5 0',
  medical: 'M9 3h6v6h6v6h-6v6H9v-6H3V9h6z',
  book: 'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14',
  rotate: 'M8 3 3 8l5 5M3 8h11a6 6 0 1 1 0 12H9',
  tilt: 'm2 16 20-9-5 12L2 16ZM2 11 17 4',
  vehicle: 'M3 16H2V6h12v10H8M14 9h4l4 4v3h-1M14 16h2M6 14a2.5 2.5 0 1 1 0 5 2.5 2.5 0 1 1 0-5M18.5 14a2.5 2.5 0 1 1 0 5 2.5 2.5 0 1 1 0-5',
  building: 'M2 21h20M4 21V4a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v17M15 9h5v12M8 7h.5M11 7h.5M8 11h.5M11 11h.5M8 15h.5M11 15h.5M9 21v-3h2v3',
  location: 'M20 10c0 5.4-8 12-8 12s-8-6.6-8-12a8 8 0 1 1 16 0ZM15 10a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
  bounds: 'M3 3h4v4H3zM17 3h4v4h-4zM3 17h4v4H3zM17 17h4v4h-4zM7 5h10M19 7v10M17 19H7M5 17V7',
  clock: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 6v6l4 2',
  user: 'M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4.5 21v-1.5A5.5 5.5 0 0 1 10 14h4a5.5 5.5 0 0 1 5.5 5.5V21',
  eye: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
  eyeOff: 'M3 3l18 18M10 5.2Q11 5 12 5c6.5 0 10 7 10 7a18 18 0 0 1-3 4M6 6.8A18 18 0 0 0 2 12s3.5 7 10 7q3 0 5-1.5M10 10a3 3 0 0 0 4.2 4.2',
  up: 'M6 15l6-6 6 6',
  overview: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  layers: 'M12 3l10 5-10 5L2 8zM2 12l10 5 10-5M2 16l10 5 10-5',
  users: 'M15 21v-2a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v2M12.5 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0M16 3.3a4 4 0 0 1 0 7.4M17 14.3a5 5 0 0 1 5 4.7v2',
  active: 'M15 21v-2a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v2M12.5 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0M15 10l2.5 2.5L22 8',
  disabled: 'M15 21v-2a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v2M12.5 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0M16 10h6',
  addUser: 'M15 21v-2a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v2M12.5 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0M16 10h6m-3-3v6',
  settings: 'M9 4l1-2h4l1 2 2 .9 2.4-.4 2 3.5-1.5 2v4l1.5 2-2 3.5-2.4-.4-2 .9-1 2h-4l-1-2-2-.9-2.4.4-2-3.5 1.5-2v-4L2.6 8l2-3.5 2.4.4zM15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0',
  history: 'M3 11a9 9 0 1 1 2 7M3 5v6h6M12 7v5l3 2',
  package: 'M12 2l9 5v10l-9 5-9-5V7zM3 7l9 5 9-5M12 12v10M7.5 4.5l9 5',
  key: 'M21 8a5 5 0 1 1-10 0 5 5 0 0 1 10 0M12 12l-9 9M6 18l3 3m0-6 2 2',
  logout: 'M10 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h5M9 12h12m-5-5 5 5-5 5',
  panel: 'M4 4h16q1 0 1 1v14q0 1-1 1H4q-1 0-1-1V5q0-1 1-1M9 4v16',
  menu: 'M3 6h18M3 12h18M3 18h18',
  close: 'M6 6l12 12M6 18 18 6',
  clearFilter: 'M13 17v2l-4 2v-9L2 4h19l-6 7M16 15l6 6m0-6-6 6',
  right: 'M9 6l6 6-6 6',
  search: 'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0M16 16l5 5',
  bell: 'M18 9a6 6 0 0 0-12 0c0 5-2.5 6-2.5 8h17C20.5 15 18 14 18 9ZM10 20a2.2 2.2 0 0 0 4 0M12 3V2',
  photo: 'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM3 17l5-5 4 4 4-5 5 6M13 9a1.4 1.4 0 1 0 2.8 0A1.4 1.4 0 1 0 13 9',
  refresh: 'M20 4v6h-6M4 20v-6h6M20 10A8.25 8.25 0 0 0 5 7M4 14a8.25 8.25 0 0 0 15 3',
  edit: 'M14 5l5 5M4 16 16.5 3.5a2.1 2.1 0 0 1 3 0l1 1a2.1 2.1 0 0 1 0 3L8 20l-5 1z',
  grant: 'M12 2c2.5 2 5.5 3 9 4v5c0 5-3.5 9-9 11-5.5-2-9-6-9-11V6c3.5-1 6.5-2 9-4ZM9 12h6m-3-3v6',
  server: 'M5 3h14q2 0 2 2v4q0 2-2 2H5q-2 0-2-2V5q0-2 2-2M5 13h14q2 0 2 2v4q0 2-2 2H5q-2 0-2-2v-4q0-2 2-2M7 7h.5M7 17h.5',
  lock: 'M6 10h12q2 0 2 2v7q0 2-2 2H6q-2 0-2-2v-7q0-2 2-2M7 10V7a5 5 0 0 1 10 0v3M12 14v3',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  sliders: 'M3 7h5m4 0h9M3 17h9m4 0h5M12 7a2 2 0 1 1-4 0 2 2 0 0 1 4 0M16 17a2 2 0 1 1-4 0 2 2 0 0 1 4 0',
  flask: 'M9 3h6M10 3v7L4 19q-1 2 1.5 2h13q2.5 0 1.5-2l-6-9V3M8 14h8',
  pulse: 'M2 12h5l3-8 4 16 3-8h5',
  checkCircle: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M7.5 12l3 3 6-6',
  alertCircle: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M12 7v6m0 3v.2',
  sort: 'M4 6h16M4 12h11M4 18h6',
} as const;

export type IconName = keyof typeof paths;

@Component({
  selector: 'app-icon',
  host: {'aria-hidden': 'true'},
  template: '<svg viewBox="0 0 24 24" focusable="false"><path [attr.d]="paths[name()]"/></svg>',
})
export class IconComponent {
  readonly name = input.required<IconName>();
  readonly paths = paths;
}

export function initials(name: string) {
  return name.trim().split(/\s+/).slice(0, 2).map(part => Array.from(part)[0]).join('').toUpperCase();
}
