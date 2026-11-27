import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ModalController, ToastController } from '@ionic/angular/standalone';
import { BotService } from '@services/bot.service';
import type {
  IExchangeStrategy,
  LogicalGroup,
  StrategyRules,
  StrategyValidationResult,
} from '@syldel/trading-shared-types';
import { of, throwError } from 'rxjs';
import {
  emptyBlock,
  STRATEGY_DOCUMENT_SCHEMA_VERSION,
  withBlockRules,
  type StrategyDocument,
} from '../../models/strategy-document.model';
import { latentEntryGroup } from '../../../bot-strategies/components/latent-list-editor/latent-list.form';
import { protectiveEntryGroup } from '../../../bot-strategies/components/protection-list-editor/protection-list.form';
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

  function mount(rules: StrategyRules): void {
    fixture = TestBed.createComponent(StrategyBuilderModalComponent);
    component = fixture.componentInstance;
    fixture.componentRef.setInput('initialDocument', document(rules));
    fixture.detectChanges();
  }

  beforeEach(() => {
    validated = [];
    saved = [];
    validationResult = { valid: true, issues: [] };
    validationFails = false;
    saveFails = false;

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
            save: async (doc: StrategyDocument) => {
              if (saveFails) throw new Error('no wallet');
              saved.push(doc);
              return doc;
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

    component.protections.controls.long.push(
      protectiveEntryGroup({ tpsl: 'sl', sizePercent: 100 }),
    );
    component.onProtectionsChanged('long');
    await component.save();

    expect(saved[0]?.block.long?.protective).toHaveLength(1);
    expect(validated[0]?.long?.protective?.[0]).toMatchObject({ tpsl: 'sl', sizePercent: 100 });
  });

  // Une valeur hors bornes ne décrit aucun ordre : ni rangée, ni envoyée, et dite.
  it('saves nothing while a protection is invalid, and says why', async () => {
    mount({ long: { entry: filledGroup } });

    component.protections.controls.long.push(
      protectiveEntryGroup({ tpsl: 'sl', sizePercent: 250 }),
    );
    component.onProtectionsChanged('long');
    await component.save();

    expect(saved).toEqual([]);
    expect(validated).toEqual([]);
    expect(toastCtrl.messages.at(-1)).toContain('fix the protections');
    expect(modalCtrl.dismissed).toEqual([]);
  });

  // Étape 4c : les latents édités ici font partie du bloc rangé et jugé par le bot.
  it('saves and sends the latent entries edited in the builder', async () => {
    mount({ long: { entry: filledGroup } });

    component.latents.controls.long.push(latentEntryGroup({ sizePercent: 50 }));
    component.onLatentsChanged('long');
    await component.save();

    expect(saved[0]?.block.long?.latent).toHaveLength(1);
    expect(validated[0]?.long?.latent?.[0]).toEqual({
      orderType: 'limit',
      anchor: { source: 'MARKET' },
      distance: { unit: 'ATR', value: 1 },
      sizePercent: 50,
    });
  });

  // Ensemble, les latents actifs d'un côté n'engagent pas plus que l'allocation : le bot le
  // refuserait, et le builder le dit avant de rien écrire.
  it('saves nothing while the latent entries of a side exceed the allocation, and says why', async () => {
    mount({ long: { entry: filledGroup } });

    component.latents.controls.long.push(latentEntryGroup({ sizePercent: 60 }));
    component.latents.controls.long.push(latentEntryGroup({ sizePercent: 50 }));
    component.onLatentsChanged('long');
    await component.save();

    expect(saved).toEqual([]);
    expect(validated).toEqual([]);
    expect(toastCtrl.messages.at(-1)).toContain('fix the latent entries');
    expect(modalCtrl.dismissed).toEqual([]);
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
    expect(component.serverIssues()).toHaveLength(1);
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
      component.protections.controls.long.push(
        protectiveEntryGroup({ tpsl: 'sl', sizePercent: 100 }),
      );
      component.onProtectionsChanged('long');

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
      component.protections.controls.long.push(
        protectiveEntryGroup({ tpsl: 'sl', sizePercent: 100 }),
      );
      component.onProtectionsChanged('long');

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

    it('names the pair instead of asking for a name', () => {
      mountCopy({}, CODED_ENVELOPE, []);
      const host = fixture.nativeElement as HTMLElement;

      expect(host.querySelector('.pair-copy')?.textContent).toContain(
        'xyz:BRENTOIL · Oracle Flow Reversion',
      );
      expect(host.querySelector('ion-input[label="Name"]')).toBeNull();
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
    function notedBranches(): string[] {
      const host = fixture.nativeElement as HTMLElement;
      return [...host.querySelectorAll('.branch')]
        .filter((branch) => branch.querySelector('.implicit-exit'))
        .map((branch) => branch.querySelector('h2')?.textContent?.trim() ?? '');
    }

    it('sits under the exit of a side that has none', () => {
      mount({ long: { entry: filledGroup } });

      expect(notedBranches()).toEqual(['Long exit']);
    });

    it('goes away once the exit carries a condition', () => {
      mount({ long: { entry: filledGroup } });

      component.store.setBranch('rules.long.exit', filledGroup);
      fixture.detectChanges();

      expect(notedBranches()).toEqual([]);
    });
  });
});
