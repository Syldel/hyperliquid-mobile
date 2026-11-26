import type {
  IExchange,
  IExchangePair,
  IExchangeStrategy,
  LogicalGroup,
  PassScheduleMeta,
  ProtectiveOrderEntry,
} from '@syldel/trading-shared-types';
import {
  intervalLabel,
  manualOpeningConfirmation,
  manualOrderBotNotice,
  type ManualOpeningConfirmationInput,
  type ManualOrderBotNoticeInput,
} from './bot-pair-notice.util';

/**
 * Chaque phrase attendue décrit un comportement du bot relu dans son code le 2026-11-23 (voir l'en-tête
 * de `bot-pair-notice.util.ts`) : ces tests figent ce que l'app en **dit**, pas ce que le bot fait.
 */

const RULES: LogicalGroup = { type: 'logical', operator: 'AND', conditions: [] };
const stop = (enabled?: boolean): ProtectiveOrderEntry => ({
  tpsl: 'sl',
  anchor: { source: 'ENTRY' },
  distance: { unit: 'ATR', value: 1 },
  sizePercent: 100,
  ...(enabled === undefined ? {} : { enabled }),
});

const strategy = (overrides: Partial<IExchangeStrategy>): IExchangeStrategy => ({
  name: 'Breakout',
  shortname: 'advanced-rules',
  exitBehavior: 'STRATEGY_SIGNAL',
  ...overrides,
});

/** Long qui décide, protégé des deux côtés : le cas le plus courant. */
const DEFAULT_STRATEGY = strategy({
  long: { signals: { enabled: true, entry: RULES }, protective: [stop()] },
  short: { protective: [stop()] },
});

const pair = (overrides: Partial<IExchangePair> = {}): IExchangePair => ({
  name: 'xyz:BRENTOIL',
  ratio: 10,
  interval: '15',
  enabled: true,
  strategy: DEFAULT_STRATEGY,
  ...overrides,
});

const settings = (p: IExchangePair, exchangeEnabled = true): Record<string, IExchange> => ({
  hyperliquid: { name: 'hyperliquid', enabled: exchangeEnabled, pairs: [p] } as IExchange,
});

const SCHEDULES: PassScheduleMeta[] = [
  { interval: '15', everyMinutes: 5, atSecond: 30 },
  { interval: '60', everyMinutes: 15, atSecond: 30 },
];

// 21:32:10 UTC : le passage suivant d'une 15m tombe à 21:35:30, dans 3 min 20 s.
const NOW = Date.parse('2026-11-23T21:32:10Z');

const input = (overrides: Partial<ManualOrderBotNoticeInput> = {}): ManualOrderBotNoticeInput => ({
  coin: 'xyz:BRENTOIL',
  tradingSettings: settings(pair()),
  held: 'FLAT',
  order: { kind: 'limit', isBuy: true, reduceOnly: false, attachesProtections: false },
  passSchedules: SCHEDULES,
  now: NOW,
  formatTime: (ms) => new Date(ms).toISOString().slice(11, 19),
  ...overrides,
});

const withStrategy = (s: IExchangeStrategy | undefined) => ({
  tradingSettings: settings(pair({ strategy: s })),
});

const lines = (o: Partial<ManualOrderBotNoticeInput>) =>
  manualOrderBotNotice(input(o))?.lines ?? [];
const text = (o: Partial<ManualOrderBotNoticeInput>) => lines(o).join('\n');

