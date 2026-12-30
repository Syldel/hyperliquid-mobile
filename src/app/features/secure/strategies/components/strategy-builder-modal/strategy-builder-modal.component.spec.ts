import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import {
  AlertController,
  IonContent,
  ModalController,
  ToastController,
} from '@ionic/angular/standalone';
import { BotService } from '@services/bot.service';
import type {
  IExchangeStrategy,
  LogicalGroup,
  Operand,
  RuleNode,
  StrategyRules,
  StrategyValidationResult,
} from '@syldel/trading-shared-types';
import { of, Subject, throwError } from 'rxjs';
import {
  emptyBlock,
  STRATEGY_DOCUMENT_SCHEMA_VERSION,
  withBlockRules,
  type StrategyDocument,
} from '../../models/strategy-document.model';
import { latentEntryGroup } from '../../../bot-strategies/components/order-editor/latent-list.form';
import { protectiveEntryGroup } from '../../../bot-strategies/components/order-editor/protection-list.form';
import type { SaveOutcome } from '../../domain/library-sync.util';
import { StrategyLibraryService } from '../../services/strategy-library.service';
import { StrategyBuilderModalComponent } from './strategy-builder-modal.component';

/**
 * Le composant est testé pour son seul enchaînement à risque : enregistrer,
 * puis demander le verdict du bot. C'est le point où une stratégie part vers
 * l'extérieur, et où « enregistrer un brouillon » ne doit jamais dépendre d'une
 * validation — deux règles faciles à casser sans que rien ne le signale.
 */
const filledGroup: LogicalGroup = {
  type: 'logical',
  operator: 'AND',
  conditions: [
    {
      type: 'comparison',
      left: { type: 'price', field: 'close' },
      operator: 'GT',
      right: { type: 'number', value: 1 },
    },
  ],
};

/** Deux conditions contraires : jamais vraies ensemble. */
const above: RuleNode = {
  type: 'comparison',
  left: { type: 'price', field: 'close' },
  operator: 'GT',
  right: { type: 'number', value: 100 },
};
const below: RuleNode = { ...above, operator: 'LTE' };

function document(rules: StrategyRules): StrategyDocument {
  return {
    id: 'st_1',
    name: 'Breakout',
    block: withBlockRules(emptyBlock(), rules),
    createdAt: 1,
    updatedAt: 1,
    schemaVersion: STRATEGY_DOCUMENT_SCHEMA_VERSION,
  };
}

