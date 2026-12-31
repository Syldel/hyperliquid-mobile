import { CommonModule } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  OnInit,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  IonButton,
  IonButtons,
  IonContent,
  IonFooter,
  IonHeader,
  IonIcon,
  IonInput,
  IonItem,
  IonLabel,
  IonList,
  IonSegment,
  IonSegmentButton,
  IonTitle,
  IonToggle,
  IonToolbar,
  ModalController,
  SegmentValue,
} from '@ionic/angular/standalone';
import { NoticeComponent } from '@shared/components/notice/notice.component';
import { roundSize } from '@utils/hl-rounding.utils';
import { missingReason, wrongReason, type BlockedReason } from '../open-form/blocked-reason.util';
import { settledSize } from '../open-form/order-limit.util';
import { protectiveMinimumRefusal } from '@utils/order-minimum.utils';
import {
  buildProtectiveOrderDetails,
  computeProtectiveTriggerPx,
  ProtectiveOrderKind,
} from '@utils/protective-order.utils';
import { addIcons } from 'ionicons';
import { closeOutline } from 'ionicons/icons';

export interface ProtectiveOrderResult {
  id: string;
  kind: ProtectiveOrderKind;
  label: string;
  sizePercent: number;
  priceOffsetPercent: number;
  isMarket: boolean;
}

@Component({
  selector: 'app-protective-order-form',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    CommonModule,
    FormsModule,
    IonHeader,
    IonToolbar,
    IonTitle,
    IonButtons,
    IonContent,
    IonFooter,
    IonButton,
    IonIcon,
    IonItem,
    IonLabel,
    IonInput,
    IonSegment,
    IonSegmentButton,
    IonList,
    IonToggle,
    NoticeComponent,
  ],
  templateUrl: './protective-order-form.component.html',
  styleUrls: ['./protective-order-form.component.scss'],
})
export class ProtectiveOrderFormComponent implements OnInit {
  private readonly modalCtrl = inject(ModalController);

  // --- Contexte de l'ordre principal (assigné via modalCtrl.create componentProps) ---
  coin = '';
  coinTitle = '';
  mainIsBuy = true;
  mainLimitPx = '';
  mainSz = '';
  szDecimals = 3;
  isSpotAsset = false;
  /** Ce que les protections déjà ajoutées laissent à protéger, par type, en % (`remainingPercent`). */
  remaining: Record<ProtectiveOrderKind, number> = { tp: 100, sl: 100 };

  kind = signal<ProtectiveOrderKind>('sl');
  isMarket = signal(true);

  /**
   * Ce que garde la protection, taille et prix : un pourcentage de l'ordre principal, pour qu'elle suive celui-ci
   * quand on change son prix ou sa taille ensuite. Entier de sa précision, et seulement **affiché** à deux
   * décimales : coupé, un stop saisi à 45000 partait à 45002 (jusqu'au 2026-12-23).
   */
  sizePercent = signal(100);
  private readonly offsetPercent = signal(0);
  sizePercentText = signal('100');
  sz = signal('');
  /** La part saisie, telle que saisie : changer de type la reprend, bornée à ce qui reste pour lui. */
  private typedPercent: number | null = null;

  triggerPx = signal('');
  priceOffsetPercent = signal('');

  // Le side est toujours opposé à la position ouverte par l'ordre principal (ordre de clôture)
  closingIsBuy = computed(() => !this.mainIsBuy);

  mainSzNum = computed(() => parseFloat(this.mainSz) || 0);
  mainLimitPxNum = computed(() => parseFloat(this.mainLimitPx) || 0);
  maxSz = computed(() => parseFloat(roundSize(this.mainSzNum(), this.szDecimals)));

  /** Ce qui reste à protéger pour le type choisi : ce que la modale propose, et ce qu'elle accepte au plus. */
  availablePercent = computed(() => this.remaining[this.kind()]);
  availableSz = computed(() => parseFloat(this.sizeOf(this.availablePercent())));
  isCovered = computed(() => this.maxSz() > 0 && this.availableSz() === 0);

  closingSideLabel = computed(() => {
    if (this.isSpotAsset) {
      return this.closingIsBuy() ? 'Buy' : 'Sell';
    }
    return this.closingIsBuy() ? 'Long' : 'Short';
  });

  usdEquivalent = computed(() => {
    const szNum = parseFloat(this.sz());
    const price = this.mainLimitPxNum();
    if (!szNum || !price) return null;
    return szNum * price;
  });