describe('manualOrderBotNotice', () => {
  describe('which markets it speaks about', () => {
    it('says nothing on a market the bot does not manage', () => {
      expect(manualOrderBotNotice(input({ coin: 'ETH' }))).toBeNull();
      expect(
        manualOrderBotNotice(input({ tradingSettings: settings(pair({ enabled: false })) })),
      ).toBeNull();
      expect(manualOrderBotNotice(input({ tradingSettings: settings(pair(), false) }))).toBeNull();
    });

    it('says nothing while the profile is loading', () => {
      expect(manualOrderBotNotice(input({ tradingSettings: undefined }))).toBeNull();
    });

    // Ne pas savoir n'est pas « le bot n'y touche pas ».
    it('says it does not know when the profile could not be read', () => {
      const notice = manualOrderBotNotice(input({ tradingSettings: 'unreadable' }));

      expect(notice?.tone).toBe('warning');
      expect(notice?.lines[0]).toContain('Whether the bot manages xyz:BRENTOIL is unknown');
    });

    it('says a pair in the previous format is refused, and nothing else', () => {
      const legacy = {
        ...pair(),
        strategy: { name: 'Old', shortname: 'advanced-rules', rules: { long: { entry: RULES } } },
      } as unknown as IExchangePair;

      const notice = manualOrderBotNotice(input({ tradingSettings: settings(legacy) }));

      expect(notice?.tone).toBe('info');
      expect(notice?.lines).toHaveLength(2);
      expect(notice?.lines[1]).toContain('the bot refuses: it does nothing on this pair');
    });
  });

  describe('when the next pass is', () => {
    it('gives the time of the next pass of the pair interval, and the delay', () => {
      expect(lines({})[0]).toBe(
        'The bot manages xyz:BRENTOIL (15m). Its next pass is at 21:35:30, in 3 min.',
      );
    });

    it('says within a minute when the pass is that close', () => {
      expect(lines({ now: Date.parse('2026-11-23T21:35:00Z') })[0]).toContain(
        'at 21:35:30, within a minute.',
      );
    });

    it('says the time is unknown when the bot schedule could not be read', () => {
      expect(lines({ passSchedules: null })[0]).toContain(
        'Its pass schedule could not be read from the bot',
      );
    });

    it('says the bot never passes on an interval it does not schedule', () => {
      const daily = settings(pair({ interval: '1D' }));

      expect(lines({ tradingSettings: daily })[0]).toContain(
        'The bot does not schedule 1D pairs: it never passes on this one.',
      );
    });
  });

  describe('a resting order while the pair is flat', () => {
    it('is cancelled by a strategy that can enter and has no latent order', () => {
      const notice = manualOrderBotNotice(input());

      expect(notice?.tone).toBe('warning');
      expect(notice?.lines[1]).toBe(
        'While no position is open, it cancels every limit, stop and take-profit order on xyz:BRENTOIL: this one is cancelled if it has not filled.',
      );
    });

    it('may be cancelled by a strategy with latent orders', () => {
      const withLatent = strategy({
        ...DEFAULT_STRATEGY,
        long: {
          ...DEFAULT_STRATEGY.long,
          latent: [
            {
              orderType: 'limit',
              anchor: { source: 'MARKET' },
              distance: { unit: 'ATR', value: 1 },
              sizePercent: 50,
            },
          ],
        },
      });

      expect(lines(withStrategy(withLatent))[1]).toBe(
        'While no position is open, it cancels the orders that do not match its latent orders: this one may be cancelled.',
      );
    });

    // Un latent désactivé ne pose rien : la paire purge comme sans latent.
    it('counts a disabled latent order as none', () => {
      const disabledLatent = strategy({
        ...DEFAULT_STRATEGY,
        short: {
          protective: [stop()],
          latent: [
            {
              orderType: 'limit',
              anchor: { source: 'MARKET' },
              distance: { unit: 'ATR', value: 1 },
              sizePercent: 50,
              enabled: false,
            },
          ],
        },
      });

      expect(lines(withStrategy(disabledLatent))[1]).toContain('it cancels every limit');
    });

    it('is left alone by a guard, which only protects', () => {
      const guard = strategy({ long: { protective: [stop()] }, short: { protective: [stop()] } });

      expect(lines(withStrategy(guard))[1]).toBe(
        'While no position is open, its strategy only protects: it leaves this order alone.',
      );
    });

    // Une paire sans stratégie n'est pas une garde : le bot garde la purge d'avant.
    it('is cancelled on a pair without a strategy', () => {
      expect(lines(withStrategy(undefined))[1]).toContain('it cancels every limit');
    });

    it('is hedged when the position could not be read', () => {
      expect(lines({ held: null })[1]).toMatch(/^If no position is open by then, it cancels/);
    });

    // Une stratégie à signaux désactivés des deux côtés, sans latent, est une garde.
    it('is left alone when the rules of both sides are disabled', () => {
      const off = strategy({
        long: { signals: { enabled: false, entry: RULES }, protective: [stop()] },
      });

      expect(lines(withStrategy(off))[1]).toContain('its strategy only protects');
    });
  });

  // Depuis le 2026-11-25, le bot annule en position les ordres limite qui ne sont pas reduce-only :
  // un latent resté au carnet faisait grandir ou retournait la position.
  describe('a resting order while a position is open', () => {
    const limit = (isBuy: boolean, reduceOnly = false) => ({
      order: { kind: 'limit' as const, isBuy, reduceOnly, attachesProtections: false },
    });

    it('is cancelled when it would add to the held position', () => {
      const notice = manualOrderBotNotice(input({ held: 'LONG', ...limit(true) }));

      expect(notice?.tone).toBe('warning');
      expect(notice?.lines[1]).toBe(
        'While your long position is open, it cancels every limit order on xyz:BRENTOIL that is not reduce-only: this one is cancelled if it has not filled.',
      );
    });

    // De l'autre côté, l'intention est souvent une sortie : la phrase dit comment la garder.
    it('is cancelled on the other side too, and says how to keep it as an exit', () => {
      expect(lines({ held: 'LONG', ...limit(false) })).toContain(
        'While your long position is open, it cancels every limit order on xyz:BRENTOIL that is not reduce-only: this one is cancelled if it has not filled. Mark it reduce-only to keep it as an exit.',
      );
    });

    it('is left alone by a guard, which only protects', () => {
      const guard = strategy({ long: { protective: [stop()] }, short: { protective: [stop()] } });

      expect(text({ ...withStrategy(guard), held: 'LONG', ...limit(true) })).not.toContain(
        'it cancels every limit order',
      );
    });

    // Un déclencheur relève des protections, pas de cette règle.
    it('leaves a trigger order to the protection sentence', () => {
      const all = text({
        held: 'LONG',
        order: { kind: 'trigger', isBuy: false, reduceOnly: false, attachesProtections: false },
      });

      expect(all).not.toContain('it cancels every limit order');
      expect(all).toContain('this order included');
    });

    // Position illisible : à plat, la purge ; en position, l'annulation. Les deux se disent.
    it('says it is cancelled in position too when the position could not be read', () => {
      expect(lines({ held: null, ...limit(true) })).toContain(
        'If a position is open by then, it cancels every limit order that is not reduce-only, this one included.',
      );
    });
  });

  describe('the protections of the position', () => {
    const market = (isBuy: boolean, attachesProtections = false) => ({
      order: { kind: 'market' as const, isBuy, reduceOnly: false, attachesProtections },
    });

    it('says a new long gets the long protections in place of any stop-loss or take-profit', () => {
      expect(lines(market(true))).toContain(
        'Once this position is open, it replaces every stop-loss and take-profit with its own 1 long protection.',
      );
    });

    it('warns that the protections attached to this order are replaced too', () => {
      const notice = manualOrderBotNotice(input(market(true, true)));

      expect(notice?.tone).toBe('warning');
      expect(notice?.lines).toContain(
        'Once this position is open, it replaces every stop-loss and take-profit with its own 1 long protection: the ones you attach here included.',
      );
    });

    // Le cas que 0.36.0 a créé : un seul côté protégé.
    it('warns that a short on a strategy that protects only the long side stays unprotected', () => {
      const longOnly = strategy({
        long: { signals: { enabled: true, entry: RULES }, protective: [stop()] },
      });

      const notice = manualOrderBotNotice(input({ ...withStrategy(longOnly), ...market(false) }));

      expect(notice?.tone).toBe('warning');
      expect(notice?.lines).toContain(
        'Once this position is open, it places no protection and leaves your stop-loss and take-profit alone: its strategy protects no short position, only a long one.',
      );
    });

    it('counts a disabled protection as none', () => {
      const disabled = strategy({
        long: { signals: { enabled: true, entry: RULES }, protective: [stop(false)] },
      });

      expect(text({ ...withStrategy(disabled), ...market(true) })).toContain(
        'it places no protection and leaves your stop-loss and take-profit alone: its strategy protects no long position.',
      );
    });

    it('says a stop-loss placed on a held long is replaced', () => {
      expect(
        lines({
          held: 'LONG',
          order: { kind: 'trigger', isBuy: false, reduceOnly: true, attachesProtections: false },
        }),
      ).toContain(
        'On your long position, it replaces every stop-loss and take-profit with its own 1 long protection: this order included.',
      );
    });

    it('speaks of the order filling, for a limit that would open a position', () => {
      expect(lines({})).toContain(
        'If this order fills, it replaces every stop-loss and take-profit with its own 1 long protection.',
      );
    });

    // Réduire sa position est un geste à soi : rien à en dire.
    it('says nothing about an order that only reduces the held position', () => {
      expect(
        manualOrderBotNotice(
          input({
            held: 'LONG',
            order: { kind: 'limit', isBuy: false, reduceOnly: true, attachesProtections: false },
          }),
        ),
      ).toBeNull();
    });
  });

  describe('when a signal closes the position', () => {
    const openLong = {
      held: 'LONG' as const,
      order: { kind: 'limit' as const, isBuy: true, reduceOnly: false, attachesProtections: false },
    };

    // Décidé et réalisé dans le bot le 2026-11-26 : un `EXIT` après l'ouverture, pas l'absence de
    // signal. L'ancien texte, « no longer signal », annonçait une fermeture qui n'a plus lieu.
    it('says the long is closed once its long rules signal an exit after it opened', () => {
      expect(lines(openLong)).toContain(
        'On your long position, it closes the position at a pass where its long rules signal an exit after the position opened.',
      );
      expect(text(openLong)).not.toContain('no longer signal');
    });

    it('adds the profit condition of EXIT_ON_PROFIT_ONLY', () => {
      const onProfit = strategy({ ...DEFAULT_STRATEGY, exitBehavior: 'EXIT_ON_PROFIT_ONLY' });

      expect(text({ ...openLong, ...withStrategy(onProfit) })).toContain(
        'signal an exit after the position opened, unless it is at a loss.',
      );
    });

    it('says nothing of signal exits when the exit behaviour is NEVER', () => {
      const never = strategy({ ...DEFAULT_STRATEGY, exitBehavior: 'NEVER' });

      expect(text({ ...openLong, ...withStrategy(never) })).not.toContain('closes the position');
    });

    // `judgeExit` : l'entrée de l'autre côté ferme aussi, si ce côté décide.
    it('names an entry of the other side when only that side decides', () => {
      const shortDecides = strategy({
        long: { protective: [stop()] },
        short: { signals: { enabled: true, entry: RULES } },
      });

      expect(text({ ...openLong, ...withStrategy(shortDecides) })).toContain(
        'it closes the position at a pass where its short rules signal an entry.',
      );
    });

    it('says nothing of signal exits when no side decides', () => {
      const off = strategy({ long: { signals: { enabled: false, entry: RULES } } });

      expect(text({ ...openLong, ...withStrategy(off) })).not.toContain('closes the position');
    });

    it('lets the code of a coded strategy decide', () => {
      const coded = strategy({
        shortname: 'oracle-flow-reversion',
        long: { protective: [stop()] },
      });

      expect(text({ ...openLong, ...withStrategy(coded) })).toContain(
        'it closes the position at a pass where its code decides to exit.',
      );
    });
  });
});

