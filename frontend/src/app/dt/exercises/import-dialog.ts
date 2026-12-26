import { Component, DestroyRef, inject, signal } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Problem, ProblemHandler } from '../../core/api';
import { ProblemPanelComponent } from '../../shared/primitives';
import { DtExerciseService, Target } from '../api';
import type { ImportPackageResponse } from '../../core/openapi';

@Component({
  selector:'app-package-import', imports:[MatDialogModule, ProblemPanelComponent],
  template:`
    <h2 mat-dialog-title>Import exercise package</h2>
    <mat-dialog-content>
      <div class="stack">
        <p>Select a local .aimiex exercise package or ZIP file. The application verifies its records and assets before publishing.</p>
        @if (target) { <p class="warning">Replace {{ target.name }} · Generation {{ target.generation }}</p> }
        <label>Exercise package
          <input type="file" accept=".aimiex,.zip,application/zip" (change)="select($event)" [disabled]="busy()" />
        </label>
        @if (invalid()) { <p class="field-error" role="alert">{{ invalid() }}</p> }
        @if (busy()) {
          <progress aria-label="Package upload" max="100" [attr.value]="progress()"></progress>
          <p role="status">{{ progress() === 100 ? 'Upload complete. Verifying package…' : 'Sending package for verification…' }}</p>
        }
        @if (problem(); as p) {
          <app-problem-panel [problem]="p" />
          @for (field of p.fields; track $index) { <p class="field-error">{{field.field}} · {{field.message}}</p> }
        }
      </div>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button type="button" mat-dialog-close class="quiet" [disabled]="busy()">Cancel</button>
      <button type="button" class="primary" (click)="submit()" [disabled]="busy() || !file() || !!invalid()">Verify and import</button>
    </mat-dialog-actions>`,
})
export class PackageImportDialogComponent {
  readonly target = inject<Target|null>(MAT_DIALOG_DATA);
  private readonly api = inject(DtExerciseService);
  private readonly errors = inject(ProblemHandler);
  private readonly destroy = inject(DestroyRef);
  private readonly ref = inject(MatDialogRef<PackageImportDialogComponent,ImportPackageResponse>);
  readonly file = signal<File|null>(null);
  readonly invalid = signal('');
  readonly busy = signal(false);
  readonly progress = signal<number|null>(null);
  readonly problem = signal<Problem|null>(null);

  select(event:Event) {
    const file = (event.target as HTMLInputElement).files?.[0] ?? null;
    this.file.set(file);
    this.problem.set(null);
    this.invalid.set(file && (!/\.(?:zip|aimiex)$/i.test(file.name) || !file.size) ? 'Select a non-empty .aimiex or ZIP file.' : '');
  }

  submit() {
    const file = this.file();
    if (!file || this.invalid() || this.busy()) return;
    this.busy.set(true);
    this.progress.set(null);
    this.problem.set(null);
    this.ref.disableClose = true;
    this.api.upload(file,this.target ?? undefined).pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: event => {
        this.progress.set(event.progress);
        if (event.result) this.ref.close(event.result);
      },
      error: (err:unknown) => {
        this.busy.set(false);
        this.ref.disableClose=false;
        this.problem.set(this.errors.explain(err));
      },
    });
  }
}