  isTriggerValid = computed(() => {
    const priceStr = this.triggerPx();
    if (!priceStr) return false;
    const price = parseFloat(priceStr);
    const limit = this.mainLimitPxNum();
    if (isNaN(price) || !limit) return false;

    // Long: TP au-dessus du limit, SL en-dessous
    // Short: TP en-dessous du limit, SL au-dessus
    if (this.kind() === 'tp') {
      return this.mainIsBuy ? price > limit : price < limit;
    }
    return this.mainIsBuy ? price < limit : price > limit;
  });

  triggerPriceClass = computed(() =>
    this.triggerPx() && !this.isTriggerValid() ? 'diff--danger' : '',
  );

  isSizeValid = computed(() => {
    const szNum = parseFloat(this.sz());
    if (isNaN(szNum) || szNum <= 0) return false;
    return szNum <= this.availableSz() + 1e-9;
  });

  sizeRefusal = computed(() => {
    if (!(parseFloat(this.sz()) > this.availableSz() + 1e-9)) return null;
    return this.availablePercent() < 100 ? 'Exceeds what is left' : 'Exceeds position size';
  });

  sizeClass = computed(() => (this.sz() && !this.isSizeValid() ? 'diff--danger' : ''));

  /**
   * La protection telle qu'elle partira (taille en %, déclencheur en % d'écart : ce que garde le
   * résultat), comparée au minimum de 10 $ à son déclenchement. Hyperliquid l'accepterait à la pose
   * et la refuserait au déclenchement (mesuré le 2026-11-13) : ça se dit ici, avant.
   */
  minimumRefusal = computed(() => {
    if (!this.isSizeValid() || !this.isTriggerValid()) return null;
    const order = buildProtectiveOrderDetails(
      {
        assetName: this.coin,
        isBuy: this.mainIsBuy,
        limitPx: this.mainLimitPx,
        sz: this.mainSz,
        szDecimals: this.szDecimals,
        isSpot: this.isSpotAsset,
      },
      {
        kind: this.kind(),
        sizePercent: this.sizePercent(),
        priceOffsetPercent: this.offsetPercent(),
        isMarket: this.isMarket(),
      },
    );
    return protectiveMinimumRefusal(order);
  });

  /**
   * Pourquoi rien ne peut s'ajouter, ou `null`. C'est elle qui bloque le bouton, comme dans le formulaire
   * d'ordre (`blocked-reason.util.ts`) : la feuille s'ouvrait sur un bouton terni et muet, le déclencheur
   * étant vide (jusqu'au 2026-12-31).
   */
  blocked = computed((): BlockedReason | null => {
    const tp = this.kind() === 'tp';
    const name = tp ? 'Take Profit' : 'Stop Loss';
    const missing = (what: string) => missingReason(`add this ${name}`, what);

    // Ce qui manque à l'ordre lui-même ne se corrige pas ici. « Add » demande un prix et une taille, mais
    // un prix « 0 » passe (vu le 2026-12-31) ; la taille est une garde.
    if (!(this.maxSz() > 0))
      return missing('close this sheet and enter the size of the order first');
    // Pas une faute : il n'y a plus rien à ajouter.
    if (this.isCovered()) {
      const covering = tp ? 'Take profits' : 'Stop losses';
      return { tone: 'info', text: `${covering} already cover the whole order.` };
    }
    if (!(this.mainLimitPxNum() > 0)) {
      return missing('close this sheet and enter the price of the order first');
    }

    if (!this.isSizeValid()) {
      if (!this.sizeRefusal()) return missing('enter a size');
      const most = this.availablePercent() < 100 ? 'what is left to protect' : 'the whole order';
      return wrongReason(`The size must be at most ${this.availableSz()}, ${most}.`);
    }
    if (!this.isTriggerValid()) {
      if (isNaN(parseFloat(this.triggerPx()))) return missing('enter a trigger price');
      const side = tp === this.mainIsBuy ? 'above' : 'below';
      return wrongReason(
        `This ${name} must trigger ${side} the entry price (${this.mainLimitPxNum()}).`,
      );
    }
    const refusal = this.minimumRefusal();
    return refusal ? wrongReason(refusal) : null;
  });

  isFormInvalid = computed(() => this.blocked() !== null);

  constructor() {
    addIcons({ closeOutline });
  }