describe('StrategyBuilderModalComponent save flow', () => {
  let fixture: ComponentFixture<StrategyBuilderModalComponent>;
  let component: StrategyBuilderModalComponent;
  let modalCtrl: { dismissed: { data: unknown; role?: string }[] };
  let toastCtrl: { messages: string[] };
  let validated: IExchangeStrategy[];
  let saved: StrategyDocument[];
  let validationResult: StrategyValidationResult;
  let validationFails: boolean;
  let saveFails: boolean;
  /** Ce que chaque enregistrement a dit remplacer. */
  let reads: (StrategyDocument | null)[];
  /** La réponse de la bibliothèque, quand elle n'est pas « rangé à sa place ». */
  let outcomeOf: ((doc: StrategyDocument) => SaveOutcome) | null;
  let alerts: { header: string; message: string }[];
  let alertRole: string;

  function mount(rules: StrategyRules, isNew = false): void {
    fixture = TestBed.createComponent(StrategyBuilderModalComponent);
    component = fixture.componentInstance;
    fixture.componentRef.setInput('initialDocument', document(rules));
    fixture.componentRef.setInput('isNew', isNew);
    fixture.detectChanges();
  }

  /**
   * Le texte de chaque élément trouvé, un espace entre deux morceaux : à l'écran, c'est la mise en
   * page qui les sépare, et `textContent` les colle.
   */
  function text(selector: string): string[] {
    fixture.detectChanges();
    return [...(fixture.nativeElement as HTMLElement).querySelectorAll(selector)].map((element) => {
      const parts: string[] = [];
      const walker = globalThis.document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) parts.push(walker.currentNode.textContent ?? '');
      return parts.join(' ').replace(/\s+/g, ' ').trim();
    });
  }

  async function press(selector: string, index = 0): Promise<void> {
    fixture.detectChanges();
    const found = (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLElement>(selector);
    found[index].click();
    await fixture.whenStable();
  }

  /** Range des ordres déjà réglés sur le côté long, comme leur fiche le ferait. */
  function withProtections(...entries: Parameters<typeof protectiveEntryGroup>[0][]): void {
    for (const entry of entries) {
      component.protections.controls.long.push(protectiveEntryGroup(entry));
    }
    component.onOrderChanged({ side: 'long', list: 'protective', index: 0 });
  }

  function withLatents(...entries: Parameters<typeof latentEntryGroup>[0][]): void {
    for (const entry of entries) component.latents.controls.long.push(latentEntryGroup(entry));
    component.onOrderChanged({ side: 'long', list: 'latent', index: 0 });
  }

  beforeEach(() => {
    validated = [];
    saved = [];
    validationResult = { valid: true, issues: [] };
    validationFails = false;
    saveFails = false;
    reads = [];
    outcomeOf = null;
    alerts = [];
    alertRole = 'cancel';

    TestBed.configureTestingModule({
      imports: [StrategyBuilderModalComponent],
      providers: [
        {
          provide: BotService,
          useValue: {
            ruleBuilderGrammar: signal(null),
            distanceUnits: () => [],
            indicators: signal([]),
            getExchangeFormMetadata: () => of({}),
            validateStrategy: (strategy: IExchangeStrategy) => {
              validated.push(strategy);
              return validationFails
                ? throwError(() => new Error('offline'))
                : of(validationResult);
            },
          },
        },
        {
          provide: StrategyLibraryService,
          useValue: {
            save: async (
              doc: StrategyDocument,
              read: StrategyDocument | null,
            ): Promise<SaveOutcome> => {
              if (saveFails) throw new Error('no wallet');
              saved.push(doc);
              reads.push(read);
              return outcomeOf?.(doc) ?? { kind: 'written', document: doc };
            },
          },
        },
        {
          provide: AlertController,
          useValue: {
            create: async (options: { header: string; message: string }) => {
              alerts.push(options);
              return {
                present: async () => {},
                onDidDismiss: async () => ({ role: alertRole }),
              };
            },
          },
        },
      ],
    });

    modalCtrl = TestBed.inject(ModalController) as unknown as typeof modalCtrl;
    modalCtrl.dismissed.length = 0;

    toastCtrl = TestBed.inject(ToastController) as unknown as typeof toastCtrl;
    toastCtrl.messages.length = 0;
  });

  // Décision « brouillon autorisé » : enregistrer ne dépend jamais du verdict.
  it('saves an incomplete draft and closes, without asking the bot', async () => {
    mount({ long: { entry: { type: 'logical', operator: 'AND', conditions: [] } } });

    await component.save();

    expect(saved).toHaveLength(1);
    expect(validated).toEqual([]);
    expect(modalCtrl.dismissed.at(-1)?.role).toBe('confirm');
  });

  it('asks the bot once the strategy has something to evaluate, then closes', async () => {
    mount({ long: { entry: filledGroup } });

    await component.save();

    expect(saved).toHaveLength(1);
    expect(validated).toHaveLength(1);
    expect(modalCtrl.dismissed.at(-1)?.role).toBe('confirm');
  });

  // `shortname` est la clé sur laquelle le bot aiguille : toute autre valeur
  // lui ferait ignorer l'arbre de règles en silence.
  it('sends the strategy under the shortname the bot dispatches on', async () => {
    mount({ long: { entry: filledGroup } });

    await component.save();

    expect(validated[0].shortname).toBe('advanced-rules');
    expect(validated[0].name).toBe('Breakout');
    // Forme par côté (0.36.0) : les règles deviennent les signaux, activés.
    expect(validated[0].long).toEqual({ signals: { enabled: true, entry: filledGroup } });
    expect(validated[0].exitBehavior).toBe('STRATEGY_SIGNAL');
  });

  // Étape 4b : les protections éditées ici font partie du bloc rangé et jugé par le bot.
  it('saves and sends the protections edited in the builder', async () => {
    mount({ long: { entry: filledGroup } });

    withProtections({ tpsl: 'sl', sizePercent: 100 });
    await component.save();

    expect(saved[0]?.block.long?.protective).toHaveLength(1);
    expect(validated[0]?.long?.protective?.[0]).toMatchObject({ tpsl: 'sl', sizePercent: 100 });
  });

  // Une valeur hors bornes ne décrit aucun ordre : ni rangée, ni envoyée, et dite.
  it('saves nothing while a protection is invalid, and says why', async () => {
    mount({ long: { entry: filledGroup } });

    withProtections({ tpsl: 'sl', sizePercent: 250 });
    await component.save();

    expect(saved).toEqual([]);
    expect(validated).toEqual([]);
    expect(toastCtrl.messages.at(-1)).toContain('Not saved');
    expect(text('.issue')[0]).toBe('Long · Stop loss #1 Size: between 1 and 100%');
    expect(modalCtrl.dismissed).toEqual([]);
  });

  describe('the 100% limit on the protections of a side', () => {
    // Le bot n'en pose jamais qu'un : c'est la stratégie d'essai d'ETH, que le builder refusait.
    it('saves two take-profits of 100% that opposite conditions keep apart, and warns', async () => {
      mount({ long: { entry: filledGroup } });
      withProtections(
        { tpsl: 'tp', sizePercent: 100, condition: above },
        { tpsl: 'tp', sizePercent: 100, condition: below },
      );

      expect(text('.notice')).toHaveLength(1);
      expect(text('.notice')[0]).toContain('Can reach 200% when their conditions hold together');
      expect(text('.issues')).toEqual([]);

      await component.save();
      expect(saved[0]?.block.long?.protective).toHaveLength(2);
    });

    it('saves nothing while the stops without a condition exceed 100%, and says why', async () => {
      mount({ long: { entry: filledGroup } });
      withProtections(
        { tpsl: 'sl', sizePercent: 70 },
        { tpsl: 'sl', sizePercent: 50 },
        { tpsl: 'sl', sizePercent: 30, condition: above },
      );

      await component.save();

      expect(saved).toEqual([]);
      expect(text('.issue')).toHaveLength(1);
      expect(text('.issue')[0]).toContain('Long SL Orders without a condition total 120%');
    });

    // Une cible de repli, sans condition, a sa place derrière des cibles conditionnelles.
    it('leaves room for a take-profit without a condition next to conditional ones', async () => {
      mount({ long: { entry: filledGroup } });
      withProtections(
        { tpsl: 'tp', sizePercent: 100, condition: above },
        { tpsl: 'tp', sizePercent: 40 },
      );

      await component.addOrder('long', 'tp');

      expect(component.protections.controls.long.at(2).controls.sizePercent.value).toBe(60);
      expect(component.protections.valid).toBe(true);
    });

    it('stays silent while the shares fit, conditional ones included', () => {
      mount({ long: { entry: filledGroup } });
      withProtections(
        { tpsl: 'sl', sizePercent: 50 },
        { tpsl: 'sl', sizePercent: 50, condition: above },
      );

      expect(text('.notice')).toEqual([]);
      expect(text('.bar')).toEqual(['SL 50% + 50% if']);
    });
  });

  // Étape 4c : les latents édités ici font partie du bloc rangé et jugé par le bot.
  it('saves and sends the latent entries edited in the builder', async () => {
    mount({ long: { entry: filledGroup } });

    withLatents({ sizePercent: 50 });
    await component.save();

    expect(saved[0]?.block.long?.latent).toHaveLength(1);
    expect(validated[0]?.long?.latent?.[0]).toEqual({
      orderType: 'limit',
      anchor: { source: 'MARKET' },
      distance: { unit: 'ATR', value: 1 },
      sizePercent: 50,
    });
  });

  // Même règle que pour les protections, et c'est celle du bot : les latents sans condition sont
  // toujours au carnet ensemble ; les autres se partagent l'allocation à chaque passage.
  describe('the 100% limit on the latent entries of a side', () => {
    it('saves two entries of 100% that conditions command, and warns', async () => {
      mount({ long: { entry: filledGroup } });
      withLatents({ sizePercent: 100, condition: above }, { sizePercent: 100, condition: below });

      expect(text('.notice')).toHaveLength(1);
      expect(text('.bar')).toEqual(['Latents 2 × 100% if']);

      await component.save();
      for (const block of [saved[0]?.block, validated[0]]) {
        expect(block?.long?.latent?.map((entry) => entry.sizePercent)).toEqual([100, 100]);
      }
    });

    it('saves nothing while the entries without a condition exceed 100%, and says why', async () => {
      mount({ long: { entry: filledGroup } });
      withLatents({ sizePercent: 60 }, { sizePercent: 50 }, { sizePercent: 30, condition: above });

      await component.save();

      expect(saved).toEqual([]);
      expect(validated).toEqual([]);
      expect(text('.issue')[0]).toContain('Long Latents Orders without a condition total 110%');
      expect(modalCtrl.dismissed).toEqual([]);
    });

    // Un latent ajouté ici n'a pas de condition : seuls les autres sans condition lui prennent de la place.
    it('leaves room for an entry without a condition next to conditional ones', async () => {
      mount({ long: { entry: filledGroup } });
      withLatents({ sizePercent: 100, condition: above }, { sizePercent: 40 });

      await component.addOrder('long', 'latent');

      expect(component.latents.controls.long.at(2).controls.sizePercent.value).toBe(60);
      expect(component.latents.valid).toBe(true);
    });
  });

  /**
   * La vue d'ensemble montre toute la stratégie, et chaque ligne ouvre une fiche. Ce qui se perdait
   * dans une page de treize écrans ne doit pas se perdre derrière une fiche : une anomalie reste
   * visible d'en haut, et mène à l'endroit où elle se corrige.
   */
  describe('the overview and its sheets', () => {
    const title = () => text('ion-title')[0];

    it('gives every rule branch and every order a line', () => {
      mount({ long: { entry: filledGroup } });
      withLatents({ sizePercent: 100, condition: above });
      withProtections({ tpsl: 'tp', sizePercent: 50 }, { tpsl: 'sl', enabled: false });

      expect(text('app-strategy-side:first-of-type .row')).toEqual([
        'Entry close > 1',
        'Exit No exit rules Exits on the first candle where the entry is no longer true',
        'Buy 100% at Market price − 1×ATR if close > 100',
        'TP 50% at Entry price + 1.5×ATR Fixed',
        'SL Off · 100% at Entry price − 1.5×ATR Fixed',
      ]);
    });

    it('opens an order from its line, and comes back where the overview was', async () => {
      mount({ long: { entry: filledGroup } });
      withProtections({ tpsl: 'tp', sizePercent: 50 }, { tpsl: 'sl' });
      const scroller = (
        fixture.debugElement.query(By.directive(IonContent)).componentInstance as unknown as {
          scroller: { scrollTop: number };
        }
      ).scroller;
      scroller.scrollTop = 560;

      await press('.row', 3);
      expect(title()).toBe('Long · Stop loss #2');
      await fixture.whenStable();
      expect(scroller.scrollTop).toBe(0);

      component.cancel();
      await fixture.whenStable();
      expect(title()).toBe('Edit strategy');
      expect(scroller.scrollTop).toBe(560);
      expect(modalCtrl.dismissed).toEqual([]);
    });

    // Un bouton éteint se peint à moitié transparent : son vert terni passait pour une mauvaise couleur,
    // et rien ne disait pourquoi on ne pouvait plus ajouter.
    describe('the buttons that add an order', () => {
      const additions = () => text('app-strategy-side:first-of-type .additions > *');
      const addButtons = () => text('app-strategy-side:first-of-type .additions ion-button');

      it('says how much is taken in place of the button once a kind has no room left', () => {
        mount({ long: { entry: filledGroup } });
        withLatents({ sizePercent: 100 });
        withProtections({ tpsl: 'tp', sizePercent: 50 }, { tpsl: 'tp', sizePercent: 50 });

        expect(additions()).toEqual(['Latent 100%', 'TP 100%', 'SL']);
        expect(addButtons()).toEqual(['SL']);
      });

      it('never rounds a total beyond the limit down to 100%', () => {
        mount({ long: { entry: filledGroup } });
        withProtections({ tpsl: 'sl', sizePercent: 70 }, { tpsl: 'sl', sizePercent: 50 });

        expect(additions()).toEqual(['Latent', 'TP', 'SL 120%']);
      });

      // Ni l'un ni l'autre ne prend de place à un ordre neuf, qui n'a pas de condition.
      it('keeps the button next to orders that wait for a condition or are off', () => {
        mount({ long: { entry: filledGroup } });
        withLatents({ sizePercent: 100, condition: above });
        withProtections(
          { tpsl: 'tp', sizePercent: 60 },
          { tpsl: 'tp', sizePercent: 40, condition: above },
          { tpsl: 'sl', sizePercent: 100, enabled: false },
        );

        expect(addButtons()).toEqual(['Latent', 'TP', 'SL']);
      });
    });

    it('opens a new order at once', async () => {
      mount({ long: { entry: filledGroup } });

      await component.addOrder('short', 'sl');

      expect(title()).toBe('Short · Stop loss #1');
      expect(component.store.block().short?.protective).toHaveLength(1);
    });

    // La corbeille prend la place de Save : un doigt qui la vise par habitude ne doit rien perdre.
    it.each([
      ['cancel', 2, 'Long · Stop loss #1'],
      ['destructive', 1, 'Edit strategy'],
    ])('removes an order only once confirmed (%s)', async (role, left, screen) => {
      mount({ long: { entry: filledGroup } });
      withProtections({ tpsl: 'sl', sizePercent: 60 }, { tpsl: 'sl', sizePercent: 40 });
      await component.showOrder({ side: 'long', list: 'protective', index: 0 });
      alertRole = role;

      const target = component.removable();
      if (target) await component.remove(target);

      expect(alerts[0].header).toBe('Remove Long · Stop loss #1?');
      expect(component.store.block().long?.protective).toHaveLength(left);
      expect(title()).toBe(screen);
      expect(component.store.block().long?.protective?.at(-1)?.sizePercent).toBe(40);
    });

    it('goes back from a deep group to its branch, then to the overview', () => {
      const deep: LogicalGroup = { ...filledGroup, conditions: [filledGroup] };
      mount({ long: { entry: deep } });
      component.store.focus('rules.long.entry.conditions[0]');
      expect(title()).toBe('Condition group');

      component.cancel();
      expect(title()).toBe('Long entry');
      component.cancel();
      expect(title()).toBe('Edit strategy');
      expect(modalCtrl.dismissed).toEqual([]);
    });

    // Le bouton retour d'Android arrive par `canDismiss`, avec ce rôle : sur une fiche, il proposait
    // d'abandonner toute l'édition.
    it('takes the back button of the phone for the arrow while a sheet is open', async () => {
      mount({ long: { entry: filledGroup } });
      component.store.setName('Renamed');
      await component.showSettings();

      expect(await component.confirmDismiss('backdrop')).toBe(false);
      expect(alerts).toEqual([]);
      expect(title()).toBe('Edit strategy');

      await component.confirmDismiss('backdrop');
      expect(alerts).toHaveLength(1);
    });

    it('flags an order with a value out of bounds on its line and on top, and leads to it', async () => {
      mount({ long: { entry: filledGroup } });
      withProtections({ tpsl: 'tp', sizePercent: 50 }, { tpsl: 'sl', sizePercent: 250 });

      expect(text('.row .problem')).toEqual(['Size: between 1 and 100%']);
      await press('.issue');

      expect(title()).toBe('Long · Stop loss #2');
      // La fiche dit d'emblée ce qui la bloque, sans attendre qu'on touche au champ.
      expect(text('.hint--error')).toEqual(['Size: between 1 and 100%']);
    });

    describe('when the bot rejects an order', () => {
      const rejected = 'Logical group at strategy.long.protective[1].condition has no conditions.';

      beforeEach(async () => {
        validationResult = {
          valid: false,
          issues: [
            {
              code: 'EMPTY_LOGICAL_CONDITIONS',
              path: 'strategy.long.protective[1].condition',
              message: rejected,
            },
          ],
        } as StrategyValidationResult;
        mount({ long: { entry: filledGroup } });
        withProtections(
          { tpsl: 'tp', sizePercent: 50 },
          { tpsl: 'sl' },
          { tpsl: 'tp', sizePercent: 50 },
        );
        await component.save();
      });

      it('leads from the verdict to the order, and says it there too', async () => {
        expect(text('.issue')).toEqual([`Long · Stop loss #2 ${rejected}`]);
        await press('.issue');

        expect(title()).toBe('Long · Stop loss #2');
        expect(text('.sheet-problem')).toEqual([rejected]);
      });

      // Le rang 1 désigne désormais l'ordre suivant : il serait accusé à sa place.
      it('accuses no other order once one was removed from the list', () => {
        component.sheet.set({ side: 'long', list: 'protective', index: 0 });
        component.removable()?.action();
        component.sheet.set(null);

        expect(text('.issue')).toEqual([]);
        expect(text('.row .problem')).toEqual([]);
      });
    });

    it('leads from a rejected rule to the group that holds it, and marks its branch', async () => {
      validationResult = {
        valid: false,
        issues: [
          {
            code: 'MISSING_SUBFIELD',
            path: 'strategy.long.signals.entry.conditions[0].left',
            message: 'Indicator "adx" requires an explicit subField.',
          },
        ],
      } as StrategyValidationResult;
      mount({ long: { entry: filledGroup } });
      await component.save();

      expect(text('.row .problem')).toEqual(['Indicator "adx" requires an explicit subField.']);
      await press('.issue');
      expect(title()).toBe('Long entry');
      expect(text('.sheet-problem')).toHaveLength(1);
    });
  });

  // Un long et un short ne s'additionnent pas : chaque côté a ses 100 %. Le cas courant : les deux
  // ancrés sur la même moyenne, à conditions opposées.
  it('saves a latent of 100% on each side, held apart by opposite conditions', async () => {
    const sma: Operand = { type: 'indicator', name: 'sma', period: 20 };
    const latentWhen = (operator: 'GT' | 'LT') =>
      latentEntryGroup({
        orderType: 'limit',
        anchor: { source: 'EXPRESSION', expression: sma },
        distance: { unit: 'ATR', value: 0.1 },
        sizePercent: 100,
        condition: {
          type: 'comparison',
          left: { type: 'price', field: 'close' },
          operator,
          right: sma,
        },
      });
    mount({ long: { entry: filledGroup } });

    component.latents.controls.long.push(latentWhen('GT'));
    component.latents.controls.short.push(latentWhen('LT'));
    component.onOrderChanged({ side: 'long', list: 'latent', index: 0 });
    component.onOrderChanged({ side: 'short', list: 'latent', index: 0 });
    await component.save();

    expect(component.latents.valid).toBe(true);
    for (const block of [saved[0]?.block, validated[0]]) {
      expect(block?.long?.latent?.[0]).toMatchObject({
        sizePercent: 100,
        condition: { operator: 'GT' },
      });
      expect(block?.short?.latent?.[0]).toMatchObject({
        sizePercent: 100,
        condition: { operator: 'LT' },
      });
    }
  });

  it('keeps the modal open and surfaces the issues when the bot disagrees', async () => {
    validationResult = {
      valid: false,
      issues: [
        {
          code: 'MISSING_SUBFIELD',
          path: 'strategy.long.signals.entry.conditions[0].left',
          message: 'Indicator "adx" requires an explicit subField.',
        },
      ],
    };
    mount({ long: { entry: filledGroup } });

    await component.save();

    expect(saved).toHaveLength(1);
    expect(component.store.serverIssues()).toHaveLength(1);
    expect(modalCtrl.dismissed).toEqual([]);
  });

  it('still saves and closes when the bot cannot be reached', async () => {
    validationFails = true;
    mount({ long: { entry: filledGroup } });

    await component.save();

    expect(saved).toHaveLength(1);
    expect(modalCtrl.dismissed.at(-1)?.role).toBe('confirm');
    // Le document rendu à l'appelant est celui que la bibliothèque a écrit,
    // horodatage compris — pas une reconstruction du brouillon à l'écran.
    expect(modalCtrl.dismissed.at(-1)?.data).toBe(saved[0]);
  });

  /**
   * Le `catch` couvrait l'enregistrement **et** la validation, et annonçait
   * toujours « Saved. The bot could not be reached ». Quand c'était l'écriture
   * qui avait échoué, le message affirmait exactement le contraire de ce qui
   * venait de se passer — et la modale se fermait, emportant le travail que
   * la bibliothèque n'avait pas pris.
   */
  it('says nothing was written when saving fails, and keeps the work on screen', async () => {
    saveFails = true;
    mount({ long: { entry: filledGroup } });

    await component.save();

    expect(validated).toEqual([]);
    expect(modalCtrl.dismissed).toEqual([]);
    expect(toastCtrl.messages.at(-1)).toMatch(/not saved/i);
    expect(component.saving()).toBe(false);
  });

  /**
   * Le trou que ces deux tests ferment : la modale se fermait sans un mot sur
   * une stratégie que ce build savait inexécutable, et sans interroger le bot.
   * L'utilisateur ne pouvait pas distinguer « le bot a validé » de « on n'a
   * même pas demandé ».
   */
  describe('when this build is sure the rules will not run', () => {
    // Une entrée vide que l'élagage conserve, parce que la sortie a du contenu.
    const emptyEntryWithExit = {
      long: {
        entry: { type: 'logical', operator: 'AND', conditions: [] },
        exit: filledGroup,
      },
    } as StrategyRules;

    // Même précédent que le refus du serveur : il y a un rapport à lire, donc
    // la modale reste ouverte plutôt que de l'emporter en se fermant.
    it('saves, reports, and stays open without asking the bot', async () => {
      mount(emptyEntryWithExit);

      await component.save();

      expect(saved).toHaveLength(1);
      expect(validated).toEqual([]);
      expect(modalCtrl.dismissed).toEqual([]);
      expect(component.store.localIssues()).toHaveLength(1);
      expect(toastCtrl.messages.at(-1)).toContain('draft');
    });

    // Rien à évaluer n'est pas un rapport à lire, c'est un fait : on le dit et
    // on ferme, sans retenir l'utilisateur devant une liste vide.
    it('closes with a word when there is simply nothing to evaluate', async () => {
      mount({ long: { entry: { type: 'logical', operator: 'AND', conditions: [] } } });

      await component.save();

      expect(saved).toHaveLength(1);
      expect(validated).toEqual([]);
      expect(component.store.localIssues()).toEqual([]);
      expect(modalCtrl.dismissed.at(-1)?.role).toBe('confirm');
      expect(toastCtrl.messages.at(-1)).toContain('draft');
    });
  });

  /**
   * Ouvert depuis une paire (étape 4d) : le bloc édité est la copie de la paire, et rien n'entre dans
   * la bibliothèque. Avant 4d, chaque édition depuis une paire y rangeait un document neuf,
   * protections de la paire comprises. Le bot juge la stratégie **réelle** de la paire — son
   * `shortname` et le bloc —, et non un document `advanced-rules` qui n'existera nulle part.
   */
  describe('on the copy of a pair (step 4d)', () => {
    const RULES_ENVELOPE = { name: 'Advanced Logical Rules', shortname: 'advanced-rules' };
    const CODED_ENVELOPE = {
      name: 'Oracle Flow Reversion',
      shortname: 'oracle-flow-reversion',
      settings: { lookback: 20 },
    };

    function mountCopy(
      rules: StrategyRules,
      envelope: { name: string; shortname: string; settings?: Record<string, number> },
      branches?: readonly never[],
    ): void {
      fixture = TestBed.createComponent(StrategyBuilderModalComponent);
      component = fixture.componentInstance;
      fixture.componentRef.setInput('initialDocument', document(rules));
      fixture.componentRef.setInput('pairCopy', { pairName: 'xyz:BRENTOIL', envelope });
      if (branches) fixture.componentRef.setInput('branches', branches);
      fixture.detectChanges();
    }

    it('gives the copy back to the pair without writing to the library', async () => {
      mountCopy({ long: { entry: filledGroup } }, RULES_ENVELOPE);

      await component.save();

      expect(saved).toEqual([]);
      expect(modalCtrl.dismissed.at(-1)?.role).toBe('confirm');
      const returned = modalCtrl.dismissed.at(-1)?.data as StrategyDocument;
      expect(returned.block.long?.signals?.entry).toEqual(filledGroup);
    });

    it('asks the bot about the strategy of the pair, not about a library document', async () => {
      mountCopy({ long: { entry: filledGroup } }, RULES_ENVELOPE);

      await component.save();

      expect(validated).toHaveLength(1);
      expect(validated[0]).toMatchObject({
        name: 'Advanced Logical Rules',
        shortname: 'advanced-rules',
        long: { signals: { enabled: true, entry: filledGroup } },
      });
    });

    // Une stratégie codée n'a ni branche ni signal : le builder ne garde que ses ordres. Le bot la
    // juge sous son propre `shortname`, réglages compris.
    it('judges a coded strategy under its own name, with its settings and no signal', async () => {
      mountCopy({}, CODED_ENVELOPE, []);
      withProtections({ tpsl: 'sl', sizePercent: 100 });

      await component.save();

      expect(validated).toHaveLength(1);
      expect(validated[0]).toMatchObject({
        shortname: 'oracle-flow-reversion',
        settings: { lookback: 20 },
      });
      expect(validated[0].long?.signals).toBeUndefined();
      expect(validated[0].long?.protective).toHaveLength(1);
      expect(modalCtrl.dismissed.at(-1)?.role).toBe('confirm');
    });

    // Le filet : la page et la modale de paire retirent les signaux avant d'ouvrir une stratégie
    // codée, mais une copie qui en porterait encore ne doit pas les faire juger — ni écrire.
    it('never sends signals for a coded strategy, even from a copy that carries some', async () => {
      mountCopy({ long: { entry: filledGroup } }, CODED_ENVELOPE, []);
      withProtections({ tpsl: 'sl', sizePercent: 100 });

      await component.save();

      expect(validated).toHaveLength(1);
      expect(validated[0].long?.signals).toBeUndefined();
    });

    // Pas de brouillon ici : une paire ne s'enregistre pas sur ce que le bot refuse.
    it('stays open on what the bot rejects', async () => {
      validationResult = {
        valid: false,
        issues: [
          { code: 'MISSING_ANCHOR', path: 'strategy.long.protective[0].anchor', message: 'x' },
        ],
      } as StrategyValidationResult;
      mountCopy({ long: { entry: filledGroup } }, RULES_ENVELOPE);

      await component.save();

      expect(modalCtrl.dismissed).toEqual([]);
      expect(saved).toEqual([]);
      expect(toastCtrl.messages.at(-1)).toContain('rejected');
    });

    it('stays open on rules this build knows will not run, without asking the bot', async () => {
      mountCopy(
        {
          long: { entry: { type: 'logical', operator: 'AND', conditions: [] }, exit: filledGroup },
        } as StrategyRules,
        RULES_ENVELOPE,
      );

      await component.save();

      expect(validated).toEqual([]);
      expect(modalCtrl.dismissed).toEqual([]);
      expect(toastCtrl.messages.at(-1)).toContain('Not applied');
    });

    // Comme la modale de paire à l'enregistrement : un bot qui tousse ne bloque pas la configuration.
    it('gives the copy back with a word when the bot cannot be reached', async () => {
      validationFails = true;
      mountCopy({ long: { entry: filledGroup } }, RULES_ENVELOPE);

      await component.save();

      expect(modalCtrl.dismissed.at(-1)?.role).toBe('confirm');
      expect(toastCtrl.messages.at(-1)).toContain('could not be reached');
    });

    // Une stratégie codée ne déclare aucune branche : sans ses deux côtés, ses latents et
    // protections n'auraient plus aucun éditeur depuis que la modale Protective est retirée.
    it('shows both sides of a coded strategy, with no branch', () => {
      mountCopy({}, CODED_ENVELOPE, []);

      expect(component.sides().map((side) => [side.key, side.branches.length])).toEqual([
        ['long', 0],
        ['short', 0],
      ]);
    });

    it('names the pair instead of asking for a name', async () => {
      mountCopy({}, CODED_ENVELOPE, []);
      const host = fixture.nativeElement as HTMLElement;

      expect(text('.pair-copy')).toEqual(['xyz:BRENTOIL · Oracle Flow Reversion']);
      await component.showSettings();
      fixture.detectChanges();
      expect(host.querySelector('ion-select[label="Exit behavior"]')).not.toBeNull();
      expect(host.querySelector('ion-input[label="Name"]')).toBeNull();
      expect(host.querySelector('ion-textarea')).toBeNull();
    });
  });

  /** Un autre appareil a touché à la stratégie pendant l'édition : la règle est dans `applySave`. */
  describe('when the strategy moved while it was open', () => {
    const emptyEntryWithExit = {
      long: { entry: { type: 'logical', operator: 'AND', conditions: [] }, exit: filledGroup },
    } as StrategyRules;

    it('says what it read, then what it saved, as the only version it may replace', async () => {
      mount(emptyEntryWithExit);
      await component.save();
      component.store.setName('Second');
      await component.save();

      expect(reads).toEqual([document(emptyEntryWithExit), saved[0]]);
    });

    it('replaces nothing on the first save of a new strategy', async () => {
      mount(emptyEntryWithExit, true);
      await component.save();
      await component.save();

      expect(reads).toEqual([null, saved[0]]);
    });

    it.each([
      ['changed', 'Changed on another device', 'That version is kept, and yours is saved as'],
      ['deleted', 'Deleted on another device', 'Your version is kept as a new strategy,'],
    ] as const)('says where the work went when it was %s, and goes on there', async (...row) => {
      const [since, header, sentence] = row;
      mount(emptyEntryWithExit);
      component.store.setName('Mine');
      outcomeOf = (doc) => ({
        kind: 'kept-as-copy',
        since,
        document: { ...doc, id: 'st_copy', name: 'Mine (conflict)' },
      });

      await component.save();

      expect(alerts).toHaveLength(1);
      expect(alerts[0].header).toBe(header);
      expect(alerts[0].message).toContain(`“Breakout” was ${since} on another device`);
      expect(alerts[0].message).toContain(`${sentence} “Mine (conflict)”.`);
      expect(component.store.toDocument()).toMatchObject({
        id: 'st_copy',
        name: 'Mine (conflict)',
      });
    });

    it('closes on the newer version when nothing was edited here, and says so', async () => {
      const newer = { ...document({}), name: 'From the PC' };
      mount({ long: { entry: filledGroup } });
      outcomeOf = () => ({ kind: 'newer-kept', document: newer });

      await component.save();

      expect(alerts[0].message).toContain('You had changed nothing');
      expect(validated).toEqual([]);
      expect(modalCtrl.dismissed).toEqual([{ data: newer, role: 'confirm' }]);
    });
  });

  /**
   * Cancel, le bouton retour, Échap et le balayage d'une feuille passent tous par `canDismiss` :
   * des modifications s'y perdaient sans question.
   */
  describe('closing without saving', () => {
    it('closes at once when nothing was changed', async () => {
      mount({ long: { entry: filledGroup } });

      expect(await component.confirmDismiss('cancel')).toBe(true);
      expect(alerts).toEqual([]);
    });

    it.each([
      ['stays open on', 'cancel', false],
      ['stays open on a dismissed', 'backdrop', false],
      ['closes on', 'destructive', true],
    ])('asks before losing changes, and %s %s', async (_, answer, closes) => {
      mount({ long: { entry: filledGroup } });
      component.store.setName('Renamed');
      alertRole = answer;

      expect(await component.confirmDismiss('backdrop')).toBe(closes);
      expect(alerts[0].header).toBe('Discard your changes?');
    });

    it('never asks when it closes on a save', async () => {
      mount({ long: { entry: filledGroup } });
      component.store.setName('Renamed');

      expect(await component.confirmDismiss('confirm')).toBe(true);
      expect(alerts).toEqual([]);
    });

    it('holds the Ionic modal it sits in', () => {
      fixture = TestBed.createComponent(StrategyBuilderModalComponent);
      const modal = window.document.createElement('ion-modal') as HTMLIonModalElement;
      modal.appendChild(fixture.nativeElement as HTMLElement);
      fixture.componentRef.setInput('initialDocument', document({}));
      fixture.detectChanges();

      expect(typeof modal.canDismiss).toBe('function');
    });

    // La réponse du bot arrivée après un abandon fermait la modale d'en dessous — celle de la
    // paire — en lui rendant ce document comme le sien.
    it('closes nothing more once it was abandoned during the verdict of the bot', async () => {
      const verdict = new Subject<StrategyValidationResult>();
      mount({ long: { entry: filledGroup } });
      TestBed.inject(BotService).validateStrategy = () => verdict;
      const saving = component.save();
      await vi.waitFor(() => expect(verdict.observed).toBe(true));

      await component.confirmDismiss('cancel');
      verdict.next({ valid: true, issues: [] });
      verdict.complete();
      await saving;

      expect(modalCtrl.dismissed).toEqual([]);
    });
  });

  it('does nothing without a name', async () => {
    mount({ long: { entry: filledGroup } });
    component.store.setName('   ');

    await component.save();

    expect(saved).toEqual([]);
    expect(modalCtrl.dismissed).toEqual([]);
  });

  /**
   * Le moteur sort d'un côté sans sortie dès que son entrée cesse d'être vraie.
   * La règle elle-même est testée dans strategy-summary.util.spec.ts ; ce qui se
   * vérifie ici, c'est que la note est posée sous la bonne branche et qu'elle
   * suit l'édition — une note figée à l'ouverture mentirait dès la première
   * condition de sortie ajoutée.
   */
  describe('implicit exit note', () => {
    const notes = () => text('.row .detail').filter((detail) => detail.startsWith('Exits on'));

    it('sits under the exit of a side that has none, and on its sheet', async () => {
      mount({ long: { entry: filledGroup } });

      expect(notes()).toHaveLength(1);
      await component.showBranch('rules.long.exit');
      expect(text('.implicit-exit')).toHaveLength(1);
    });

    it('goes away once the exit carries a condition', () => {
      mount({ long: { entry: filledGroup } });

      component.store.setBranch('rules.long.exit', filledGroup);
      fixture.detectChanges();

      expect(notes()).toEqual([]);
    });
  });
});
