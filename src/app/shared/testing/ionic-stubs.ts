import { Component, EventEmitter, forwardRef, Injectable, Input, Output } from '@angular/core';
import { ControlValueAccessor, NG_VALUE_ACCESSOR } from '@angular/forms';

/**
 * Remplaçants minimalistes des composants/services Ionic. Un spec n'a rien à
 * déclarer pour en bénéficier : `vitest.config.ts` fait pointer
 * `@ionic/angular/standalone` et `@ionic/angular` sur ce fichier, dont les
 * ré-exports en bas portent les noms réels d'Ionic.
 *
 * Nécessaires tant que
 * https://github.com/ionic-team/ionic-framework/issues/30982 (import ESM
 * cassé de @ionic/core sous Vitest, @ionic/core@8.8.2 sans champ "exports")
 * n'est pas corrigé en amont : importer QUOI QUE CE SOIT de
 * `@ionic/angular/standalone` OU `@ionic/angular` charge tout son bundle
 * respectif, y compris la ligne d'import cassée — au moment même où le
 * fichier du composant testé est chargé, avant même que TestBed n'entre en
 * jeu. Aucun schéma Angular (`CUSTOM_ELEMENTS_SCHEMA`) ni
 * `TestBed.overrideComponent` ne peut intercepter ça après coup : seule une
 * substitution au niveau du module empêche le vrai bundle Ionic d'être chargé.
 *
 * Volontairement minimalistes (sélecteur + projection de contenu pour les
 * conteneurs) : ces specs testent la logique du composant sous test, pas le
 * comportement réel des composants Ionic — c'est aussi une pratique de test
 * saine indépendamment du bug ci-dessus. À enrichir au fur et à mesure des
 * besoins réels d'un nouveau spec (nouveau tag, nouvel input/output
 * effectivement lu par le composant testé), pas par anticipation. Exception :
 * un `@Input()` lié par binding de propriété (`[disabled]="..."`, pas
 * `disabled=""` statique) DOIT être déclaré, sous peine d'erreur de
 * compilation du template (`strictTemplates`), pas seulement d'exécution.
 */

@Component({
  selector: 'ion-item-sliding',
  standalone: true,
  template: '<ng-content></ng-content>',
})
export class IonItemSlidingStub {}

@Component({
  selector: 'ion-item',
  standalone: true,
  template: '<ng-content></ng-content>',
})
export class IonItemStub {
  // Lié via `[lines]="..."` dans position-item.component.html.
  @Input() lines?: string;
}

@Component({
  selector: 'ion-item-options',
  standalone: true,
  template: '<ng-content></ng-content>',
})
export class IonItemOptionsStub {}

@Component({
  selector: 'ion-item-option',
  standalone: true,
  template: '<ng-content></ng-content>',
})
export class IonItemOptionStub {}

@Component({
  selector: 'ion-label',
  standalone: true,
  template: '<ng-content></ng-content>',
})
export class IonLabelStub {}

@Component({
  selector: 'ion-icon',
  standalone: true,
  template: '',
})
export class IonIconStub {
  // Lié via `[icon]="..."` dans notice.component.ts.
  @Input() icon?: string;
}

@Component({
  selector: 'ion-button',
  standalone: true,
  template: '<ng-content></ng-content>',
})
export class IonButtonStub {
  // Lié via `[disabled]="..."` dans wallet-form.html : binding de propriété,
  // pas un attribut statique — doit être un @Input déclaré (voir note plus haut).
  @Input() disabled = false;
}

@Component({
  selector: 'ion-spinner',
  standalone: true,
  template: '',
})
export class IonSpinnerStub {}

@Component({ selector: 'ion-skeleton-text', template: '' })
export class IonSkeletonTextStub {}

