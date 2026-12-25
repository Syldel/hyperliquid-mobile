import { Component, ChangeDetectionStrategy } from '@angular/core';

@Component({
  template: '',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'ion-page',
  },
})
export abstract class BasePage {}
