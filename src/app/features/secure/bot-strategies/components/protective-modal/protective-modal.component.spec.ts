import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { ModalController } from '@ionic/angular/standalone';
import type { TradingPair } from '@models/user.interface';
import type { PriceAnchor, ProtectiveOrderEntry, RuleNode } from '@syldel/trading-shared-types';
import { ProtectionListEditorComponent } from '../protection-list-editor/protection-list-editor.component';
import { ProtectiveModalComponent, type ProtectiveModalResult } from './protective-modal.component';

/**
 * ============================================================================
 * OUVRIR PUIS SAUVER NE DOIT RIEN DÉTRUIRE
 *
 * La conversion elle-même est éprouvée dans
 * `domain/protective-entry-form.util.spec.ts`. Ce qui est éprouvé **ici**, c'est
 * le câblage : que le formulaire transporte réellement ce qu'il n'affiche pas,
 * et que `save()` passe par la conversion au lieu de recopier ses trois champs.
 *
 * C'est la leçon des mutations : une fonction pure juste, branchée à moitié,
 * donne exactement le même défaut qu'avant.
 * ============================================================================
 */

const ENTRY_CONDITION: RuleNode = {
  type: 'comparison',
  left: { type: 'price', field: 'close' },
  operator: 'GT',
  right: { type: 'number', value: 30000 },
};

/** Une protection réglée à la main, comme seule l'édition directe permet. */
const HAND_TUNED: ProtectiveOrderEntry = {
  tpsl: 'sl',
  anchor: {
    source: 'EXPRESSION',
    expression: { type: 'indicator', name: 'ema', period: 20 },
  },
  distance: { unit: 'ATR', value: 1.2 },
  sizePercent: 60,
  followMode: 'TIGHTEN_ONLY',
  boundedByEntry: true,
  condition: ENTRY_CONDITION,
};

/**
 * Une paire dont le côté long porte ces protections (trading-shared-types
 * 0.36.0). `short` absent : le côté short n'a pas de bloc du tout.
 */
const pairWith = (
  entries: ProtectiveOrderEntry[],
  short?: ProtectiveOrderEntry[],
): TradingPair => ({
  name: 'BTC',
  ratio: 1,
  enabled: true,
  interval: '15',
  strategy: {
    name: 'Advanced Logical Rules',
    shortname: 'advanced-rules',
    exitBehavior: 'STRATEGY_SIGNAL',
    long: { protective: entries },
    ...(short ? { short: { protective: short } } : {}),
  },
});