  ngOnInit(): void {
    // Le stop d'abord, sauf s'il ne reste que des take profits à ajouter.
    if (this.remaining.sl === 0 && this.remaining.tp > 0) this.kind.set('tp');
    this.proposeSize();
  }

  private sizeOf(percent: number): string {
    return roundSize((this.maxSz() * percent) / 100, this.szDecimals);
  }

  /** Garde une part, bornée à ce qui reste pour le type choisi, et montre la taille qu'elle fait. */
  private keepSizePercent(percent: number): void {
    this.sizePercent.set(Math.min(percent, this.availablePercent()));
    this.sz.set(this.sizeOf(this.sizePercent()));
  }

  private proposeSize(): void {
    this.keepSizePercent(this.typedPercent ?? this.availablePercent());
    this.showSizePercent();
  }

  onKindChange(value: SegmentValue | undefined): void {
    const kind = String(value);
    if (kind === 'tp' || kind === 'sl') {
      this.kind.set(kind);
      this.proposeSize();
    }
  }

  /**
   * Un pourcentage saisi décide de la valeur d'à côté, et les deux disent la même chose : 150 % gardait 150 en
   * montrant la taille entière, et un écart vidé gardait 0 — un stop au prix d'entrée — en montrant l'ancien prix.
   * Borné à ce qui reste, et vidé, il vide son voisin : la modale refuse alors d'ajouter.
   */
  onSizePercentInput(value: string): void {
    this.sizePercentText.set(value);
    const pct = Math.max(0, parseFloat(value));
    this.typedPercent = isNaN(pct) ? null : pct;
    this.keepSizePercent(pct || 0);
    if (isNaN(pct)) this.sz.set('');
  }

  /** On quitte le champ : il montre le pourcentage gardé. */
  settleSizePercent(): void {
    if (this.sizePercentText() !== '') this.showSizePercent();
  }

  private showSizePercent(): void {
    this.sizePercentText.set(String(Number(this.sizePercent().toFixed(2))));
  }

  onSizeInput(value: string): void {
    this.sz.set(value);

    const szNum = parseFloat(value);
    const max = this.maxSz();
    if (!isNaN(szNum) && max) {
      const pct = (szNum / max) * 100;
      this.typedPercent = pct;
      // La taille restante est arrondie : elle peut valoir un peu plus que la part restante. Au-delà, c'est refusé.
      this.sizePercent.set(this.sizeRefusal() ? pct : Math.min(pct, this.availablePercent()));
      this.showSizePercent();
    }
  }

  /** On quitte le champ : il montre la taille qui partira. */
  settleSize(): void {
    this.sz.set(settledSize(this.sz(), this.szDecimals));
  }

  onTriggerPriceInput(value: string): void {
    this.triggerPx.set(value);
    const price = parseFloat(value);
    const limit = this.mainLimitPxNum();
    if (!isNaN(price) && limit) {
      const pct = (Math.abs(price - limit) / limit) * 100;
      this.offsetPercent.set(pct);
      this.priceOffsetPercent.set(pct.toFixed(2));
    }
  }

  onPriceOffsetInput(value: string): void {
    this.priceOffsetPercent.set(value);
    const pct = parseFloat(value);
    this.offsetPercent.set(pct || 0);
    this.triggerPx.set(isNaN(pct) ? '' : this.triggerFromOffset());
  }

  /** On quitte le champ : il montre le prix que donne le pourcentage, celui qui partira. */
  settleTrigger(): void {
    if (this.isTriggerValid()) this.triggerPx.set(this.triggerFromOffset() || this.triggerPx());
  }

  private triggerFromOffset(): string {
    return computeProtectiveTriggerPx(
      {
        isBuy: this.mainIsBuy,
        limitPx: this.mainLimitPx,
        szDecimals: this.szDecimals,
        isSpot: this.isSpotAsset,
      },
      { kind: this.kind(), priceOffsetPercent: this.offsetPercent() },
    );
  }

  dismiss(): void {
    this.modalCtrl.dismiss(null, 'cancel');
  }

  confirm(): void {
    if (this.isFormInvalid()) return;

    const result: ProtectiveOrderResult = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      kind: this.kind(),
      label: this.kind() === 'tp' ? 'Take Profit' : 'Stop Loss',
      sizePercent: this.sizePercent(),
      priceOffsetPercent: this.offsetPercent(),
      isMarket: this.isMarket(),
    };

    this.modalCtrl.dismiss(result, 'confirm');
  }
}