/**
 * `ion-input` participe à Angular Forms via `formControlName` dans
 * wallet-form.html : `FormControlName` cherche un `ControlValueAccessor`
 * enregistré sur l'élément hôte et échoue (`NG01203`) s'il n'en trouve
 * aucun. Implémentation minimale — pas de synchronisation de valeur réelle,
 * seulement de quoi satisfaire le contrat que Forms exige pour s'attacher.
 */
@Component({
  selector: 'ion-input',
  standalone: true,
  template: '',
  providers: [
    {
      provide: NG_VALUE_ACCESSOR,
      useExisting: forwardRef(() => IonInputStub),
      multi: true,
    },
  ],
})
export class IonInputStub implements ControlValueAccessor {
  // Liés par binding dans les templates du builder (`[value]`, `(ionInput)`) :
  // sous `strictTemplates`, ils doivent être déclarés ici pour que ces
  // templates compilent contre le stub.
  @Input() value: unknown;
  @Input() label = '';
  @Input() labelPlacement = '';
  @Input() type = 'text';
  @Input() inputmode?: string;
  @Input() min?: number | string;
  @Input() placeholder = '';
  @Input() maxlength?: number;
  @Output() ionInput = new EventEmitter<{ detail: { value: string | null } }>();

  writeValue(): void {}
  registerOnChange(): void {}
  registerOnTouched(): void {}
}

@Component({ selector: 'ion-textarea', standalone: true, template: '' })
export class IonTextareaStub {
  @Input() value: unknown;
  @Input() autoGrow = false;
  @Input() rows?: number;
  @Input() maxlength?: number;
  @Output() ionInput = new EventEmitter<{ detail: { value: string | null } }>();
}

/**
 * `ion-range` et `ion-toggle` : des contrôles de formulaire, donc porteurs d'un
 * `ControlValueAccessor` comme `ion-input`. Sans lui, `formControlName` lève
 * `NG01203` et le composant testé ne se monte pas.
 *
 * Les `@Input()` déclarés ne sont pas décoratifs : sous `strictTemplates`, tout
 * binding présent dans un template testé doit exister sur le stub.
 */
@Component({
  selector: 'ion-range',
  standalone: true,
  template: '',
  providers: [
    {
      provide: NG_VALUE_ACCESSOR,
      useExisting: forwardRef(() => IonRangeStub),
      multi: true,
    },
  ],
})
export class IonRangeStub implements ControlValueAccessor {
  @Input() min = 0;
  @Input() max = 100;
  @Input() step = 1;
  @Input() pin = false;
  @Input() pinFormatter: (value: number) => string = String;
  @Input() color = '';

  writeValue(): void {}
  registerOnChange(): void {}
  registerOnTouched(): void {}
}

@Component({
  selector: 'ion-toggle',
  standalone: true,
  template: '<ng-content />',
  providers: [
    {
      provide: NG_VALUE_ACCESSOR,
      useExisting: forwardRef(() => IonToggleStub),
      multi: true,
    },
  ],
})
export class IonToggleStub implements ControlValueAccessor {
  @Input() checked = false;
  @Input() disabled = false;
  @Input() slot = '';
  @Output() ionChange = new EventEmitter<{ detail: { checked: boolean } }>();

  writeValue(): void {}
  registerOnChange(): void {}
  registerOnTouched(): void {}
}

/** `ion-checkbox` : lié par `[formControl]` dans le sélecteur d'indicateurs. */
@Component({
  selector: 'ion-checkbox',
  standalone: true,
  template: '<ng-content />',
  providers: [
    {
      provide: NG_VALUE_ACCESSOR,
      useExisting: forwardRef(() => IonCheckboxStub),
      multi: true,
    },
  ],
})
export class IonCheckboxStub implements ControlValueAccessor {
  @Input() checked = false;
  @Input() slot = '';

  writeValue(): void {}
  registerOnChange(): void {}
  registerOnTouched(): void {}
}