/**
 * Décidé le 2026-11-26 (`docs/strategies/strategy-model.md`, « Le bot est prioritaire sur le
 * manuel ») : ouvrir à la main sur une paire du bot se confirme, réduire ou fermer jamais.
 */
describe('manualOpeningConfirmation', () => {
  const confirmationInput = (
    overrides: Partial<ManualOpeningConfirmationInput> = {},
  ): ManualOpeningConfirmationInput => ({
    coin: 'xyz:BRENTOIL',
    tradingSettings: settings(pair()),
    order: { kind: 'limit', isBuy: true, reduceOnly: false },
    effect: null,
    ...overrides,
  });
  const confirm = (overrides: Partial<ManualOpeningConfirmationInput> = {}) =>
    manualOpeningConfirmation(confirmationInput(overrides));
  const message = (overrides: Partial<ManualOpeningConfirmationInput> = {}) =>
    confirm(overrides)?.message ?? '';
  const MARKET_LONG = { kind: 'market' as const, isBuy: true, reduceOnly: false };
  const LIMIT_SHORT = { kind: 'limit' as const, isBuy: false, reduceOnly: false };

  describe('which orders it asks about', () => {
    it('asks before an order that could open a long on a pair the bot trades, and says what the bot will do', () => {
      expect(confirm()).toEqual({
        header: 'The bot trades xyz:BRENTOIL',
        message:
          'If this order fills, the bot will manage the long as its own. ' +
          'Its 1 long protection replaces your stop-loss and take-profit. ' +
          'It closes it on a signal only when its long rules signal an exit after the position opened: ' +
          'it may stay open a long time. ' +
          'A reduce-only order needs no confirmation.',
      });
    });

    it('speaks of this position for a market order, which opens it at once', () => {
      expect(message({ order: MARKET_LONG })).toMatch(
        /^The bot will manage this long as its own\. /,
      );
    });

    // Le geste d'urgence quand le bot est arrêté ou en panne.
    it('does not ask for a reduce-only order', () => {
      expect(confirm({ order: { ...MARKET_LONG, reduceOnly: true } })).toBeNull();
      expect(confirm({ order: { kind: 'limit', isBuy: true, reduceOnly: true } })).toBeNull();
    });

    it('does not ask for a trigger order, a take-profit or stop-loss of the position', () => {
      expect(confirm({ order: { kind: 'trigger', isBuy: false, reduceOnly: false } })).toBeNull();
    });

    it('does not ask for an order that only reduces or closes the held position, without reduce-only', () => {
      expect(confirm({ order: LIMIT_SHORT, effect: 'reduces' })).toBeNull();
      expect(confirm({ order: LIMIT_SHORT, effect: 'closes' })).toBeNull();
    });

    it('asks for an order that flips the held position, and says so', () => {
      expect(message({ order: LIMIT_SHORT, effect: 'flips' })).toMatch(
        /^If this order fills, it closes your long and opens a short, which the bot will manage as its own\. /,
      );
      expect(message({ order: { ...MARKET_LONG, isBuy: false }, effect: 'flips' })).toMatch(
        /^This order closes your long and opens a short, /,
      );
    });
  });

  describe('which pairs it asks about', () => {
    it('does not ask on a market the bot does not manage', () => {
      expect(confirm({ coin: 'ETH' })).toBeNull();
      expect(confirm({ tradingSettings: settings(pair({ enabled: false })) })).toBeNull();
      expect(confirm({ tradingSettings: settings(pair(), false) })).toBeNull();
    });

    it('does not ask on a pair in the previous format, which the bot refuses', () => {
      const legacy = {
        ...pair(),
        strategy: { name: 'Old', shortname: 'advanced-rules', rules: { long: { entry: RULES } } },
      } as unknown as IExchangePair;

      expect(confirm({ tradingSettings: settings(legacy) })).toBeNull();
    });

    // Une garde protège une position ouverte ailleurs : en ouvrir une à la main est son usage.
    it('does not ask on a guard, nor on a pair without a strategy', () => {
      const guard = strategy({ long: { protective: [stop()] }, short: { protective: [stop()] } });

      expect(confirm({ tradingSettings: settings(pair({ strategy: guard })) })).toBeNull();
      expect(confirm({ tradingSettings: settings(pair({ strategy: undefined })) })).toBeNull();
    });

    // Ne pas savoir n'est pas « le bot n'y touche pas ».
    it('asks, saying it does not know, when the profile could not be read or is not read yet', () => {
      expect(confirm({ tradingSettings: 'unreadable' })).toEqual({
        header: 'Does the bot trade xyz:BRENTOIL?',
        message:
          'Your profile could not be read: whether the bot manages xyz:BRENTOIL is unknown. ' +
          'If it does, it will manage this position as its own, with its protections and its exits. ' +
          'A reduce-only order needs no confirmation.',
      });
      expect(message({ tradingSettings: undefined })).toMatch(
        /^Your profile has not been read yet/,
      );
    });
  });

  describe('what it says the bot will do', () => {
    it('says the protections of this side replace those of the user, in the plural too', () => {
      const twoStops = strategy({
        ...DEFAULT_STRATEGY,
        long: { ...DEFAULT_STRATEGY.long, protective: [stop(), stop()] },
      });

      expect(message({ tradingSettings: settings(pair({ strategy: twoStops })) })).toContain(
        'Its 2 long protections replace your stop-loss and take-profit.',
      );
    });

    it('says no protection is placed when the strategy protects no position of this side', () => {
      const longOnly = strategy({
        long: { signals: { enabled: true, entry: RULES }, protective: [stop()] },
      });

      expect(
        message({ order: LIMIT_SHORT, tradingSettings: settings(pair({ strategy: longOnly })) }),
      ).toContain(
        'It places no short protection and leaves yours alone. It closes it on a signal only when its long rules signal an entry: it may stay open a long time.',
      );
    });

    it('says no signal closes a position of a strategy that enters only by latent orders', () => {
      const latentOnly = strategy({
        long: {
          protective: [stop()],
          latent: [
            {
              orderType: 'limit',
              anchor: { source: 'MARKET' },
              distance: { unit: 'ATR', value: 1 },
              sizePercent: 50,
            },
          ],
        },
      });

      expect(message({ tradingSettings: settings(pair({ strategy: latentOnly })) })).toContain(
        'No signal closes it, only a protection or you: it may stay open a long time.',
      );
    });

    it('says no signal closes it when the exit behaviour is NEVER', () => {
      const never = strategy({ ...DEFAULT_STRATEGY, exitBehavior: 'NEVER' });

      expect(message({ tradingSettings: settings(pair({ strategy: never })) })).toContain(
        'No signal closes it, only a protection or you',
      );
    });

    it('adds the profit condition of EXIT_ON_PROFIT_ONLY', () => {
      const onProfit = strategy({ ...DEFAULT_STRATEGY, exitBehavior: 'EXIT_ON_PROFIT_ONLY' });

      expect(message({ tradingSettings: settings(pair({ strategy: onProfit })) })).toContain(
        'signal an exit after the position opened, unless it is at a loss: it may stay open a long time.',
      );
    });

    // Le bot garde pour elle l'état du passage : rien ne dit que la position durera.
    it('lets the code of a coded strategy decide, without promising the position lasts', () => {
      const coded = strategy({
        shortname: 'oracle-flow-reversion',
        long: { protective: [stop()] },
      });

      const text = message({ tradingSettings: settings(pair({ strategy: coded })) });

      expect(text).toContain('It closes it on a signal only when its code decides to exit. A ');
      expect(text).not.toContain('long time');
    });
  });
});

describe('intervalLabel', () => {
  it('writes an interval the way a trader does', () => {
    expect(['15', '60', '240', '1D'].map(intervalLabel)).toEqual(['15m', '1h', '4h', '1D']);
  });
});
