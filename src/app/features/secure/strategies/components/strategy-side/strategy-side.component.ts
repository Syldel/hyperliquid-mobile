import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import { IonBadge, IonButton, IonIcon, IonToggle } from '@ionic/angular/standalone';
import { BotService } from '@services/bot.service';
import type { StrategySideKey } from '@syldel/trading-shared-types';
import { addIcons } from 'ionicons';
import { addOutline, chevronForwardOutline } from 'ionicons/icons';
import { OrderShareBarComponent } from '../../../bot-strategies/components/order-share-bar/order-share-bar.component';
import { percentLabel, shareNotice } from '../../../bot-strategies/domain/order-entry-shares.util';
import {
  sideBars,
  type OrderBarKind,
  type OrderBarTone,
} from '../../../bot-strategies/domain/side-overview.util';
import {
  barShares,
  latentRows,
  orderPath,
  protectionRows,
  type OrderRef,
} from '../../domain/order-rows.util';
import { formatRuleNode, type FormatRuleNodeOptions } from '../../domain/strategy-format.util';
import { implicitExitBranchIds } from '../../domain/strategy-summary.util';
import { getAtPath, isLogicalGroup } from '../../domain/strategy-tree.ops';
import type { StrategyBranch } from '../../models/strategy-document.model';
import { StrategyBuilderStore } from '../../services/strategy-builder.store';

/** Un côté, et les branches de règles que sa stratégie propose. */
export interface SideSection {
  key: StrategySideKey;
  label: string;
  branches: StrategyBranch[];
}

const ADDITIONS: readonly { kind: OrderBarKind; label: string; color: OrderBarTone }[] = [
  { kind: 'latent', label: 'Latent', color: 'primary' },
  { kind: 'tp', label: 'TP', color: 'success' },
  { kind: 'sl', label: 'SL', color: 'danger' },
];

/**
 * Un côté de la stratégie dans la vue d'ensemble de l'éditeur : ses règles, puis ses ordres, une
 * ligne chacun. Rien ne s'y édite, sauf l'interrupteur des règles : toucher une ligne ouvre sa fiche.
 *
 * Lu sur le **bloc qui serait enregistré** (`store.block()`), pas sur les formulaires : ce qu'on y
 * relit est ce que le bot recevra.
 */
@Component({
  selector: 'app-strategy-side',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IonBadge, IonButton, IonIcon, IonToggle, OrderShareBarComponent],
  templateUrl: './strategy-side.component.html',
  styleUrl: './strategy-side.component.scss',
})
export class StrategySideComponent {
  protected readonly store = inject(StrategyBuilderStore);
  private readonly bot = inject(BotService);

  readonly side = input.required<SideSection>();
  /** Ce qui cloche, par chemin de branche (`rules.long.entry`) ou d'ordre (`strategy.long.latent[0]`). */
  readonly problems = input.required<ReadonlyMap<string, string>>();

  readonly openBranch = output<string>();
  readonly openOrder = output<OrderRef>();
  readonly add = output<OrderBarKind>();

  /** Sans règles, l'interrupteur du côté n'aurait aucun effet. */
  readonly hasRules = computed(() => this.store.block()[this.side().key]?.signals !== undefined);

  private readonly format = computed<FormatRuleNodeOptions>(() => ({
    maxDepth: Infinity,
    grammar: this.bot.ruleBuilderGrammar() ?? undefined,
  }));

  readonly ruleRows = computed(() => {
    const rules = this.store.rules();
    const { branches } = this.side();
    const implicitExits = new Set(implicitExitBranchIds(rules, branches));
    return branches.map(({ id }) => {
      const path = `rules.${id}`;
      const node = getAtPath(rules, path);
      const group = isLogicalGroup(node) ? node : null;
      const implicit = implicitExits.has(id);
      return {
        path,
        tag: id.endsWith('.exit') ? 'Exit' : 'Entry',
        used: group !== null,
        text: group?.conditions.length
          ? formatRuleNode(group, this.format())
          : implicit
            ? 'No exit rules'
            : group
              ? 'No condition yet'
              : 'Not used by this strategy',
        // Le moteur ne lit pas une sortie absente comme « jamais ». Voir implicitExitBranchIds.
        detail: implicit ? 'Exits on the first candle where the entry is no longer true' : '',
        problem: this.problems().get(path) ?? null,
      };
    });
  });

  private readonly bars = computed(() =>
    sideBars(this.store.block()[this.side().key]).map((bar) => {
      const shares = barShares(bar);
      return { ...bar, always: shares.always, notice: shareNotice(shares) };
    }),
  );

  /** Les latents, puis les protections : les barres d'abord, leurs ordres ensuite, dans l'ordre servi. */
  readonly orderGroups = computed(() => {
    const block = this.store.block();
    const { key } = this.side();
    const bars = this.bars();
    const groups = [
      {
        bars: bars.filter(({ kind }) => kind === 'latent'),
        rows: latentRows(block, key, this.format()),
      },
      {
        bars: bars.filter(({ kind }) => kind !== 'latent'),
        rows: protectionRows(block, key, this.format()),
      },
    ];
    return groups
      .filter(({ rows }) => rows.length > 0)
      .map(({ bars, rows }) => ({
        bars,
        rows: rows.map((row) => {
          const path = orderPath(row.ref);
          return { ...row, path, problem: this.problems().get(path) ?? null };
        }),
      }));
  });

  /**
   * Un ordre neuf n'a pas de condition : sans place sous 100 %, il ferait refuser l'enregistrement.
   * `taken` dit alors ce que prennent les ordres déjà là, à la place du bouton.
   */
  readonly additions = computed(() =>
    ADDITIONS.map((addition) => {
      const always = this.bars().find(({ kind }) => kind === addition.kind)?.always ?? 0;
      return { ...addition, taken: always >= 100 ? percentLabel(always) : null };
    }),
  );

  constructor() {
    addIcons({ addOutline, chevronForwardOutline });
  }
}