/**
 * Stub de service (pas un composant) : `@ionic/angular` (module classique,
 * distinct de `/standalone`) exporte `Platform`, une classe injectable
 * utilisée via `inject(Platform)` — pas un sélecteur de template.
 * `@Injectable({ providedIn: 'root' })` est nécessaire : la vraie `Platform`
 * est tree-shakable de la même façon, et sans ça Angular DI n'a aucun
 * provider enregistré pour le jeton (`NG0201`). Seule `.ready()` est
 * implémentée : c'est la seule méthode appelée par `AppComponent`
 * aujourd'hui (voir la note "à enrichir au besoin" plus haut).
 */
@Injectable({ providedIn: 'root' })
export class PlatformStub {
  ready(): Promise<string> {
    return Promise.resolve('dom');
  }
}

@Component({
  selector: 'ion-chip',
  standalone: true,
  template: '<ng-content></ng-content>',
})
export class IonChipStub {}

@Component({
  selector: 'ion-badge',
  standalone: true,
  template: '<ng-content></ng-content>',
})
export class IonBadgeStub {}

/**
 * Contrôleurs d'overlay (`ModalController`, `ActionSheetController`) : des
 * services injectés, pas des sélecteurs — mêmes raisons que `PlatformStub`.
 *
 * `create()` renvoie un overlay inerte plutôt que `undefined` : un composant
 * qui enchaîne `present()` puis `onDidDismiss()` doit pouvoir le faire sans
 * planter, et un spec qui ne teste pas l'ouverture d'une modale n'a pas à
 * simuler davantage. Le rôle `cancel` renvoyé par défaut fait que l'appelant
 * conclut « l'utilisateur a annulé », donc n'écrit rien.
 */
@Injectable({ providedIn: 'root' })
export class ModalControllerStub {
  /** Arguments du dernier `dismiss()`, pour qu'un spec vérifie la fermeture. */
  readonly dismissed: { data: unknown; role?: string }[] = [];

  async create(): Promise<{
    present: () => Promise<void>;
    onDidDismiss: () => Promise<{ data: undefined; role: string }>;
  }> {
    return {
      present: async () => {},
      onDidDismiss: async () => ({ data: undefined, role: 'cancel' }),
    };
  }

  async dismiss(data?: unknown, role?: string): Promise<boolean> {
    this.dismissed.push({ data, role });
    return true;
  }
}

@Injectable({ providedIn: 'root' })
export class ActionSheetControllerStub extends ModalControllerStub {}

/**
 * `MenuController` : injecté par `MenuBasePage`, dont **toutes les pages de
 * menu héritent**. Un spec de page ne peut donc pas s'en passer, même quand il
 * ne touche jamais au menu. `enable()` est le seul appel du dépôt.
 */
@Injectable({ providedIn: 'root' })
export class MenuControllerStub {
  readonly enabled: boolean[] = [];

  /**
   * Le vrai rend le menu concerné ; le type n'est pas repris, parce qu'il
   * faudrait importer Ionic — ce que ce fichier existe précisément pour éviter.
   * Aucun appelant du dépôt n'attend la réponse.
   */
  async enable(shouldEnable: boolean): Promise<undefined> {
    this.enabled.push(shouldEnable);
    return undefined;
  }
}

/**
 * `AlertController` : même forme inerte que `ModalControllerStub`, et pour la
 * même raison — un composant qui enchaîne `present()` puis `onDidDismiss()`
 * doit pouvoir le faire sans planter.
 *
 * Le rôle `cancel` par défaut fait conclure « l'utilisateur a annulé », donc
 * n'écrit rien : un spec qui veut jouer une saisie réelle remplace ce double,
 * comme `strategies.page.spec.ts` le fait pour la feuille d'actions.
 */
@Injectable({ providedIn: 'root' })
export class AlertControllerStub {
  /** Options de chaque alerte ouverte, pour qu'un spec vérifie ce qui a été demandé. */
  readonly presented: Record<string, unknown>[] = [];

