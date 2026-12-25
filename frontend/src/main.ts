import { inject, provideAppInitializer } from '@angular/core';
import { AuthService } from './app/core/session';
import { bootstrapApplication } from '@angular/platform-browser';
import { provideHttpClient, withInterceptors, withXhr } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { AppComponent } from './app/app';
import { routes } from './app/app.routes';
import { apiHeaders } from './app/core/api';

bootstrapApplication(AppComponent, {
  providers: [provideAppInitializer(() => inject(AuthService).restore()), provideRouter(routes), provideHttpClient(withXhr(), withInterceptors([apiHeaders]))],
}).catch(() => {
  const host = document.querySelector('app-root');
  if (host) host.textContent = 'SYNTHETIC DATA · DEMONSTRATION — Unable to open the workspace. Check the local installation and reload.';
});
