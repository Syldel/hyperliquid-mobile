import { Component, inject, ChangeDetectionStrategy } from '@angular/core';
import { Router } from '@angular/router';
import { AuthService } from '@auth/auth.service';
import { MenuController } from '@ionic/angular';
import { BasePage } from './base-page';

@Component({
  template: '',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'ion-page',
  },
})
export abstract class MenuBasePage extends BasePage {
  private readonly menuCtrl = inject(MenuController);
  protected readonly authService = inject(AuthService);
  protected readonly router = inject(Router);

  ionViewWillEnter() {
    this.menuCtrl.enable(true);
  }
}