  async create(options: Record<string, unknown> = {}): Promise<{
    present: () => Promise<void>;
    onDidDismiss: () => Promise<{ data: undefined; role: string }>;
  }> {
    this.presented.push(options);
    return {
      present: async () => {},
      onDidDismiss: async () => ({ data: undefined, role: 'cancel' }),
    };
  }
}

/**
 * Un toast tel qu'Ionic le rend (`HTMLIonToastElement`), réduit à ce que le repo appelle :
 * `present`, `dismiss`, et `onDidDismiss` (`OrderToastService` regroupe ses lignes jusqu'à la
 * fermeture). Comme le vrai, `onDidDismiss` ne se résout qu'à la fermeture.
 */
export function toastElementStub(): {
  present: () => Promise<void>;
  dismiss: () => Promise<boolean>;
  onDidDismiss: () => Promise<{ role?: string }>;
} {
  let closed!: (detail: { role?: string }) => void;
  const didDismiss = new Promise<{ role?: string }>((resolve) => (closed = resolve));
  return {
    present: async () => {},
    dismiss: async () => {
      closed({ role: undefined });
      return true;
    },
    onDidDismiss: () => didDismiss,
  };
}

/** `ToastController` : `create()` rend un toast qui se présente et se ferme comme celui d'Ionic. */
@Injectable({ providedIn: 'root' })
export class ToastControllerStub {
  readonly messages: string[] = [];

  async create(options: { message: string }): Promise<ReturnType<typeof toastElementStub>> {
    this.messages.push(options.message);
    return toastElementStub();
  }
}

/**
 * Conteneurs de mise en page : uniquement de la projection de contenu, aucun
 * comportement. Leurs attributs de présentation (`slot`, `inset`, `fill`,
 * `color`...) sont statiques dans les templates du repo, donc posés comme
 * attributs DOM sans exiger d'`@Input` déclaré.
 */
@Component({ selector: 'ion-header', standalone: true, template: '<ng-content></ng-content>' })
export class IonHeaderStub {}

@Component({ selector: 'ion-footer', standalone: true, template: '<ng-content></ng-content>' })
export class IonFooterStub {}

@Component({ selector: 'ion-toolbar', standalone: true, template: '<ng-content></ng-content>' })
export class IonToolbarStub {}

@Component({ selector: 'ion-title', standalone: true, template: '<ng-content></ng-content>' })
export class IonTitleStub {}

@Component({ selector: 'ion-buttons', standalone: true, template: '<ng-content></ng-content>' })
export class IonButtonsStub {}

/** Le défilement retient où on l'a mis : jsdom ne met rien en page, donc rien n'y défile de soi-même. */
@Component({ selector: 'ion-content', standalone: true, template: '<ng-content></ng-content>' })
export class IonContentStub {
  readonly scroller = { scrollTop: 0 };

  getScrollElement(): Promise<{ scrollTop: number }> {
    return Promise.resolve(this.scroller);
  }

  scrollToPoint(_x: number | null, y: number | null): Promise<void> {
    this.scroller.scrollTop = y ?? this.scroller.scrollTop;
    return Promise.resolve();
  }
}

@Component({ selector: 'ion-list', standalone: true, template: '<ng-content></ng-content>' })
export class IonListStub {}

@Component({ selector: 'ion-item-group', standalone: true, template: '<ng-content></ng-content>' })
export class IonItemGroupStub {}

@Component({
  selector: 'ion-item-divider',
  standalone: true,
  template: '<ng-content></ng-content>',
})
export class IonItemDividerStub {}

@Component({ selector: 'ion-card', standalone: true, template: '<ng-content></ng-content>' })
export class IonCardStub {}

@Component({ selector: 'ion-card-header', standalone: true, template: '<ng-content></ng-content>' })
export class IonCardHeaderStub {}

@Component({
  selector: 'ion-card-content',
  standalone: true,
  template: '<ng-content></ng-content>',
})
export class IonCardContentStub {}

