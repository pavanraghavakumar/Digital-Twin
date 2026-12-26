import { ChangeDetectionStrategy, Component, effect, input, signal } from '@angular/core';
import { AbstractControl, ValidationErrors, Validators } from '@angular/forms';
import type { Problem } from '../core/api';

export const requiredText = [Validators.required, Validators.pattern(/\S/)];
export const usernameChecks = [Validators.required, Validators.pattern(/^[A-Za-z0-9._-]{1,64}$/)];
// The backend counts Unicode code points. A surrogate pair is one character.
export function passwordLength(control: AbstractControl): ValidationErrors | null {
  const count = Array.from(control.value ?? '').length;
  return count >= 10 && count <= 256 ? null : { passwordLength: true };
}

@Component({
  // Form controls mutate their touched/invalid flags without replacing the input reference.
  changeDetection: ChangeDetectionStrategy.Eager,
  selector: 'app-field-error',
  template: `
    @if (error(); as text) { <span class="field-error" role="alert">{{ text }}</span> }`,
})
export class FieldErrorComponent {
  readonly control = input.required<AbstractControl>();
  readonly name = input.required<string>();
  readonly problem = input<Problem | null>(null);
  readonly hint = input('Enter a value.');
  readonly showWhileEditing = input(false);
  private readonly dismissed = signal<Problem | null>(null);

  constructor() {
    // Dismiss only the correction for the field being edited. Never store the submitted value.
    effect(onCleanup => {
      const issue = this.problem();
      if (!issue) return;
      const subscription = this.control().valueChanges.subscribe(() => this.dismissed.set(issue));
      onCleanup(() => subscription.unsubscribe());
    });
  }

  error() {
    const control = this.control();
    if (control.invalid && (control.touched || (this.showWhileEditing() && control.dirty))) return this.hint();
    if (this.dismissed() === this.problem()) return;
    return this.problem()?.fields.find(e => e.field.split('.').at(-1) === this.name())?.message;
  }
}
