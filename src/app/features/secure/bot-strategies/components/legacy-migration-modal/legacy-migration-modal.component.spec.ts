import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ModalController } from '@ionic/angular/standalone';
import { migrateLegacyPair, type IExchangePair } from '@syldel/trading-shared-types';
import {
  LegacyMigrationModalComponent,
  type LegacyMigrationResult,
} from './legacy-migration-modal.component';

/**
 * La migration se montre, puis s'écrit — jamais l'inverse. La traduction
 * elle-même est éprouvée dans les types partagés (`strategy-migration.spec.ts`) ;
 * ce qui l'est ici, c'est que la modale montre **chacun** de ses choix et ne
 * rend la paire migrée qu'une fois acceptée.
 */
const LEGACY_PAIR = {
  name: 'BTC',
  ratio: 12,
  interval: '60',
  enabled: true,
  strategy: {
    name: 'Breakout',
    shortname: 'advanced-rules',
    rules: { long: { entry: { type: 'logical', operator: 'AND', conditions: [] } } },
    protective: {
      enabled: false,
      entries: [
        {
          tpsl: 'sl',
          anchor: { source: 'ENTRY' },
          distance: { unit: 'ATR', value: 1.5 },
          sizePercent: 100,
        },
      ],
    },
  },
} as unknown as IExchangePair;

describe('LegacyMigrationModalComponent', () => {
  let fixture: ComponentFixture<LegacyMigrationModalComponent>;
  let component: LegacyMigrationModalComponent;
  let modalCtrl: { dismissed: { data: unknown; role?: string }[] };

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [LegacyMigrationModalComponent] });
    modalCtrl = TestBed.inject(ModalController) as unknown as typeof modalCtrl;
    modalCtrl.dismissed.length = 0;

    fixture = TestBed.createComponent(LegacyMigrationModalComponent);
    component = fixture.componentInstance;
    fixture.componentRef.setInput('pair', LEGACY_PAIR);
    fixture.detectChanges();
  });

  it('lists every change the migration makes, as written by the shared migration', () => {
    const shown = Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll('.changes ion-label'),
    ).map((label) => label.textContent?.trim());

    expect(shown).toEqual(migrateLegacyPair(LEGACY_PAIR).changes);
    // Le plus important à lire : des protections qui ne seront plus posées.
    expect(shown.join('\n')).toContain('The protective group was disabled');
  });

  it('gives back the migrated pair once accepted', () => {
    component.confirm();

    const result = modalCtrl.dismissed.at(-1);
    expect(result?.role).toBe('confirm');
    expect((result?.data as LegacyMigrationResult).pair).toEqual(
      migrateLegacyPair(LEGACY_PAIR).pair,
    );
  });

  it('gives back nothing when dismissed', () => {
    component.dismiss();

    expect(modalCtrl.dismissed.at(-1)).toEqual({ data: null, role: 'cancel' });
  });
});