/** `value` et `color` sont liés, pas statiques : ils doivent être déclarés. */
@Component({ selector: 'ion-progress-bar', standalone: true, template: '' })
export class IonProgressBarStub {
  @Input() value?: number;
  @Input() color?: string;
}

@Component({ selector: 'ion-note', standalone: true, template: '<ng-content></ng-content>' })
export class IonNoteStub {}

@Component({ selector: 'ion-text', standalone: true, template: '<ng-content></ng-content>' })
export class IonTextStub {}

@Component({ selector: 'ion-fab', standalone: true, template: '<ng-content></ng-content>' })
export class IonFabStub {}

@Component({ selector: 'ion-fab-button', standalone: true, template: '<ng-content></ng-content>' })
export class IonFabButtonStub {}

/**
 * Ce que `RefreshableLayoutComponent` met autour d'une page, ajouté le
 * 2026-10-14 pour le premier spec qui monte cette mise en page plutôt que la
 * classe seule.
 *
 * `ionRefresh` est déclaré parce que le gabarit s'y lie ; il porte le même
 * `CustomEvent` que le vrai, dont l'appelant lit `target` pour appeler
 * `complete()`. Un spec qui déclenchera ce tirer-pour-rafraîchir devra donc
 * fournir une cible qui sait le faire — exactement comme le vrai composant
 * l'exige.
 */
@Component({ selector: 'ion-refresher', standalone: true, template: '<ng-content></ng-content>' })
export class IonRefresherStub {
  @Output() ionRefresh = new EventEmitter<CustomEvent>();
}

@Component({ selector: 'ion-refresher-content', standalone: true, template: '' })
export class IonRefresherContentStub {}

@Component({ selector: 'ion-menu-button', standalone: true, template: '' })
export class IonMenuButtonStub {}

/** `defaultHref` est lié par binding : non déclaré, le gabarit ne compile pas. */
@Component({ selector: 'ion-back-button', standalone: true, template: '' })
export class IonBackButtonStub {
  @Input() defaultHref = '';
}

/**
 * Contrôles de saisie : leurs `@Input`/`@Output` sont déclarés parce qu'ils
 * sont liés par binding (`[value]`, `(ionChange)`) dans les templates du
 * builder — sous `strictTemplates`, un binding vers une propriété non déclarée
 * est une erreur de compilation, pas seulement d'exécution.
 */
@Component({
  selector: 'ion-select',
  standalone: true,
  template: '<ng-content></ng-content>',
  // `ion-select` est piloté par `[value]`/`(ionChange)` dans le builder, mais
  // par `formControlName` dans la modale des paires : sans accesseur, Forms
  // lève `NG01203` et le composant ne se monte pas du tout.
  providers: [
    {
      provide: NG_VALUE_ACCESSOR,
      useExisting: forwardRef(() => IonSelectStub),
      multi: true,
    },
  ],
})
export class IonSelectStub implements ControlValueAccessor {
  @Input() value: unknown;
  @Input() interface = '';
  @Input() placeholder = '';
  @Input() label = '';
  @Input() labelPlacement = '';
  @Input() compareWith: ((a: unknown, b: unknown) => boolean) | null = null;
  @Output() ionChange = new EventEmitter<{ detail: { value: unknown } }>();

  writeValue(): void {}
  registerOnChange(): void {}
  registerOnTouched(): void {}
}

@Component({
  selector: 'ion-select-option',
  standalone: true,
  template: '<ng-content></ng-content>',
})
export class IonSelectOptionStub {
  @Input() value: unknown;
}

@Component({ selector: 'ion-segment', standalone: true, template: '<ng-content></ng-content>' })
export class IonSegmentStub {
  @Input() value: unknown;
  @Output() ionChange = new EventEmitter<{ detail: { value: unknown } }>();
}

