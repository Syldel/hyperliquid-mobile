import { Component, inject, input, OnInit, output, ChangeDetectionStrategy } from '@angular/core';
import {
  FormBuilder,
  FormControl,
  FormGroup,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms';
import { ModalController } from '@ionic/angular';
import {
  IonButton,
  IonContent,
  IonFooter,
  IonInput,
  IonItem,
  IonLabel,
  IonList,
  IonNote,
  IonToolbar,
} from '@ionic/angular/standalone';
import { AppConfig } from '@models/app-config.interface';
import { PageHeaderComponent } from '@shared/components/page-header/page-header.component';
import { serviceUrlValidator } from '@utils/service-url.util';

type FormConfig = {
  [K in keyof AppConfig]: FormControl<AppConfig[K]>;
};

@Component({
  selector: 'app-url-config',
  templateUrl: './url-config.page.html',
  styleUrls: ['./url-config.page.scss'],
  standalone: true,
  imports: [
    IonItem,
    IonToolbar,
    IonButton,
    IonContent,
    IonLabel,
    IonInput,
    IonList,
    IonNote,
    IonFooter,
    ReactiveFormsModule,
    PageHeaderComponent,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [ModalController],
})
export class UrlConfigPage implements OnInit {
  private readonly fb = inject(FormBuilder);
  private readonly modalCtrl = inject(ModalController);

  initialConfig = input.required<AppConfig>();

  configSaved = output<AppConfig>();

  configForm: FormGroup<FormConfig>;

  constructor() {
    this.configForm = this.fb.nonNullable.group<FormConfig>({
      userServiceUrl: this.fb.nonNullable.control('', [Validators.required, serviceUrlValidator]),
      hyperliquidPublicUrl: this.fb.nonNullable.control('', [
        Validators.required,
        serviceUrlValidator,
      ]),
      hyperliquidGatewayUrl: this.fb.nonNullable.control('', [
        Validators.required,
        serviceUrlValidator,
      ]),
      botServiceUrl: this.fb.nonNullable.control('', [Validators.required, serviceUrlValidator]),
    });
  }

  ngOnInit() {
    this.configForm.reset(this.initialConfig());
  }

  dismiss() {
    this.modalCtrl.dismiss();
  }

  saveConfig() {
    if (this.configForm.valid) {
      const config = this.configForm.getRawValue();
      this.configSaved.emit(config);
      this.modalCtrl.dismiss(config);
    }
  }
}
