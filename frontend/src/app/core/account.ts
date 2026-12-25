import { Component, DestroyRef, effect, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { DatePipe } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ApiClient, Problem, ProblemHandler, Snapshot } from './api';
import { AuthService } from './session';
import type { Health } from './openapi';
import { ServiceMapComponent } from '../shared/service-map';
import { ProblemPanelComponent } from '../shared/primitives';
import { FieldErrorComponent, passwordLength, requiredText } from '../shared/validation';

@Component({
  selector: 'app-account',
  imports: [RouterLink, ServiceMapComponent, ProblemPanelComponent, DatePipe, ReactiveFormsModule, FieldErrorComponent],
  templateUrl: './account.html',
})
export class AccountComponent {
  readonly title = inject(ActivatedRoute).snapshot.data['title'];
  private readonly api = inject(ApiClient);
  private readonly router = inject(Router);
  private readonly destroy = inject(DestroyRef);
  private readonly fb = inject(FormBuilder).nonNullable;
  private readonly problems = inject(ProblemHandler);
  readonly auth = inject(AuthService);
  readonly health = new Snapshot<Health>(this.problems);
  readonly error = signal<Problem | null>(null);
  readonly bootstrapFailure = signal<Problem | null>(null);
  readonly token = signal('');
  readonly busy = signal(false);
  readonly login = this.fb.group({ username: ['', [...requiredText,Validators.maxLength(64)]], password: ['', Validators.required] });
  readonly password = this.fb.group({
    current_password: ['', Validators.required],
    new_password: ['', [Validators.required, passwordLength]],
    confirm: ['', Validators.required],
  });

  constructor() {
    if (this.title === 'Sign in') {
      this.refresh();
      if (!this.auth.changedElsewhere()) this.prepare();
      effect(() => {
        if (this.auth.changedElsewhere()) {
          this.login.reset();
          this.token.set('');
          this.error.set(null);
          this.bootstrapFailure.set(null);
        }
      });
    }
    this.destroy.onDestroy(() => {
      this.health.clear();
      this.login.reset();
      this.password.reset();
      this.token.set('');
    });
  }

  refresh() { this.health.load(this.api.health()); }

  prepare() {
    if (this.auth.changedElsewhere()) return;
    this.bootstrapFailure.set(null);
    this.auth.bootstrap().pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: token => this.token.set(token),
      error: (err: unknown) => this.bootstrapFailure.set(this.problems.explain(err)),
    });
  }

  signIn() {
    this.login.markAllAsTouched();
    const token = this.token();
    if (!token || this.auth.changedElsewhere() || this.busy() || this.login.invalid) return;
    this.token.set('');
    this.busy.set(true);
    this.error.set(null);
    this.auth.notice.set('');
    const { username, password } = this.login.getRawValue();
    this.auth.login({username:username.trim(), password}, token).pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: () => {
        this.login.reset();
        void this.router.navigateByUrl(this.auth.landing(), { replaceUrl: true });
      },
      error: (err: unknown) => {
        this.error.set(this.problems.explain(err));
        this.busy.set(false);
        this.login.controls.password.reset();
        this.prepare();
      },
    });
  }

  changePassword() {
    this.password.markAllAsTouched();
    const { current_password, new_password, confirm } = this.password.getRawValue();
    if (this.busy() || this.password.invalid || new_password !== confirm) return;
    this.busy.set(true);
    this.error.set(null);
    this.auth.password({ current_password, new_password }).pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: () => {
        this.password.reset();
        void this.router.navigateByUrl('/login', { replaceUrl: true });
      },
      error: (err: unknown) => {
        this.error.set(this.problems.explain(err));
        this.busy.set(false);
      },
    });
  }
}