describe('ProtectiveModalComponent — what saving preserves', () => {
  let fixture: ComponentFixture<ProtectiveModalComponent>;
  let component: ProtectiveModalComponent;
  let modalCtrl: { dismissed: { data: unknown; role?: string }[] };

  function mount(pair: TradingPair): void {
    fixture = TestBed.createComponent(ProtectiveModalComponent);
    component = fixture.componentInstance;
    fixture.componentRef.setInput('pair', pair);
    fixture.detectChanges();
  }

  /**
   * La liste du côté affiché, telle que la modale la rend : depuis l'étape 4b, ses cartes et ses
   * sommes vivent dans `ProtectionListEditorComponent`. Un rendu seulement quand le côté a changé,
   * pour que la nouvelle liste lui soit parvenue : en rendre un à chaque appel, après un `setValue`
   * qui ne notifie rien, ferait vérifier une vue qu'Angular n'a pas rafraîchie (NG0100).
   */
  function editor(): ProtectionListEditorComponent {
    const find = (): ProtectionListEditorComponent =>
      fixture.debugElement.query(By.directive(ProtectionListEditorComponent)).componentInstance;
    if (find().side() !== component.side()) fixture.detectChanges();
    return find();
  }

  /** La paire telle qu'elle partirait vers le compte utilisateur. */
  function saved(): TradingPair {
    component.save();
    return (modalCtrl.dismissed.at(-1)?.data as ProtectiveModalResult).pair;
  }

  const savedEntries = () => saved().strategy?.long?.protective ?? [];

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [ProtectiveModalComponent] });

    modalCtrl = TestBed.inject(ModalController) as unknown as typeof modalCtrl;
    modalCtrl.dismissed.length = 0;
  });

  it('gives back an untouched entry when nothing is edited', () => {
    mount(pairWith([HAND_TUNED]));

    expect(savedEntries()[0]).toEqual(HAND_TUNED);
  });

  it('keeps the anchor while the multiplier is edited', () => {
    mount(pairWith([HAND_TUNED]));

    editor().entryGroup(0).controls.distanceValue.setValue('3.5');

    expect(savedEntries()[0].anchor).toEqual({
      source: 'EXPRESSION',
      expression: { type: 'indicator', name: 'ema', period: 20 },
    });
    expect(savedEntries()[0].distance?.value).toBe(3.5);
  });

  it('keeps the condition the bot evaluates before placing the protection', () => {
    mount(pairWith([HAND_TUNED]));

    editor().entryGroup(0).controls.sizePercent.setValue(45);

    expect(savedEntries()[0].condition).toEqual(ENTRY_CONDITION);
  });

  it('keeps the follow mode and the bound', () => {
    mount(pairWith([HAND_TUNED]));

    expect(savedEntries()[0].followMode).toBe('TIGHTEN_ONLY');
    expect(savedEntries()[0].boundedByEntry).toBe(true);
  });

  // Le drapeau d'un groupe a disparu avec le groupe (0.36.0) ; celui d'une
  // entrée ne doit pas se rallumer en passant.
  it('leaves a disabled entry disabled', () => {
    mount(pairWith([{ ...HAND_TUNED, enabled: false }]));

    expect(savedEntries()[0].enabled).toBe(false);
  });

  // Éditable depuis le 2026-11-23, quand le bot a commencé à le respecter.
  describe('turning an entry off and on', () => {
    it('saves an entry switched off as disabled, and one switched back on as enabled', () => {
      mount(pairWith([{ ...HAND_TUNED, enabled: false }, HAND_TUNED]));

      editor().entryGroup(0).controls.enabled.setValue(true);
      editor().entryGroup(1).controls.enabled.setValue(false);

      const [first, second] = savedEntries();
      expect(first.enabled).toBe(true);
      expect(second.enabled).toBe(false);
    });

    // Le bot ne pose pas une entrée éteinte : elle ne prend aucune part de la
    // position, et garder un jeu de réserve éteint ne doit pas bloquer.
    it('leaves a disabled entry out of the size total', () => {
      mount(
        pairWith([
          { ...HAND_TUNED, sizePercent: 80 },
          { ...HAND_TUNED, sizePercent: 60, enabled: false },
        ]),
      );

      expect(editor().slSum()).toBe(80);
      expect(component.entries.valid).toBe(true);

      editor().entryGroup(1).controls.enabled.setValue(true);
      editor().onEntriesChanged();

      expect(editor().slSum()).toBe(140);
      expect(component.entries.errors?.['slSumExceeds100']).toBeTruthy();
    });
  });

  describe('the side shown', () => {
    const SHORT_STOP: ProtectiveOrderEntry = {
      tpsl: 'sl',
      anchor: { source: 'ENTRY' },
      distance: { unit: 'ATR', value: 3 },
      sizePercent: 100,
      followMode: 'FIXED',
      boundedByEntry: false,
    };

    it('opens on the long side, and edits only it', () => {
      mount(pairWith([HAND_TUNED], [SHORT_STOP]));

      expect(component.side()).toBe('long');
      editor().entryGroup(0).controls.sizePercent.setValue(45);

      expect(saved().strategy?.long?.protective?.[0].sizePercent).toBe(45);
      expect(saved().strategy?.short?.protective).toEqual([SHORT_STOP]);
    });

    it('edits the short side once it is selected, and leaves the long side as it was', () => {
      mount(pairWith([HAND_TUNED], [SHORT_STOP]));

      component.selectSide('short');
      editor().entryGroup(0).controls.sizePercent.setValue(30);

      expect(saved().strategy?.short?.protective?.[0].sizePercent).toBe(30);
      expect(saved().strategy?.long?.protective).toEqual([HAND_TUNED]);
    });

    // Un stop de short se pose au-dessus de son ancre, un take-profit dessous :
    // l'onglet Short montrait l'inverse, le cas d'un long.
    it('places a stop above its anchor and a take-profit below it on the short side', () => {
      mount(pairWith([HAND_TUNED], [SHORT_STOP, { ...SHORT_STOP, tpsl: 'tp' }]));

      expect(editor().isAbove(0)).toBe(false); // le SL du côté long
      component.selectSide('short');

      expect(editor().isAbove(0)).toBe(true);
      expect(editor().isAbove(1)).toBe(false);
    });

    // Ne pas s'ouvrir sur une liste vide quand seul le short est réglé.
    it('opens on the short side when only it has protections', () => {
      mount(pairWith([], [SHORT_STOP]));

      expect(component.side()).toBe('short');
    });

    // Un bloc vide et un bloc absent ne disent pas la même chose au bot : le
    // premier retire les SL/TP qu'il a posés, le second laisse la position nue
    // par configuration. Écrire un bloc vide qui n'existait pas changerait ce
    // qu'il fait.
    it('writes no block for a side that never had one and is left empty', () => {
      mount(pairWith([HAND_TUNED]));

      expect(saved().strategy?.short).toBeUndefined();
    });

    it('writes an emptied side as an empty list', () => {
      mount(pairWith([HAND_TUNED], [SHORT_STOP]));

      component.selectSide('short');
      editor().removeEntry(0);

      expect(saved().strategy?.short?.protective).toEqual([]);
    });

    it('blocks saving while the side not shown has an error', () => {
      mount(pairWith([HAND_TUNED], [SHORT_STOP]));

      component.selectSide('short');
      editor().entryGroup(0).controls.sizePercent.setValue(250);
      component.selectSide('long');
      component.save();

      expect(component.sideInvalid('short')).toBe(true);
      expect(modalCtrl.dismissed).toHaveLength(0);
    });

    it('removes the protections of both sides when cleared', () => {
      mount(pairWith([HAND_TUNED], [SHORT_STOP]));

      component.clearStrategy();
      const cleared = (modalCtrl.dismissed.at(-1)?.data as ProtectiveModalResult).pair;

      expect(cleared.strategy?.long).toBeUndefined();
      expect(cleared.strategy?.short).toBeUndefined();
      expect(cleared.strategy?.exitBehavior).toBe('STRATEGY_SIGNAL');
    });
  });

  it('tells two entries apart instead of carrying one onto the other', () => {
    // Le transporté voyage dans la ligne : si l'indice glissait, la deuxième
    // protection hériterait de l'ancre de la première.
    const other: ProtectiveOrderEntry = {
      tpsl: 'tp',
      anchor: { source: 'MARKET' },
      distance: { unit: 'ATR', value: 4 },
      sizePercent: 100,
      followMode: 'FREE',
      boundedByEntry: false,
    };
    mount(pairWith([HAND_TUNED, other]));

    expect(savedEntries()[0]).toEqual(HAND_TUNED);
    expect(savedEntries()[1]).toEqual(other);
  });

  it('keeps the remaining entry intact when the first is removed', () => {
    const other: ProtectiveOrderEntry = {
      tpsl: 'tp',
      anchor: { source: 'MARKET' },
      distance: { unit: 'ATR', value: 4 },
      sizePercent: 100,
      followMode: 'FREE',
      boundedByEntry: false,
    };
    mount(pairWith([HAND_TUNED, other]));

    editor().removeEntry(0);

    expect(savedEntries()).toEqual([other]);
  });

  it('writes the anchor the bot was already applying on a legacy entry', () => {
    // Une entrée écrite par un build précédent n'a pas d'ancre. Le bot lui
    // applique `ENTRY` ; l'écrire ne déplace rien et honore le type.
    const legacy = {
      tpsl: 'tp',
      distance: { unit: 'ATR', value: 2 },
      sizePercent: 100,
    } as ProtectiveOrderEntry;
    mount(pairWith([legacy]));

    expect(savedEntries()[0].anchor).toEqual({ source: 'ENTRY' });
  });

  it('drops the retired label field on the way out', () => {
    // Le vestige réellement trouvé sur le compte. Aucun cast : le type dit
    // qu'une entrée stockée peut porter davantage que ce que ce build modélise.
    const vestige: ProtectiveOrderEntry & { label: string } = {
      tpsl: 'sl',
      anchor: { source: 'ENTRY' },
      distance: { unit: 'ATR', value: 1.5 },
      sizePercent: 60,
      label: '',
    };
    mount(pairWith([vestige]));

    expect(savedEntries()[0]).not.toHaveProperty('label');
    expect(savedEntries()[0].sizePercent).toBe(60);
  });

  it('writes a number for what a number input hands back as a string', () => {
    mount(pairWith([HAND_TUNED]));

    editor().entryGroup(0).controls.sizePercent.setValue('40');

    expect(savedEntries()[0].sizePercent).toBe(40);
  });

  it('refuses to save an emptied multiplier rather than writing a broken entry', () => {
    mount(pairWith([HAND_TUNED]));

    editor().entryGroup(0).controls.distanceValue.setValue('');
    component.save();

    expect(modalCtrl.dismissed).toHaveLength(0);
  });

  it('refuses to save a size outside its bounds', () => {
    // Deuxième angle sur le même garde-fou : un champ rempli mais hors bornes
    // ne se détecte pas comme un champ vide.
    mount(pairWith([HAND_TUNED]));

    editor().entryGroup(0).controls.sizePercent.setValue(250);
    component.save();

    expect(modalCtrl.dismissed).toHaveLength(0);
  });

  describe('what the anchor modal hands back', () => {
    /** Une modale qui rend ce qu'on lui dit de rendre, sans rien afficher. */
    function anchorModalReturning(data: PriceAnchor | null, role: string) {
      vi.spyOn(
        TestBed.inject(ModalController) as unknown as {
          create: () => Promise<unknown>;
        },
        'create',
      ).mockResolvedValue({
        present: async () => {},
        onDidDismiss: async () => ({ data, role }),
      });
    }

    it('applies the anchor the modal hands back', async () => {
      mount(pairWith([HAND_TUNED]));
      anchorModalReturning({ source: 'MARKET' }, 'confirm');

      await editor().openAnchorEditor(0);

      expect(savedEntries()[0].anchor).toEqual({ source: 'MARKET' });
    });

    it('keeps the anchor untouched when the modal is dismissed', async () => {
      mount(pairWith([HAND_TUNED]));
      anchorModalReturning(null, 'cancel');

      await editor().openAnchorEditor(0);

      expect(savedEntries()[0].anchor).toEqual(HAND_TUNED.anchor);
    });
  });

  describe('what the modal says about the configuration entered', () => {
    // Le verdict n'est pas recalcule ici : c'est `adviseProtection`, la meme
    // fonction dont le bot journalise la sortie. Ce qui est eprouve, c'est le
    // branchement — et surtout qu'il juge **chaque** entree, pas la premiere.
    it('grades a ratcheting stop as standard, in green', () => {
      mount(pairWith([HAND_TUNED]));

      expect(editor().advice(0)!.level).toBe('standard');
      expect(editor().adviceColor(0)).toBe('success');
    });

    it('grades a stop that can only loosen as runaway, in red', () => {
      mount(pairWith([HAND_TUNED]));

      editor().entryGroup(0).controls.followMode.setValue('WIDEN_ONLY');
      editor().entryGroup(0).controls.boundedByEntry.setValue(false);

      expect(editor().advice(0)!.level).toBe('runaway');
      expect(editor().adviceColor(0)).toBe('danger');
      expect(editor().advice(0)!.message).toContain('loosen');
    });

    it('grades a free stop as caution, in amber', () => {
      mount(pairWith([HAND_TUNED]));

      editor().entryGroup(0).controls.followMode.setValue('FREE');
      editor().entryGroup(0).controls.boundedByEntry.setValue(false);

      expect(editor().advice(0)!.level).toBe('caution');
      expect(editor().adviceColor(0)).toBe('warning');
    });

    it('judges each entry on its own, never the first one twice', () => {
      const runaway: ProtectiveOrderEntry = {
        tpsl: 'sl',
        anchor: { source: 'ENTRY' },
        distance: { unit: 'ATR', value: 1 },
        sizePercent: 100,
        followMode: 'WIDEN_ONLY',
        boundedByEntry: false,
      };
      mount(pairWith([HAND_TUNED, runaway]));

      expect(editor().adviceColor(0)).toBe('success');
      expect(editor().adviceColor(1)).toBe('danger');
    });

    it('follows the anchor as well as the mode', () => {
      // `MARKET` + `WIDEN_ONLY` a sa propre phrase : c'est l'ancre qui fuit,
      // pas seulement le mode.
      mount(pairWith([HAND_TUNED]));

      editor().entryGroup(0).controls.anchor.setValue({ source: 'MARKET' });
      editor().entryGroup(0).controls.followMode.setValue('WIDEN_ONLY');
      editor().entryGroup(0).controls.boundedByEntry.setValue(false);

      expect(editor().advice(0)!.code).toBe('MARKET_ANCHOR_RUNS_AWAY');
    });
  });

  it('adds a new entry carrying the default anchor', () => {
    mount(pairWith([]));

    editor().addEntry('sl');

    // Les trois defauts sont ecrits noir sur blanc : une configuration doit
    // continuer a produire le meme prix si les defauts du bot changent.
    expect(savedEntries()[0]).toEqual({
      tpsl: 'sl',
      anchor: { source: 'ENTRY' },
      distance: { unit: 'ATR', value: 1.5 },
      sizePercent: 100,
      followMode: 'FIXED',
      boundedByEntry: false,
    });
  });
});