@Component({
  selector: 'ion-segment-button',
  standalone: true,
  template: '<ng-content></ng-content>',
})
export class IonSegmentButtonStub {
  @Input() value: unknown;
}

@Component({ selector: 'ion-radio-group', standalone: true, template: '<ng-content></ng-content>' })
export class IonRadioGroupStub {
  @Input() value: unknown;
  @Output() ionChange = new EventEmitter<{ detail: { value: unknown } }>();
}

@Component({ selector: 'ion-radio', standalone: true, template: '<ng-content></ng-content>' })
export class IonRadioStub {
  @Input() value: unknown;
}

@Component({ selector: 'ion-searchbar', standalone: true, template: '' })
export class IonSearchbarStub {
  @Input() value: unknown;
  @Input() placeholder?: string;
  @Input() animated?: boolean | string;
  @Output() ionInput = new EventEmitter<{ detail: { value: string | null } }>();
}

/**
 * ============================================================================
 * Ré-exports sous les noms réels d'Ionic.
 *
 * C'est la cible de l'alias déclaré dans `vitest.config.ts` : sous test,
 * `@ionic/angular/standalone` et `@ionic/angular` résolvent vers ce fichier.
 * Un alias est résolu au moment où le module est chargé, contrairement à
 * `vi.mock`, qui passe par un registre de mocks propre à chaque worker Vitest —
 * registre dont la résolution casse au-delà d'un certain nombre de fichiers de
 * spec en mode watch (voir l'historique de ce fichier et le README d'équipe).
 *
 * Conséquence pratique inchangée : un symbole importé par un composant testé
 * mais absent d'ici provoque une erreur de compilation. La liste s'enrichit
 * donc au besoin réel, exactement comme avant.
 * ============================================================================
 */
export {
  IonBackButtonStub as IonBackButton,
  IonBadgeStub as IonBadge,
  IonButtonStub as IonButton,
  IonButtonsStub as IonButtons,
  IonItemGroupStub as IonItemGroup,
  IonItemDividerStub as IonItemDivider,
  IonCardStub as IonCard,
  IonCardContentStub as IonCardContent,
  IonCardHeaderStub as IonCardHeader,
  IonCheckboxStub as IonCheckbox,
  IonChipStub as IonChip,
  IonContentStub as IonContent,
  IonFabStub as IonFab,
  IonFabButtonStub as IonFabButton,
  IonHeaderStub as IonHeader,
  IonIconStub as IonIcon,
  IonInputStub as IonInput,
  IonTextareaStub as IonTextarea,
  IonItemStub as IonItem,
  IonItemOptionStub as IonItemOption,
  IonItemOptionsStub as IonItemOptions,
  IonItemSlidingStub as IonItemSliding,
  IonLabelStub as IonLabel,
  IonListStub as IonList,
  IonMenuButtonStub as IonMenuButton,
  IonNoteStub as IonNote,
  IonProgressBarStub as IonProgressBar,
  IonRadioStub as IonRadio,
  IonRadioGroupStub as IonRadioGroup,
  IonRangeStub as IonRange,
  IonRefresherStub as IonRefresher,
  IonRefresherContentStub as IonRefresherContent,
  IonSearchbarStub as IonSearchbar,
  IonSegmentStub as IonSegment,
  IonSegmentButtonStub as IonSegmentButton,
  IonSelectStub as IonSelect,
  IonSelectOptionStub as IonSelectOption,
  IonSkeletonTextStub as IonSkeletonText,
  IonSpinnerStub as IonSpinner,
  IonTextStub as IonText,
  IonTitleStub as IonTitle,
  IonToggleStub as IonToggle,
  IonFooterStub as IonFooter,
  IonToolbarStub as IonToolbar,
  ActionSheetControllerStub as ActionSheetController,
  AlertControllerStub as AlertController,
  MenuControllerStub as MenuController,
  ModalControllerStub as ModalController,
  ToastControllerStub as ToastController,
  PlatformStub as Platform,
};
