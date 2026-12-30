# Le modèle de stratégie : un bloc, rangé par côté

**Statut : décision rédigée et tranchée le 2026-11-23 ; étapes 1 et 2 réalisées le même jour** (voir
[Où en est la réalisation](#où-en-est-la-réalisation)). Les principes de la section
[Ce qui est décidé](#ce-qui-est-décidé) ont été arrêtés avec le développeur les 2026-11-22 et 2026-11-23, et les questions
laissées ouvertes à la rédaction ont été tranchées le 2026-11-23 (chacune porte « décidé le 2026-11-23 » là où elle
s'applique) ; le détail des types reste une proposition. Le chantier traverse quatre dépôts : `trading-shared-types`
(les types et la validation), `nest-trading-bot` (l'exécution et le backtest), `nest-mongo-user` (le stockage) et
cette application.

---

## Pourquoi changer

**L'unité qu'on backteste, qu'on choisit et qu'on partagera est la stratégie.** Tout ce qui change ses résultats doit
donc en faire partie : un ordre latent ouvre des positions, une protection les ferme, `exitBehavior` retient ou laisse
passer une sortie. Une stratégie qui n'emporte que ses règles fait lire un chiffre qui décrit autre chose que ce qui
tourne.

**Aujourd'hui, les trois morceaux ne sont pas rangés au même endroit.**

| où                                  | ce que porte la stratégie                                                |
| ----------------------------------- | ------------------------------------------------------------------------ |
| le bot, `IExchangeStrategy`         | `rules`, `settings`, `latent`, `protective` — le bloc existe déjà        |
| la paire, `IExchangePair`           | `exitBehavior` et `interval`, à côté de la stratégie                     |
| l'app, `StrategyDocument`           | `rules` seulement : la bibliothèque, l'import/export et le backtest      |
| la doc de l'app, [overview.md][ovw] | « `latent` et `protective` appartiennent à la paire et sont reconduits » |

C'est cette dernière règle que la décision renverse : changer de stratégie sur une paire changera ses protections, et
c'est voulu, puisqu'elles auront été éprouvées ensemble.

**Une protection n'a pas de côté, et c'est un défaut.** `ProtectiveOrderEntry` sert au long comme au short ; seul le sens
de l'écart s'inverse (`protective-plan.ts`, `sitsAbovePrice`, dans le bot). Avec une ancre `ENTRY` ou `MARKET`, c'est
juste. Avec une ancre directionnelle, c'est faux pour un côté : un stop ancré sur `bb(20,2).lower` protège un long, et
se poserait pour un short à `bb.lower + écart`, vraisemblablement sous le prix. Lu dans le code le 2026-11-22, pas
exercé. À l'inverse, une entrée latente porte un `side` explicite.

**Et la stratégie va changer de propriétaire.** Elle appartiendra à un compte, et une marketplace en publiera.

[ovw]: overview.md

---

## Ce qui est décidé

1. **La stratégie est un bloc complet** : règles de signal, entrées latentes, protections, comportement de sortie.
2. **Elle est rangée par côté.** Chaque côté porte ses règles, ses latents et ses protections.
3. **Les règles de signal s'activent et se désactivent par côté.** Les deux désactivées, une stratégie reste valide si
   ses latents et ses protections suffisent à agir. Ce cas sera backtesté plus tard.
4. **Pas de miroir long / short**, abandonné le 2026-11-22. Inverser une règle n'est pas inverser son opérateur
   (`rsi > 70` devient `rsi < 30`, `adx > 25` reste `adx > 25`, `bb.lower` devient `bb.upper`), et le calcul
   automatique d'un côté depuis l'autre coûtait plus qu'il n'apportait. Chaque côté s'écrit.
5. **Une stratégie appartient à un compte utilisateur**, pas à un appareil.
6. **La marketplace, phase 1** : des stratégies publiées avec un nom et une description, **sans résultat de
   backtest**. L'utilisateur voit ses stratégies et celles de la marketplace, peut importer une stratégie publiée et la
   modifier. **Publier est un droit**, porté en phase 1 par le seul rôle `admin` (décidé le 2026-11-23) : le
   développeur publie lui-même, depuis l'app, et un utilisateur sans ce rôle ne publie pas. Juger qu'une stratégie
   mérite d'être publiée reste une décision humaine. Voir [Publier : un rôle et des droits](#publier--un-rôle-et-des-droits).
7. **Le trailing stop natif d'Hyperliquid reste hors des protections du bot** : non prioritaire, pas exclu.
8. **Un latent part avec un stop dans la même action**, depuis le 2026-12-25 : le niveau le plus éloigné de sa stratégie,
   jusqu'au passage suivant qui pose les protections exactes. Avant, la position restait nue jusque-là, risque accepté le
   2026-11-22. Voir `nest-trading-bot/docs/known-gaps.md`, « Une position ouverte par un ordre latent restait nue jusqu'au
   passage suivant ».

---

## Deux objets à ne pas confondre

- **La stratégie** dit **quoi faire** : ses règles de signal, ses entrées latentes, ses protections, et quand une sortie
  est acceptée (`exitBehavior`). C'est elle qu'on construit dans le builder, qu'on range dans la bibliothèque, qu'on
  importe de la marketplace.
- **La paire du bot** (l'écran Bot Strategies) dit **où, à quel rythme et pour combien** elle s'applique : le marché,
  l'intervalle, la taille, et si elle est active. C'est l'application d'une stratégie, pas une stratégie.

C'est ce partage qui décide où va chaque champ. `exitBehavior` est une règle de décision : il change ce que fait la
stratégie, donc ce qu'un backtest en rapporte, et il la suit. L'intervalle est un contexte d'application : la même
stratégie peut s'essayer en 15m comme en 4h, et c'est voulu (décidé le 2026-11-23, plutôt que d'en faire une seule
source déclarée par la stratégie). Une même règle n'a pourtant pas le même sens d'un intervalle à l'autre :
`ema(200)` couvre environ 8 jours en 1h et 33 en 4h. C'est pourquoi un résultat de backtest, le jour où il sera
stocké, nommera son intervalle.

## La forme proposée

```ts
interface StrategyDefinition {
  // Identité
  id: string;
  version: number; // croît à chaque enregistrement ; une version publiée ne change plus
  ownerId: string; // toujours un utilisateur, y compris pour une stratégie publiée
  forkedFrom?: { id: string; version: number }; // la version publiée dont une copie importée est issue
  name: string;
  description?: string;
  schemaVersion: number;

  // Exécution
  shortname: string; // 'advanced-rules', ou une stratégie codée en dur du catalogue
  exitBehavior: ExitBehavior;
  settings?: StrategySettings;
  long?: StrategySide;
  short?: StrategySide;
}

interface StrategySide {
  signals?: { enabled: boolean; entry: LogicalGroup; exit?: LogicalGroup };
  latent?: LatentOrderEntry[]; // sans `side` : le côté le dit
  protective?: ProtectiveOrderEntry[]; // ancres de ce côté
}

type IExchangePair = {
  name: string;
  ratio: number; // la taille reste à la paire : c'est le capital de l'utilisateur
  enabled?: boolean;
  interval: ChartInterval; // l'intervalle reste à la paire, librement choisi
  strategy: StrategyDefinition; // une copie figée, qui porte sa propre identité
};
```

Ce que cette forme dit, point par point :

- **La paire garde une copie, pas une référence**, comme aujourd'hui : éditer une stratégie de la bibliothèque ne change
  pas en silence ce qu'un bot exécute. Mais la copie porte désormais `id` et `version`, donc la paire sait de quelle
  version elle vient.
- **`exitBehavior` quitte la paire, l'intervalle y reste**, pour la raison donnée plus haut.
- **`shortname` est gardé tel quel** : le bot aiguille dessus (`getHyperliquidStrategyData`), et le renommer ne
  rapporterait rien.
- **`oracle-flow-reversion` reste, hors bibliothèque** (décidé le 2026-11-23). Seule stratégie codée en dur encore
  servie, elle décide sur des relevés de marché et non sur des bougies : elle ne se backteste pas, et peut racheter
  juste après un stop (`known-gaps.md`, « Les stratégies à relevés peuvent racheter après un stop »). Elle prend la même
  forme — son `shortname`, ses `settings`, et par côté ses latents et ses protections, sans `signals`, puisque c'est
  son code qui décide —, se choisit sur une paire, mais n'entre ni dans la bibliothèque ni dans la marketplace, et
  l'app la dit non backtestable.
- **Les enveloppes `latent.enabled` et `protective.enabled` disparaissent.** Le drapeau de chaque entrée suffit, et les
  enveloppes en faisaient deux à garder cohérents. Côté protections, le bot ignore d'ailleurs les deux aujourd'hui
  (`known-gaps.md`, « Les protections ignorent leurs drapeaux `enabled` ») — un trou à fermer avec ce chantier ; côté
  latents, il les lit (`hl-protection.service.ts`).
- **`settings` reste global** : il sert surtout aux stratégies codées en dur.

⚠️ **Ce que trading-shared-types 0.36.0 en livre (étape 1, 2026-11-23)** : l'exécution, pas l'identité.
`IExchangeStrategy` porte `exitBehavior`, `settings`, `long` et `short` comme ci-dessus ; `id`, `version`, `ownerId`,
`forkedFrom` et `schemaVersion` arrivent avec la bibliothèque sur le compte (étape 5), qui est la première à en avoir
besoin. Les écrire avant, sans rien pour les lire, les aurait laissés dériver.

---

## Ce que « désactivé » veut dire

C'est le point où une erreur coûte de l'argent. **Aujourd'hui, l'absence de signal actif fait sortir la position** :
`judgeExit` sort dès que `!signal.long.shouldBeActive` (`perp-decision.ts`), et avec `exitBehavior` à
`STRATEGY_SIGNAL`, une stratégie sans règle fermerait au passage suivant une position ouverte par un latent ou à la
main. Le modèle doit donc distinguer deux états qui se ressemblent, et un test doit le figer.

| état d'un côté                            | entrée sur signal | sortie sur signal             | latents | protections |
| ----------------------------------------- | ----------------- | ----------------------------- | ------- | ----------- |
| règles actives, signal présent            | oui               | —                             | oui     | oui         |
| règles actives, plus de signal            | non               | **oui**, selon `exitBehavior` | oui     | oui         |
| règles **désactivées** (`enabled: false`) | non               | **non, jamais**               | oui     | oui         |
| côté **absent**                           | non               | non                           | non     | non         |

⚠️ La deuxième ligne a changé le 2026-11-26, pour une stratégie à règles (réalisé dans le bot) : un côté dont le signal
est retombé ne ferme plus que sur un changement d'avis survenu après l'ouverture. Une stratégie codée en dur garde la
règle de la table. Voir
[Le bot prioritaire, et la sortie sur un changement d'avis](#le-bot-prioritaire-et-la-sortie-sur-un-changement-davis).

Et pour la stratégie entière :

| contenu, règles désactivées des deux côtés | ce que c'est                                               | backtest                                 |
| ------------------------------------------ | ---------------------------------------------------------- | ---------------------------------------- |
| latents et protections                     | une stratégie d'entrées latentes                           | oui, entrées venues des latents          |
| protections seules                         | une **garde** : elle protège une position ouverte ailleurs | **rien à backtester**, et l'écran le dit |
| rien qui puisse agir                       | une configuration vide                                     | **refusée** à la validation              |

La garde envisagée le 2026-11-22 n'est donc plus un concept à part : c'est une stratégie de protections seules.

**Un côté absent face à une position de ce côté** (un short ouvert à la main sur une paire dont la stratégie n'a pas de
côté short) : aucune protection ne s'applique, et le bot ne touche pas aux SL et TP posés à la main sur elle. Le verdict
reste `not-required` — nue **par configuration** —, et non `unprotected` comme l'écrivait la première rédaction
(corrigé le 2026-11-23) : `unprotected` alerterait à chaque passage et lancerait cinq reprises qui recalculeraient la
même absence, le « refus permanent rejoué » de `known-gaps.md`. Ce qui ne se tait pas : quand **l'autre** côté est
protégé, le bot l'écrit en avertissement à chaque passage, et l'app le dit à la pose de l'ordre — c'est le cas qu'on
croirait couvert, puisqu'avant 0.36.0 une seule liste valait pour les deux côtés.

**Les ordres manuels sur une paire du bot** (décidé le 2026-11-23). Les ordres du bot n'ont pas de `cloid` : il ne
distingue pas les siens de ceux posés depuis l'app. Aujourd'hui, une paire sans latent purge donc **tous** les ordres
limite, stop et take-profit de son marché quand elle est à plat (`hl-protection.service.ts`, branche « à plat »), et en
position, tout SL ou TP qui ne correspond pas à son plan. **Depuis le 2026-11-25**, en position, elle annule aussi tout
ordre limite qui n'est pas `reduceOnly` (`entry-orders-in-position.ts`, dans le bot) : une position ouverte par un latent
laissait les autres latents au carnet, qui la faisaient grandir ou la retournaient (`known-gaps.md`, « Une position
ouverte par un latent laissait les autres latents au carnet »). Une garde n'y touche pas.

- **Une stratégie qui peut entrer** (signaux ou latents) : l'approche était permissive. ⚠️ **Remplacée le
  2026-11-26 par « le bot prioritaire »**, voir
  [la décision](#le-bot-prioritaire-et-la-sortie-sur-un-changement-davis). On peut toujours poser un ordre à la main
  sur sa paire, en sachant qu'il peut être annulé au passage suivant s'il ne correspond pas à la stratégie, et **l'app
  le dit à la pose**, avec le délai du prochain passage ; un ordre qui peut ouvrir une position demande en plus une
  confirmation à l'envoi.
- **Une garde** (protections seules) : **à plat, elle ne touche à rien**. N'ayant aucune source d'entrée, elle n'agit
  que lorsqu'une position existe. En position, elle remplace les SL et TP manuels par son plan, comme toute stratégie,
  et l'app le dit aussi.
- **Ce que l'app en dit, réalisé le 2026-11-23** (`open-orders/open-form/bot-pair-notice.util.ts`), dans le
  formulaire d'ordre, avec l'heure du prochain passage que le bot sert (`passSchedules`, trading-shared-types
  0.37.0) :

  | situation, au passage suivant                     | ce que l'app annonce                                                          |
  | ------------------------------------------------- | ----------------------------------------------------------------------------- |
  | à plat, la stratégie peut entrer, sans latent     | l'ordre limite ou stop est annulé s'il n'a pas été rempli                     |
  | à plat, avec des latents actifs                   | il **peut** l'être, s'il ne correspond à aucun                                |
  | à plat, une garde                                 | rien n'est touché                                                             |
  | une position, au moins une protection active      | tous ses SL et TP sont remplacés par le plan, ceux attachés à l'ordre compris |
  | une position, aucune protection active de ce côté | aucun SL ni TP n'est touché ; avertissement si l'autre côté est protégé       |
  | une position, un ordre limite non `reduceOnly`    | il est annulé s'il n'a pas été rempli ; de l'autre côté, conseil `reduceOnly` |
  | un côté qui décide                                | la position se ferme sur signal, selon `exitBehavior` (rien pour `NEVER`) ¹   |

  ¹ Depuis le 2026-11-26, pour une stratégie à règles : sur un `EXIT` de son côté **après l'ouverture** (« signal an
  exit after the position opened »), ou une entrée de l'autre côté. L'avis disait « no longer signal », la règle d'avant.

  Le profil illisible ou une position non lue se disent (« unknown », « if no position is open by then ») ; une
  paire de l'ancienne forme est dite refusée. Un ordre qui ne fait que réduire la position ne reçoit rien, et le
  trailing stop natif non plus : le bot le laisse dans `unmanaged`.

- **Marquer les ordres du bot par `cloid`**, pour qu'il ne touche que les siens, est **reporté** : c'est un chantier du
  gateway et du bot, avec deux points à mesurer d'abord. Voir `nest-trading-bot/docs/known-gaps.md`, « Order idempotency /
  duplicate protection ».

---

## Le bot prioritaire, et la sortie sur un changement d'avis

Décidé le 2026-11-26 (étape 3 bis de [l'ordre de réalisation](#lordre-de-réalisation)), **réalisé le même jour** : la
règle de sortie dans le bot, la confirmation et le texte de l'avis d'ordre manuel dans l'app.

### Ce que la simulation a montré

`judgeExit` ferme une position dès que le côté qui décide ne dit plus « en position » (`!shouldBeActive`,
`perp-decision.ts`). Les règles ferment donc **parce qu'elles n'ont pas d'avis**, y compris une position qu'elles n'ont
jamais ouverte. Mesuré par la simulation de l'étape 3 : 65 trades sur 86 entrés par un latent sur BTC en 4 h, 69 sur 92
sur ETH, refermés à la clôture de leur bougie. Rejoué sur les cas qu'un latent devait servir :

- **un long latent sur spanB, avec la règle `close <= spanB`** : la mèche touche spanB et la bougie clôture au-dessus —
  le rebond cherché — : la règle est fausse, la position est fermée à la clôture. La bougie clôture sous spanB — le
  support a cédé — : la règle est vraie, la position est tenue. Le comportement est **inversé**, parce qu'une clôture ne
  dit pas « touché puis rejeté ». Même inversion pour un short latent sur l'ema200 avec `close >= ema200` ;
- **un latent loin du prix pour un flash crash, à côté de règles de tendance** : fermé à la clôture, puisque la tendance
  n'est pas haussière pendant la chute ;
- **un ordre manuel au marché** : même sort, au passage suivant.

### La règle

**Les règles d'un côté ferment une position quand elles changent d'avis après son ouverture** : un `EXIT` de leur
timeline survenu après l'ouverture de la position. L'absence de signal n'est pas une sortie. Le reste ne change pas : un
signal d'entrée de l'autre côté (s'il décide) ferme et retourne, les protections ferment, `exitBehavior` filtre la
sortie sur signal.

| position                                          | aujourd'hui                                                     | avec la règle                                                                                            |
| ------------------------------------------------- | --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| ouverte par un signal                             | fermée au passage de « en position » à « hors position »        | **identique** : ce passage survient après l'ouverture                                                    |
| ouverte par un latent, à la main, sur flash crash | fermée au passage suivant si le côté ne dit pas « en position » | tenue, gérée par ses protections ; fermée si les règles entrent puis sortent, ou si l'autre côté signale |
| sortie manquée (bot arrêté, erreur, redémarrage)  | rattrapée : l'état vaut « hors position »                       | rattrapée : l'`EXIT` est daté après l'ouverture                                                          |

C'est le principe de Freqtrade : sa colonne de sortie vaut `1` pour sortir et `0` pour « no action »
(`strategy-customization.md`, relu en brut le 2026-11-26). Il s'en écarte sur un point, écrit dans
`nest-trading-bot/docs/trading/professional-practices.md`, « Une position que les règles n'ont pas ouverte ».

**Sans origine ni `cloid`, et sans appel d'API en marche normale** (décidé le 2026-11-26). La règle vaut pour toute
position du marché, quelle que soit la façon dont elle a été ouverte. Il lui faut une seule référence : **le moment où
le bot a vu la position pour la première fois**, retenu en mémoire, comme `entry-guard.ts` retient la dernière bougie
décidée. C'est la précision utile : un `EXIT` n'est rendu qu'à la clôture d'une bougie, et le bot passe 3 à 4 fois par
bougie (`pass-schedule.ts`).

Sans référence, la règle refermerait une position toute neuve sur une sortie qui la précède. Pendant toute la bougie
suivante, chaque passage voit encore l'`EXIT` de la dernière bougie close. Or, à plat après cette sortie, le bot pose
ses latents, et l'un d'eux peut être rempli dans la même bougie : sans référence, le passage suivant le refermerait.

**Au redémarrage**, la mémoire est vide : **une seule lecture des exécutions**, au premier passage, et seulement si une
position est à juger. `readPositionCycle` (`position-cycle.ts`) en tire `startedAt`, reconstitué par continuité de
`startPosition`, éprouvé sur 387 cycles réels. Un seul `userFills` vaut pour toutes les paires. Écartée : lire les
exécutions à chaque passage où une position est tenue « hors position », jusqu'à 120 de poids par lecture
(`userFills` : 20, plus 1 par tranche de 20 exécutions rendues, sur 1200 par minute ; `rate-limits-and-user-limits.md`,
relu en brut le 2026-11-26) pour une précision que la mémoire donne déjà.

### Le bot est prioritaire sur le manuel

**Une paire activée appartient au bot.** Le bot gère toute position de son marché comme la sienne : il remplace ses SL
et TP par ses protections (confirmé le 2026-11-26) et la ferme selon la règle ci-dessus. Trader à la main sur une telle
paire n'est pas un usage à servir. C'est la position de Freqtrade, relue en brut le 2026-11-26 : dans la section
Hyperliquid de `exchanges.md`, il suppose « owning » le compte et recommande d'éviter le trading manuel sur le même
compte pendant que le bot tourne ; une entrée manuelle passe par le bot (`/forcelong`, étiquetée `force_entry`), et un
stop annulé à la main est recréé (`stoploss.md`).

L'approche permissive du 2026-11-23 (voir [Les ordres manuels sur une paire du bot](#ce-que--désactivé--veut-dire)) est
donc remplacée. **Dans l'app** (décidé le 2026-11-26) :

- **ouvrir une position, ou poser un ordre qui n'est pas `reduceOnly`**, sur une paire activée reste permis, mais
  demande une **confirmation explicite** avant l'envoi. Elle dit ce que le bot en fera : il la gérera comme la sienne,
  remplacera ses SL et TP par ses protections, et ne la fermera que sur un changement d'avis de ses règles, un signal de
  l'autre côté ou une protection. Elle peut donc rester ouverte longtemps ;
- **réduire ou fermer reste libre**, sans confirmation : c'est le geste d'urgence quand le bot est arrêté ou en panne ;
- **pas de refus strict** : il retirerait un geste utile sans rendre le bot plus robuste.

**Réalisé le 2026-11-26** (`manualOpeningConfirmation`, `open-orders/open-form/bot-pair-notice.util.ts`) : une alerte,
avant l'envoi d'un ordre limite et avant la confirmation d'un ordre au marché. Elle dit qui gérera la position, quelles
protections remplacent les SL et TP de l'utilisateur, et ce qui la ferme sur un signal. Les cas tranchés à la réalisation :

| situation                                                               | confirmation                                                      |
| ----------------------------------------------------------------------- | ----------------------------------------------------------------- |
| un ordre `reduceOnly`, ou un déclencheur (un TP ou un SL)               | **aucune** : le geste d'urgence                                   |
| sans `reduceOnly`, mais la position lue dit qu'il la réduit ou la ferme | **aucune** : c'est réduire                                        |
| sans `reduceOnly`, et il retourne la position                           | oui, et elle le dit                                               |
| une **garde**, une paire sans stratégie, une paire de l'ancienne forme  | **aucune** : rien n'entre en concurrence, ou le bot n'y fait rien |
| le profil illisible, ou pas encore lu                                   | oui, et elle dit qu'on ne sait pas                                |
| la modification d'un ordre existant                                     | aucune, comme l'avis, qui se tait aussi sur elle                  |

Pour une garde, l'écart avec la décision est voulu : elle protège une position ouverte ailleurs, et en ouvrir une à la
main est son usage. La position lue est, pour un ordre au marché, relue à l'envoi ; pour un ordre limite, celle lue au
choix de la paire, puisque ce qu'il fera dépend de la position à son remplissage. Le message le plus long tient sans
défilement à 360 px, et son gris a été remonté pour passer 4,5:1 en clair (`docs/theming.md`).

### Ce qui reste à trancher à la réalisation

- ⚠️ **quand la lecture du redémarrage échoue** (exécutions indisponibles, début de cycle hors des 2000 dernières, chaîne
  rompue, nommés par `CycleDegradation`) : proposition, la position est réputée vue au démarrage, avec un avertissement
  qui nomme la paire. Seul un `EXIT` survenu pendant l'arrêt n'est alors pas jugé, et la position garde ses protections :
  c'est le pendant de la règle d'entrée au redémarrage, « au pire une entrée perdue » ;
- **les stratégies codées en dur** n'ont pas de timeline datée, seulement l'état du passage : proposition, elles gardent
  la règle d'aujourd'hui ;
- **la comparaison des temps** : un `EXIT` est daté du début de sa bougie (`TimelineSignal.time`) et rendu à sa clôture ;
  c'est la clôture qui se compare à la référence. Les cas à tester : un latent rempli pendant la bougie qui suit un
  `EXIT` (tenu), et rempli juste avant la clôture d'un `EXIT` (vu après elle : tenu aussi, par excès de prudence — la
  position garde ses protections, et le prochain cycle des règles la ferme) ;
- ⚠️ **deux lectures de l'heure d'ouverture coexistent** : `getHistoricalEntryTimestamp` (`hl-protection.service.ts`)
  prend la dernière exécution dont `dir` contient « open », et se replie sur `Date.now()` si les exécutions manquent.
  La lecture du redémarrage passe par `readPositionCycle`, pas par celle-là ;
- **la simulation** connaît l'heure d'entrée de chaque position (`block-simulation.ts`) : elle appelle la même décision,
  avec la même heure.

### Les limites qui restent, et ce qui a été écarté

- **Une seule position nette par marché.** Un latent long de flash crash est refermé si l'autre côté signale une entrée
  short pendant la chute. C'est une contradiction d'intentions, pas un défaut : seule une stratégie qui ne prend que des
  longs, ou un **sous-compte par stratégie** (la recommandation de Freqtrade, « one subaccount per bot »), sépare deux
  intentions contraires sur un même marché ;
- **écartée tant qu'aucun cas réel ne l'exige : une politique de sortie par origine** (un latent « géré par ses
  protections seules »), l'équivalent de `custom_exit` qui lit `enter_tag` chez Freqtrade. Elle exigerait de marquer
  les ordres par `cloid`, ajouterait du modèle et de l'interface, et rendrait le comportement moins prévisible. ⚠️
  TradingView rattache une sortie à une entrée (`strategy.exit(from_entry=...)`) : écrit de mémoire, sa page n'a pas pu
  être relue en brut (générée en JavaScript) ;
- **le `cloid` reste utile ailleurs** : pour que le bot cesse d'annuler les ordres manuels au carnet. Ça ne concerne pas
  la sortie.

---

## Le backtest du bloc

La simulation suit le bloc entier, et non plus les seules règles :

- **les règles de signal**, comme aujourd'hui (`buildBacktestReport`, remplissage à la clôture) ;
- **les entrées latentes limite**. Les latents à déclencheur sont **refusés**, au backtest comme à la validation, tant
  qu'ils ne peuvent rien ouvrir en réel (`known-gaps.md`, « Une entrée latente à déclencheur ne peut rien ouvrir »). Un
  limite n'est rempli que si le prix **traverse** sa limite : être touché ne veut pas dire être servi ;
- **les protections**, calculées par le même `planProtections` que l'exécution réelle, jamais par une copie ;
- **les protections d'une position ouverte par un latent s'activent au passage suivant**, pas à la bougie du
  remplissage, tant que la fenêtre décrite dans `known-gaps.md` existe.

**Dans une bougie, l'ordre des événements est inconnu.** La convention suivie est celle de Freqtrade
(`docs/backtesting.md`, « Assumptions made by backtesting », lue en brut le 2026-11-22) : « Low happens before high for
stoploss, protecting capital first », et le stop est évalué avant le take-profit. Leur option `--timeframe-detail`
rejoue une bougie ambiguë sur des bougies plus fines ; ici, elle est bornée par Hyperliquid, qui ne sert que « the most
recent 5000 candles » (soit environ 3,5 jours en 1m, 17 en 5m, 52 en 15m). **Le rapport compte les trades tranchés par
la convention**, pour qu'aucune décision prise par défaut ne passe pour une mesure.

⚠️ Un stop simulé remplit à son prix, sans glissement. C'est optimiste, et précisément là où les stops se déclenchent en
cascade (Osler, _Stop-loss orders and price cascades in currency markets_, Fed de New York, 2002). La note des limites
doit le dire.

**Les résultats ne font pas partie de la stratégie.** Un résultat désigne une version, une paire, un intervalle, une
fenêtre, un palier de frais et une version du bot. La marketplace de phase 1 n'en affiche aucun, et ne doit pas écrire
« validée » ou « testée » sur une stratégie publiée.

---

## Propriété, stockage et marketplace

**La bibliothèque passe sur le compte, dans un module `strategies` de `nest-mongo-user`** (décidé le 2026-11-23).

C'est le seul service qui ait une base de données : ni le bot ni le gateway n'en ont. Et il a déjà dépassé
l'authentification seule : il tient `tradingSettings` (la configuration des paires) et les données publiques de l'agent
qui signe. Il est de fait le **service du compte**, et les stratégies, puis les watchlists, sont des données du compte.

| option écartée     | pourquoi                                                                                                                                                                                                                                                                                                                                      |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| un nouveau service | la séparation la plus nette, mais un service de plus à déployer et à maintenir seul (Dokku, secrets, CORS, versions de Node), et un détenteur de plus de `JWT_USER_SECRET`, qui autorise les ordres auprès du gateway. Réexaminé le 2026-11-27 : pas maintenant, mais les données s'organisent dès aujourd'hui pour l'extraction (ci-dessous) |
| le bot             | il possède le catalogue et la validation, mais n'a pas de base, et mettre du stockage dans le processus qui passe les ordres ajoute du risque là où il coûte le plus                                                                                                                                                                          |

**Un module délimité, pour pouvoir l'extraire un jour sans réécriture** : ses propres collections (`strategies` et les
versions publiées, `watchlists` plus tard), aucun champ ajouté au document `User` hormis `roles`, et aucune dépendance
vers le code des utilisateurs en dehors de l'authentification.

### Un module organisé comme un service à venir

Décidé le 2026-11-27. Pas de micro-service tant qu'aucun besoin réel ne le justifie (charge, équipe, rythme de
déploiement), mais **les données et le code du module `strategies` s'organisent comme s'il devait en devenir un** :
l'extraire reviendrait alors à déplacer une base et un module, et à changer une URL.

- **Une base Mongo séparée dès maintenant.** Le module ouvre sa propre connexion (`connectionName` de
  `@nestjs/mongoose`) vers une base `strategies`, sur le même cluster que celle des comptes. Fait à l'étape 5b avec
  les identifiants de `MONGO_URI` et un autre nom de base (`STRATEGIES_DATABASE`, `strategies-dev` en
  développement) : pas de seconde chaîne de connexion, seulement un droit Atlas de plus. Rien ne la relie aux
  `users` ; le _watcher_ des comptes ne la voit pas, ce qui est voulu (une stratégie de la bibliothèque n'est pas
  exécutée). Coût accepté : une chaîne de connexion de plus à configurer et à déployer.
- **Aucune jointure avec les utilisateurs.** Un document porte `ownerId`, le `sub` du jeton, comme simple chaîne : ni
  référence Mongoose ni `populate` vers `users`.
- **Une identité qui tient hors de ce service.** Un document privé s'identifie par le couple (`ownerId`, `id`), l'`id`
  restant celui de l'app (`st_…`). Une version publiée reçoit son propre identifiant global (`pub_…`) : c'est lui que
  référencent les imports (`forkedFrom: { publishedId, version }`), jamais un `_id` Mongo.
- **Le publié est un instantané autosuffisant** : la version figée, le nom de l'auteur recopié au moment de publier, la
  date. La marketplace se lit sans consulter `users`.
- **Les droits passent par une interface.** Publier exige `strategy:publish`, lu dans `users` (voir plus bas) ; le module
  le demande à une interface (« ce compte a-t-il ce droit ? »), implémentée aujourd'hui par une lecture locale, demain
  par un appel au service des comptes.
- **Le module n'importe du reste que le garde d'authentification**, et son contrat d'API vit dans `trading-shared-types`,
  écrit comme celui d'un service distant.
- **Dans l'app, un service dédié** (`StrategyLibraryApiService`), pas une méthode de plus sur `UserService`. Son URL est
  aujourd'hui celle du User Service ; elle deviendra un réglage à part le jour de l'extraction, pas avant — un champ de
  configuration que rien ne distingue serait du bruit.

**Ce qui reste hors du module : les paires.** Elles vivent avec le compte, l'agent qui signe et le bot qui les lit. C'est
ce qui rend la frontière nette : stratégies et marketplace d'un côté, compte et exécution de l'autre.

⚠️ **La question du service séparé reviendra avec la marketplace (5e).** Si elle sert des lectures publiques, peut-être
sans authentification, les exposer depuis `nest-mongo-user` — qui détient les clés d'agent chiffrées — agrandit la surface
d'attaque du service qui garde ce qu'il y a de plus sensible. Critères à peser à ce moment-là : des routes publiques
nécessaires ou non, le volume de lecture attendu, et si l'isolation des clés vaut un service de plus.
**Tranchée le 2026-12-02** : la marketplace n'est lue que par des comptes connectés, sans route publique, et reste donc
dans `nest-mongo-user`. Le service qui garde les clés n'ouvre rien d'anonyme. La question reviendra le jour d'une
lecture publique.

### Une paire garde une copie, et sa provenance

Réexaminé le 2026-11-27, à partir d'une idée de l'utilisateur : des paires qui garderaient une **simple référence** vers
une stratégie, publique ou privée. Retenu : la paire garde la **copie** qu'elle exécute, plus sa provenance.

- **Une référence vivante ferait de chaque enregistrement un déploiement.** La bibliothèque accepte les brouillons :
  rouvrir la stratégie d'une paire active pour essayer une idée la ferait exécuter au passage suivant, ou refuser par le
  bot, et la paire cesserait de trader pour une édition faite pour réfléchir. Avec la bibliothèque « local d'abord »,
  l'écran montrerait une version que le bot n'exécute pas encore. Et l'édition d'un auteur changerait le bot d'un
  autre utilisateur qui référence sa stratégie publique.
- **Une référence épinglée** (`strategyId` + `version`) répond à la première objection, mais impose de garder toutes les
  versions pour toujours, couple le chemin de l'argent réel à l'état de la synchronisation, fait lire au bot deux
  collections, laisse `oracle-flow-reversion` (hors bibliothèque) avec sa propre copie, et défait le geste unique de 4d.
- **Le besoin derrière l'idée est réel** : améliorer une stratégie et en faire profiter ses paires. Il se sert par la
  **provenance** : la copie porte `strategyId` et `version`, l'app dit qu'une version plus récente existe, et un geste
  explicite l'applique aux paires choisies, avec le verdict du bot. C'est la référence, plus l'étape de déploiement.
  De mémoire, Freqtrade référence la stratégie par son nom mais ne la reprend qu'au rechargement, et une alerte
  TradingView garde l'état du script à sa création. ⚠️ Ni l'un ni l'autre relu dans leur documentation.
- ~~**Une seule collection `strategies`** porte les documents privés et, plus tard, les versions publiées~~ —
  contredit par « ses propres collections » plus haut, et **tranché le 2026-12-02** : une collection à part,
  `published_strategies`, dans la même base. Voir [La marketplace telle que 5e1 l'a faite](#la-marketplace-telle-que-5e1-la-faite).

### Les paires dans leur propre collection

Décidé le 2026-11-27. **Le vrai défaut de `tradingSettings` n'est pas sa taille, c'est l'écrasement.** `PATCH
/auth/strategy` remplace tout le champ d'un bloc, depuis la copie que la page a chargée : le PC qui modifie ETH à 10 h 10
renvoie la version de BTC qu'il a lue à 10 h 00, et efface sans un mot le réglage fait sur le téléphone à 10 h 05 — que
le bot exécute ensuite. Sur des paires qui pilotent de l'argent réel.

- **Une collection `pairs`** dans la base des comptes, un document par paire (propriétaire, exchange, nom, ratio,
  intervalle, activation, stratégie, version), écrite **paire par paire**, avec la version attendue et un `409` sur une
  écriture périmée — le même mécanisme que la bibliothèque ;
- **le compte fait autorité, sans file locale** : une paire pilote de l'argent réel, l'écrire exige un jeton (c'est déjà
  le cas). Le modèle « compte seul », écarté pour la bibliothèque, est le bon ici ;
- **le bot n'y voit rien** : `/internal/users` assemble `tradingSettings.<exchange>.pairs` depuis la collection, dans la
  forme `IExchange` d'aujourd'hui, et le _watcher_ surveille aussi `pairs` pour déclencher le webhook ;
- **une migration explicite** déplace les paires de `tradingSettings`, et dit ce qu'elle déplace ; l'activation de chaque
  exchange reste sur le compte ;
- **la limite des 10 000 caractères perd son objet** : elle ne protège plus que les réglages d'exchange, et une paire est
  bornée seule.

Commencer par les paires plutôt que par la bibliothèque (5a avant 5b) éprouve la version et le `409` côté serveur sur le
cas le plus simple, sans file d'attente locale.

**Réalisé côté serveur le 2026-12-01** (`nest-mongo-user`, `src/pairs/`), avec ce qui s'est tranché en route :

- **le contrat** est dans `trading-shared-types` (`exchange-pairs.ts`) : `PairRecord` (la paire, plus `id`, `exchange`,
  `version`, `createdAt`, `storedAt`), les corps de requête et les refus (`STALE_VERSION`, `PAIR_NAME_TAKEN`,
  `INVALID_PAIR`, `UNKNOWN_EXCHANGE`, `PAIRS_FULL`, `PAIRS_NOT_MIGRATED`), et les contrôles partagés. Une écriture sur une
  paire supprimée ailleurs répond `409 STALE_VERSION` avec `current: null` : une suppression est un changement comme un
  autre, que l'app montre ;
- **un nom par exchange**, tenu par un index unique (`ownerId`, `exchange`, `name`) : Hyperliquid ne tient qu'une
  position par coin, et deux paires sur le même coin se la disputeraient. Le bot retrouvait une paire par nom **et**
  intervalle, mais seul le formulaire de l'app empêchait le doublon ;
- **l'`id` est donné par le serveur** (`pr_` et 24 chiffres hexadécimaux), jamais réutilisé : l'historique des paires
  s'y rattachera ([roadmap.md](../roadmap.md#en-cours--lhistorique-et-lexplication-des-trades-du-bot)) ;
- **une suppression est réelle**, avec la version attendue, et laisse une ligne au journal du service (compte, paire,
  version, stratégie). Décidé le 2026-12-01 : une trace `deletedAt` aurait rendu l'index du nom partiel, pour ne dire
  que l'état final d'une paire, pas ce que le bot exécutait avant ;
- **la bascule est bornée des deux côtés** : tant qu'un compte garde des paires dans `tradingSettings`, elles sont
  servies telles quelles (le bot ne voit pas « zéro paire ») et toute écriture de paire est refusée
  (`PAIRS_NOT_MIGRATED`) — les deux sources ne peuvent pas porter la même paire. ⚠️ Repli et refus à retirer une fois
  la migration passée en production ;
- **la migration** (`npm run migrate:pairs`, `--apply` pour écrire) est tout ou rien par compte, ne corrige ni n'écarte
  aucune paire, et conditionne son écriture sur `tradingSettings` tel qu'elle l'a lu. À blanc sur la base de
  développement le 2026-12-01 : le compte n'y a **aucune paire** (une liste vide sur `hyperliquid`) ;
- **le _watcher_ surveille `pairs`, suppressions comprises** : une paire supprimée que le bot n'apprendrait qu'à la
  synchronisation suivante continuerait d'être tradée. En passant, un défaut corrigé : un flux en erreur programmait une
  relance **par** erreur levée — trente-deux d'un coup mesurées à la fermeture d'un test —, et en rouvrait après l'arrêt
  du service ;
- **`/auth/me` rend ce qui est rangé, objets vides compris** : il passait par le `minimize` du schéma `User`, qui
  retirait par exemple un `settings: {}` d'une stratégie. Le bot ne l'a donc jamais reçu jusqu'ici ; il le reçoit
  désormais, sans effet : il ne lit `settings` nulle part (aucune occurrence dans `nest-trading-bot/src`, vérifié le
  2026-12-01).

**Réalisé dans l'app le même jour.** Bot Strategies lit les paires dans `GET /pairs`, avec leur `id` et leur version, et
`/auth/me` pour les exchanges ; chaque geste fait **une** requête (`PairsApiService`), et l'écran ne change qu'à la
réponse du compte. Ce qui s'est tranché :

- **une écriture part à la version lue**, jamais à la plus récente de la liste : une modale ouverte avant qu'un autre
  geste aboutisse porte un contenu antérieur, et l'écrire sur la version suivante effacerait ce geste. Le compte refuse
  (`409 STALE_VERSION`), et une alerte montre ce qui diffère, champ par champ, avant de choisir _Keep mine_ (réécrire
  sur la version actuelle) ou _Keep theirs_ ; une paire supprimée ailleurs propose _Add it again_ ou _Discard mine_ ;
- **supprimer demande confirmation**, et dit qu'une paire activée cesse d'être exécutée ; une paire changée entre-temps
  redemande, en disant quoi ;
- **un interrupteur refusé revient à l'état du compte.** Le toucher l'a basculé à l'écran, et la valeur liée n'ayant
  pas changé, Angular ne le réécrivait pas : la page le remet elle-même. Il est grisé pendant l'écriture ;
- **une paire ne change pas d'exchange** : le compte ne l'écrit pas, l'app le dit avant d'envoyer ;
- **un compte non migré se signale** : ses paires sont nommées en tête d'écran (le bot les exécute, le compte refuse
  toute écriture de paire avant la migration), au lieu d'une liste vide. La liste est **fixée à chaque chargement** :
  recalculée sur la liste locale, elle nommait « non migrée » une paire qu'on venait de supprimer, puisque `/auth/me`,
  lu avant, la contient encore. Trouvé dans le navigateur, corrigé, et tenu par un test. ⚠️ Les deux lectures partent
  ensemble sans être atomiques : une paire supprimée ailleurs entre les deux serait nommée jusqu'au chargement suivant.
  Le refus `PAIRS_NOT_MIGRATED` du compte fait autorité, et l'avis disparaît avec le repli du serveur.

Les specs de la page jouent le compte avec `FakePairsApi` (`src/app/shared/testing/`), copié des refus et des versions
de `nest-mongo-user`, et dont les corps passent par les contrôles partagés (`checkPairWrite`) : un `id` envoyé dans la
paire y est refusé comme sur le serveur.

**Vérifié dans le navigateur le 2026-12-01**, sur la base de développement, avec une paire de test `xyz:BRENTOIL`
**désactivée** du début à la fin, puis supprimée. Un second onglet jouait l'autre appareil :

- création (`POST /pairs` → `201`, version 1), modification (`PUT` → `200`, version 2) ;
- une modale ouverte sur la version 3 pendant que l'autre onglet écrivait la 4 : `PUT` → `409`, l'alerte « Ratio: 9% on
  the account, 8% here. », puis _Keep mine_ → `PUT` → `200`, version 5 ;
- une suppression confirmée sur la version 5 alors que l'autre onglet avait écrit la 6 : `DELETE ?expectedVersion=5` →
  `409`, l'alerte redemande en disant le changement, puis `DELETE ?expectedVersion=6` → `204` ;
- à 360 px : les alertes en sombre (titre 16,83:1, message 7,75:1, boutons 6,8:1) et en clair (16,83:1, 5,24:1,
  15,84:1) ; l'avis « non migrée » en clair (5,17:1 et 6,28:1) et en sombre (5,29:1), 16 px de marge de chaque côté,
  aucun défilement horizontal.

Non vérifié à l'écran : l'interrupteur d'une paire et celui d'un exchange (les basculer écrit sur le compte ce que le bot
lit ; couverts par les specs), et la note « Not on the account », qu'aucun compte réel ne produit.
⚠️ Le bouton _Remove_ des alertes a la couleur de _Cancel_ : Ionic ne colore pas le rôle `destructive` en mode Material.

Le webhook de `nest-mongo-user` surveille les collections `users` et `pairs` (`mongo-watcher.service.ts`), pas la
bibliothèque : enregistrer une stratégie dans la bibliothèque ne resynchronisera donc ni le bot ni le gateway, et c'est
voulu. Le bot n'exécute que la copie rangée dans la paire, qui vit dans la collection `pairs` depuis 5a (2026-12-01).

⚠️ **Elle ne peut pas rejoindre `tradingSettings`.** Ce champ est un objet non typé (`Record<string, unknown>`), écrit en
bloc par `PATCH /auth/strategy` (retirée par 5a), et refusé au-delà de **10 000 caractères** de JSON (`users.service.ts`,
`updateStrategy`). Une bibliothèque y tiendrait mal ; il lui faut sa propre collection, typée. Et les copies portées par
les paires vont grossir avec leurs latents et leurs protections par côté : **à mesurer** contre cette limite avant la
migration.

**Les versions.** Chaque enregistrement crée une version. Publier **copie** la version courante dans un enregistrement
figé (la stratégie, sa version, quand, par qui) ; la stratégie reste celle de son propriétaire, qui peut continuer à la
modifier sans toucher à ce qui est publié. La marketplace est l'ensemble de ces enregistrements, et dépublier en retire
un sans l'effacer. Importer une version publiée crée une copie sous le compte de l'utilisateur, avec `forkedFrom` ; une
nouvelle version publiée ne modifie pas cette copie.

### Publier : un rôle et des droits

Décidé le 2026-11-23. Ouvrir la publication à tous pour la refermer le jour où d'autres utilisateurs arriveraient
changerait un comportement en cours de route ; un rôle donne le même résultat aujourd'hui, et rien à changer demain.

- **Un champ `roles` sur l'utilisateur**, une liste vide par défaut, écrite **par un script** de `nest-mongo-user`, comme
  `scripts/set-agent-key.ts` pour la clé de l'agent, et jamais par une route.
- **Les droits de chaque rôle sont écrits dans le code**, pas en base : `admin → ['strategy:publish',
'strategy:unpublish']`. Une route se protège par **droit**, pas par rôle : ajouter un rôle ou un droit ne touche pas
  aux routes. Les droits en base seraient prématurés.
- **Refusé par défaut, décidé par le serveur.** `/auth/me` renvoie les droits de l'utilisateur pour que l'app n'affiche
  « Publish » qu'à bon escient, mais c'est le verdict du serveur qui fait foi.
- ⚠️ **Le rôle se lit en base à chaque requête protégée, jamais dans le jeton.** `JWT_USER_SECRET` est partagé avec le
  gateway et le bot, et le bot **signe lui-même** des jetons utilisateur pour appeler le gateway
  (`nest-mongo-user/docs/service-tokens.md`) : un rôle écrit dans le jeton pourrait être fabriqué par un autre service.
  La lecture en base fait aussi qu'un rôle retiré cesse d'agir immédiatement, sans attendre l'expiration du jeton. Son
  coût : une lecture, sur les seules routes de publication.

Le jour où un utilisateur pourra publier, il suffira de lui accorder le droit : ni la forme des données ni les routes ne
changent.

#### Les droits tels que 5d les a faits

Fait le 2026-12-01, sur le contrat **0.44.0**. Le code : `src/auth/permissions/` et `scripts/set-roles.ts` dans
`nest-mongo-user`, `external-user.interface.ts` dans `trading-shared-types`, `account-permissions.util.ts` ici.

- **`User.roles`** est en `select: false` : les rôles ne sortent que nommés dans une projection, donc ni par
  `/auth/me` ni vers le bot, et l'inscription les retire de ce qu'elle rend. `enum` sur les rôles connus, appliqué à
  la mise à jour par `runValidators` — sans lui, un rôle mal orthographié se rangeait sans un mot.
- **`GET /auth/me` rend `permissions`** (`AccountProfile`), calculés par le serveur ; `/internal/users` rend toujours
  `ExternalUser`, sans droits. `permissions` est typé `string[]` : un service plus récent peut nommer un droit que ce
  build ne connaît pas. L'app lit par `hasPermission`, refusé par défaut — profil absent, champ absent (un service
  d'avant 5d), chaîne au lieu d'une liste.
- **`@RequirePermission('strategy:publish')`** pose `AuthGuard` puis `PermissionGuard`. Le refus est un `403
PERMISSION_REQUIRED` qui nomme le droit (`PermissionRequiredBody`), journalisé avec le nom **relu en base** : le
  journal nommait d'abord le `username` du jeton, donc ce que son signataire y avait écrit (trouvé par le test e2e).
  Un rôle inconnu en base ne donne rien et se journalise. Un garde posé sans droit échoue en `500` qui le nomme.
- **`npm run set:roles`** montre les rôles et les droits du compte, accorde ou retire, demande confirmation et relit.
  Il partage avec `set-agent-key` la désignation du compte (`scripts/pick-user.ts`).
- Prouvé dans `test/permissions.e2e-spec.ts`, sur une route montée pour le test (aucune vraie route n'exige encore
  de droit) : un rôle écrit **dans le jeton** ne donne rien, un rôle retiré cesse d'agir à la requête suivante avec le
  même jeton, un compte supprimé est refusé. Douze mutations du serveur et une de l'app, toutes attrapées.
- ⚠️ **Rien n'est visible dans l'app** : `hasPermission` n'a pas encore d'appelant. Où lire `/auth/me` pour l'écran
  de publication — `AgentStatusService` le lit déjà, un second `resource()` doublerait l'appel — se décidera à 5e.

#### La marketplace telle que 5e1 l'a faite

Décidé et fait le 2026-12-02, sur le contrat **0.45.0**, côté serveur seulement. Le code : `strategy-marketplace.ts`
et `forkedFrom` dans `strategy-library.ts` (`trading-shared-types`) ; `marketplace.*` et
`published-strategy.schema.ts` dans `nest-mongo-user/src/strategies/`.

- **Une collection à part, `published_strategies`**, dans la base `strategies`, un document par version publiée,
  **figé** hormis `unpublishedAt`. L'identité (`pub_…` global, contre propriétaire + `st_…`), le cycle de vie (figé
  et dépublié, contre éditable et purgé) et le public (tous les comptes, contre le seul propriétaire) n'ont rien en
  commun ; une seule collection aurait fait filtrer chaque requête et chaque index, l'index de purge compris.
- **Une fiche par document source**, sous un `publishedId` stable, avec ses versions numérotées 1, 2, 3 ; chacune garde
  la version du compte qu'elle copie. `GET /marketplace` rend la **dernière** version de chaque fiche publiée.
- **Le compte publie ce qu'il range** : `POST /marketplace` reçoit `{ strategyId, version }`, et copie le
  contenu que le compte tient à cette version, lu avec elle en une requête. Une autre version, un document supprimé
  ou absent : `409 STALE_VERSION` avec ce que le compte tient.
- **L'auteur est le nom relu en base** par `PermissionGuard`, qui pose désormais le compte sur la requête
  (`request.account`), jamais celui du jeton. Le document source n'est montré **qu'à l'auteur** (`source`).
- **Rejouer une publication** (même version du document, fiche publiée) rend la version existante en `200`, sans en
  créer une seconde. Deux publications simultanées : l'index unique `source_version` les départage — la même version
  rend la concurrente, une autre donne `409 PUBLISH_CONFLICT`. Aucune transaction : une publication est une
  insertion.
- **La description publiée est celle du document, depuis 0.48.0** (fait le 2026-12-06). Jusque-là le corps portait la
  sienne : deux sources pour un même texte, et une publication rejouée avec une **autre** description rendait `200` avec
  l'ancienne, sans rien dire. Le compte copie maintenant celle qu'il range, à l'identique. Changer la description change
  le document, donc sa version : la fiche en reçoit une nouvelle.
  - Elle reste **obligatoire** à la publication. Un document sans description, ou dont le texte n'est fait que d'espaces,
    donne `409 DESCRIPTION_REQUIRED` : la requête est juste, c'est le document qui ne peut pas être publié ainsi.
    `hasPublishableDescription` (types partagés) porte la règle ; l'app l'applique avant d'envoyer (5e2c).
  - Un corps qui porte encore une description est refusé (`400 UNKNOWN_FIELD`), jamais ignoré.
  - Éprouvé : 163 tests e2e, 10 mutations attrapées sur 10. Essayé en réel avec 5e2c.
- **Dépublier** (`DELETE /marketplace/:publishedId`, droit `strategy:unpublish`, n'importe quelle fiche) marque sans
  effacer, et rejoué rend la même chose. Publier de nouveau réactive la fiche avec une nouvelle version. La suppression
  d'un compte retire ses publications ; les copies importées par d'autres restent les leurs.
- **`forkedFrom`** (`{ publishedId, version, name, author }`) est accepté dans un document de la bibliothèque, rangé
  et rendu. Sur 0.45.0, une écriture qui ne le portait plus le retirait, comme `description` ; 0.46.0 l'a rendu
  immuable (section suivante).
- Prouvé dans `test/marketplace.e2e-spec.ts` (23 tests). Seize mutations : quinze attrapées ; celle qui retire
  l'unicité de (`publishedId`, `version`) survit, et c'est attendu — `source_version` l'implique déjà. ⚠️ Deux
  requêtes lancées ensemble par `Promise.all` ne se croisaient pas : la course est **provoquée** dans le test, une
  version concurrente insérée juste avant celle du service.
- **La perte de l'origine, mesurée sur 0.45.0** : l'app ne connaît pas encore `forkedFrom`. Le 2026-12-02, sur le
  compte de développement, une copie rangée avec `forkedFrom` (version 1) arrive dans l'app à la synchronisation sans
  rien renvoyer ; renommée dans le builder, l'app envoie un `PUT` sans le champ, et le compte la range en version 2
  **sans origine**, sans un mot. Un build plus ancien de l'app, celui du téléphone, ne le portera jamais : la
  correction ne pouvait être que du côté du compte. C'est ce qu'a fait 0.46.0.

#### L'origine d'une copie, immuable depuis 0.46.0

Décidé et fait le 2026-12-02, après la mesure ci-dessus. Le code : `checkForkedFromChange` dans `strategy-library.ts`
(`trading-shared-types`) ; `StrategiesService.replace` dans `nest-mongo-user`.

**Précisé par 0.47.0** (section suivante) : l'origine n'est plus dite « immuable » mais **écrite par le compte seul**, et
le refus s'appelle désormais `FORKED_FROM_SET_BY_ACCOUNT`. Les règles d'un remplacement ci-dessous ne changent pas.

- **Rangée à la création, jamais touchée ensuite.** Un remplacement qui omet `forkedFrom` garde celui du compte ; qui
  envoie le même (l'ordre des clés n'importe pas) est accepté ; qui le change, ou l'ajoute à un document rangé sans
  origine, rend `400 INVALID_STRATEGY_DOCUMENT` avec `FORKED_FROM_IMMUTABLE`, dont le message nomme l'origine rangée.
  Une version dépassée rend d'abord `409` : la relecture rend l'origine.
- **Immuable plutôt que « absent veut dire inchangé »**, parce que c'est un fait — la version publiée dont la copie
  est issue —, pas une préférence de l'utilisateur. Le modèle est celui des champs `IMMUTABLE` des API Google
  (AIP-203 : accepté s'il est égal, refusé s'il change) ; AIP-134 décrit le piège exact rencontré, un `PUT` où
  ajouter un champ devient incompatible pour un client plus ancien ; RFC 9110 §9.3.4 permet au serveur de ne pas
  ranger tel quel ce qu'il reçoit. Lus en brut le 2026-12-02.
- **Atomique** : la condition sur l'origine fait partie de la seule écriture Mongo, champ par champ, comme la
  version. Dix tests e2e dans `test/marketplace.e2e-spec.ts` ; neuf mutations du chemin d'écriture, huit attrapées.
  Celle qui retire `delete fields.forkedFrom` survit, équivalente — la condition garantit déjà l'égalité —, et la
  ligne est gardée pour que l'écriture ne dépende pas de cette condition pour ne pas toucher l'origine.
- **Le double de l'app** (`src/app/shared/testing/fake-strategy-library-api.ts`) suit la même règle, avec sa propre
  spec : sept tests, quatre mutations attrapées. Il ne rangeait pas l'origine du tout depuis 0.45.0, sans conséquence
  tant que l'app l'ignorait.
- **La règle pour un prochain champ optionnel du document** : un fait sur le document est immuable, comme
  `forkedFrom` ; une préférence éditable suit la sémantique de la RFC 7396 — absent veut dire inchangé, `null`
  retire — plutôt que le remplacement entier, qui efface tout champ qu'un build plus ancien de l'app ignore.
  `description` reste en remplacement entier, décidé à 5b, **sans risque de perte** — vérifié dans l'historique le
  2026-12-05 : le champ est dans le modèle de l'app depuis sa création (`ed8f19c`, 2026-09-08) et la synchronisation
  n'existe que depuis le 2026-12-01 (`58a7a7c`), donc aucun build qui écrit sur le compte ne l'ignore ; la lecture
  (`documentOfRecord`) et l'écriture (le document local, que le builder étale) le gardent, et un renommage dans le
  builder l'a gardé en direct le 2026-12-03. Ce qui reste vrai : l'app n'a **aucun écran pour la lire ni l'éditer** —
  elle ne vient que d'un import JSON ou d'une paire du bot (`toStrategyDocument`).
- **Trois points ouverts ici le 2026-12-03, tranchés par 0.47.0** (section suivante) : le compte ne vérifiait pas que
  l'origine existe — constaté : une copie portant l'identifiant d'une fiche dépubliée était acceptée ; un import
  devait l'envoyer dans son premier `PUT`, au risque de la perdre hors connexion ; et rien ne disait si une copie
  dérivée (conflit, Duplicate, JSON) la porte.

**Vérifié en direct le 2026-12-03**, sur le compte de développement, après le tag 0.46.0 et le redémarrage des trois
services : une copie créée avec son origine par l'API arrive dans l'app ; **renommée dans le builder**, l'app envoie un
`PUT` sans le champ (sa copie locale n'en a pas) et le compte la range en version 2 **avec son origine** — le cas
mesuré sur 0.45.0. Puis, côté API : une écriture d'un « téléphone » qui ignore le champ garde l'origine ; l'app, restée
à la version 2, édite à son tour, prend un `409` dont le `current` porte l'origine, et garde sa version en copie de
conflit ; changer l'origine, l'ajouter à une copie ou à une trace qui n'en a pas, l'envoyer à `null` ou mal formée
rend `400` sans rien écrire (la trace n'est pas ranimée) ; une version dépassée avec une autre origine rend `409` ; la
même origine aux clés réordonnées passe, et l'app reprend la version sans entrée au journal ; supprimée depuis l'app,
la trace garde l'origine, une résurrection avec une autre origine est refusée, sans elle la ranime avec la sienne, et
l'app la voit revenir. Aucune boucle d'envoi, aucun faux conflit ; la console ne montre que les refus provoqués.

#### L'import par le compte, depuis 0.47.0

Décidé le 2026-12-03, en revenant sur 5e1 — où l'app créait la copie et déclarait son origine —, et fait le même jour.
Le code : `MarketplaceImport`, `checkMarketplaceImport` et `StalePublishedVersion` dans `strategy-marketplace.ts`, le
refus d'une origine à la création dans `checkStrategyLibraryWrite` (`trading-shared-types`) ;
`MarketplaceService.importCopy` et `StrategiesService.insertImported` dans `nest-mongo-user`.

- **Importer, c'est le compte qui copie** : `POST /marketplace/:publishedId/import` avec `{ id, version }`. Le compte
  range dans la bibliothèque de l'importateur une copie de la version publiée — nom, description, bloc, forme —, en
  version 1, et pose lui-même `forkedFrom`, nom et auteur compris, lus dans sa fiche. Il publiait ce qu'il range ; il
  importe ce qu'il publie. Aucun droit n'est exigé : tout compte connecté lit la marketplace.
- **L'`id` vient de l'app et sert de clé d'idempotence** : la même requête renvoyée après une coupure rend `200` et la
  copie déjà faite, modifiée depuis comprise. Ce cas est jugé **en premier**, pour qu'une requête rejouée reçoive la
  même réponse même si la fiche a bougé entre-temps. L'`id` pris par autre chose — un autre document, une copie d'une
  autre fiche ou d'une autre version, une trace — rend `409 STALE_VERSION` avec un message propre à l'import.
- **Seulement la dernière version d'une fiche publiée**, celle que l'app montre : sinon `409 STALE_PUBLISHED_VERSION`
  avec la fiche telle que la marketplace la montre maintenant. Une fiche dépubliée ou inconnue rend `404`. La limite de
  500 documents s'applique.
- **`PUT` ne pose plus jamais d'origine** : une création qui en porte une — même vraie — rend
  `400 FORKED_FROM_SET_BY_ACCOUNT`. Un remplacement suit les règles de 0.46.0. Une copie publiée hors du contrat de la
  bibliothèque, qui ne peut venir que d'une écriture à la main en base, fait échouer l'import en `500` sans rien
  ranger.
- **Pourquoi** : l'origine est la **base** de la copie, la version publiée dont son contenu part. C'est elle qui
  permettra de dire qu'une version plus récente existe, et si la copie a été modifiée depuis ; une base fausse ferait
  conclure « pas modifiée » à tort, et une mise à jour écraserait des modifications. L'auteur est secondaire — le nom et
  l'auteur restent dans `forkedFrom` comme un instantané lisible, gardé si la fiche disparaît (décidé avec
  l'utilisateur le 2026-12-03). Avec l'import fait par le compte, la version 1 d'une copie est garantie identique à la
  version publiée qu'elle cite.
- **Les standards, lus en brut le 2026-12-03** : GitHub — `POST /repos/{owner}/{repo}/forks` est le seul chemin vers
  un fork ; ni la création ni la modification d'un dépôt n'acceptent de `parent`, présent dans les réponses seulement.
  AIP-203 `OUTPUT_ONLY` — un champ fourni par le serveur, sans effet en entrée. **Écart assumé** : AIP-203 demande
  d'ignorer sans erreur ; ici, renvoyer l'origine telle quelle passe toujours, mais la changer ou l'inventer est
  refusé, parce qu'un client qui le fait a un défaut à montrer.
- **L'import de la marketplace se fait en ligne** — on ne lit pas la marketplace sans jeton. **L'import JSON reste
  local**, sans compte, et crée un document sans origine.
- **Une copie dérivée part sans origine**, puisque toute création par `PUT` en est privée ; l'app la retire
  elle-même depuis 5e2a, et dit ce qu'elle fait (section suivante, où ce tableau est complété) :

  | chemin                                                                | origine                   | ce qui est dit                       |
  | --------------------------------------------------------------------- | ------------------------- | ------------------------------------ |
  | copie de conflit (`yieldToAccount`)                                   | non, l'original la garde  | le journal dit déjà « kept as copy » |
  | Duplicate                                                             | non                       | un nouveau document de l'utilisateur |
  | Copy as JSON                                                          | **oui**, pour information | —                                    |
  | import JSON                                                           | non                       | l'écran de vérification le dit       |
  | renvoi d'un document absent du compte, jonction avec un autre service | non                       | le journal le dit                    |

- Prouvé par 16 tests de plus dans `trading-shared-types` (713), 7 tests unitaires et 32 tests e2e sur l'import et
  l'origine dans `nest-mongo-user`, 21 de plus qu'avant (54 dans `test/marketplace.e2e-spec.ts`, 159 en tout) ; **treize
  mutations du chemin d'import, toutes attrapées**, chacune par le test qui nomme la règle. Le double de l'app
  (`fake-strategy-library-api.ts`) refuse une origine à la création et range une copie par `importElsewhere` ; trois
  mutations, attrapées. `verify` de l'app : 2286 tests.
- **Vérifié en direct le 2026-12-03**, sur le compte de développement, après le tag 0.47.0 et le redémarrage du compte
  et du bot : une vraie publication puis un vrai import rendent `201`, la copie en version 1 avec le bloc publié à
  l'identique et l'origine posée par le compte (auteur lu dans la fiche) ; le rejeu rend `200` et la même copie ;
  l'app la reçoit à la synchronisation, et **renommée dans le builder**, la range en version 2 avec son origine.
  L'auteur republie (fiche en version 2) : le rejeu du premier import rend encore `200` ; importer la version 1 ou une
  version 5 rend `409 STALE_PUBLISHED_VERSION` ; l'`id` de la copie pour la version 2, ou celui de la source, rend
  `409 STALE_VERSION` avec le bon message ; un `PUT` portant l'origine vraie de la fiche rend `400` ; un corps mal formé
  `400`, sans jeton `401`, une fiche inconnue `404` ; importer la version 2 sous un nouvel `id` rend `201`. Dépubliée,
  la fiche rend `404` à un nouvel import, et le rejeu d'une copie existante `200`. La bibliothèque n'a gagné que les
  deux copies légitimes ; le journal du compte a une ligne par import réel, aucune pour un rejeu ou un refus ; la
  console de l'app ne montre que les refus provoqués.
- **Deux documents du même nom** — levé par 5e2a dans la liste (section suivante), et dans le sélecteur des charts et des paires le 2026-12-06 seulement : la copie prend le nom publié, à l'identique —
  c'est ce qui garantit que sa version 1 égale la version publiée. Mesuré le 2026-12-03 : un auteur qui importe sa
  propre fiche voyait dans l'app deux « 5e1c import check » que rien ne distinguait. La liste montre désormais
  l'origine sous le nom de la copie.

#### L'origine dans l'app, depuis 5e2a

Fait le 2026-12-05. Le code : `StrategyDocument.forkedFrom` et `withoutOrigin` dans `strategy-document.model.ts` ;
`documentOfRecord` et `withAccountOrigin` dans `library-sync.util.ts` ; `planImport` dans `strategy-transfer.util.ts` ;
`duplicate` dans `strategy-library.service.ts`.

- **Portée, jamais écrite.** Relue du compte (`documentOfRecord`), étalée par le builder avec le reste du document,
  renvoyée égale par un remplacement — ce que le compte accepte. L'app ne la pose ni ne la change nulle part.
- **Reprise au compte.** Une copie rangée sur l'appareil avant 5e2a a été lue sans son origine : l'ancien
  `documentOfRecord` la laissait de côté. Le compte seul l'écrit, donc **à la même version la sienne fait foi** : un
  passage la rend au document sans rien envoyer ni rien inscrire au journal, et la réponse d'un remplacement qui
  l'omettait aussi. Sans cette règle, les copies déjà présentes n'auraient montré leur origine qu'à leur prochaine
  modification.
- **Retirée de toute copie dérivée, et dit** :

  | chemin                                      | origine                   | ce qui est dit                                                                           |
  | ------------------------------------------- | ------------------------- | ---------------------------------------------------------------------------------------- |
  | copie de conflit (`yieldToAccount`)         | non, l'original la garde  | le journal : « …kept as “X (conflict …)”, without its marketplace origin »               |
  | Duplicate                                   | non                       | rien : c'est un document neuf de l'utilisateur, et la liste ne lui montre aucune origine |
  | Copy as JSON                                | **oui**, pour information | —                                                                                        |
  | import JSON                                 | non                       | l'écran de vérification : « Imported as yours, without its marketplace origin. »         |
  | renvoi d'un document absent du compte       | non                       | le journal : « sent back », précisé « without its marketplace origin »                   |
  | jonction, un document que le compte n'a pas | non                       | le résumé de la jonction : « 2 to send, 1 of them without their marketplace origin, … »  |

  Un import JSON « already there » n'écrit rien : la copie rangée garde son origine, et dire qu'elle est perdue
  serait faux. Une jonction qui trouve la même copie sur le compte reprend l'origine du compte.

- **Montrée sous le nom**, dans la liste : « From “Basic HMA 9X21” v2 by rabby_01 » — la version **publiée** dont la
  copie part, pas celle du document. La ligne passe à la ligne plutôt que de couper la version et l'auteur derrière
  un nom long.
- Prouvé par 26 tests de plus (`verify` : 2312), dont six de bout en bout dans
  `strategy-library-sync.service.spec.ts`, contre le double du compte qui refuse comme lui une origine à la création
  ou changée : chacun tomberait en `400` si une copie dérivée la gardait. **Vingt mutations, toutes attrapées**, chacune
  par le test qui nomme la règle ; trois, d'abord mal formées, cassaient la compilation au lieu de la règle et ont été
  refaites.
- **Vérifié en direct le 2026-12-05**, sur le compte de développement, avec une source au nom de 78 caractères publiée
  puis importée par les vraies routes (`201`, origine posée par le compte) :
  - la synchronisation amène la source et la copie ; la liste montre deux documents du même nom, et sous la copie
    seule « From “…” v1 by rabby_01 » ;
  - **la reprise** : l'origine retirée du stockage de l'appareil, comme un build antérieur l'aurait rangée, revient au
    passage suivant — version 1, rien en attente, aucune entrée au journal, **aucun `PUT`** (relevé réseau) ;
  - **renommée dans le builder**, la copie passe en version 2 sur le compte avec son origine ;
  - **Duplicate** : la copie est acceptée en version 1, sans origine, sans problème de synchronisation affiché ;
  - **import JSON** d'un document portant une origine : « 1 imported, 1 without its marketplace origin. » (le message
    d'alors), rangé sur le compte sans elle ;
  - **à 360 px** : la ligne d'origine passe sur trois lignes sans rien déborder ; contraste calculé **7,75:1** en
    sombre et **5,24:1** en clair — le `p` d'`ion-label` corrigé par `theming.md`, dont elle hérite ;
  - aucune erreur en console, aucun appel à Hyperliquid. Les quatre documents de test ont été supprimés et la fiche
    dépubliée ; le compte ne range plus que les deux documents d'avant.
- **Constaté en passant, antérieur à 5e2a, corrigé le même jour** : le résumé des branches sous chaque nom (`ion-note`, « Long entry · Long exit… ») mesurait **4,47:1** en clair, sous le seuil de 4,5 — le `#777777` de `--ion-text-color-step-400`. Corrigé pour toutes les notes sans `color` par une règle globale : 5,24:1 en clair, 7,75:1 en sombre (`docs/theming.md`, « Un quatrième, l'`ion-note` sans `color` »).

#### La marketplace dans l'app, depuis 5e2b

Fait le 2026-12-06. Le code : `MarketplaceApiService` (les deux routes), `marketplace.util.ts` (ce qu'un refus veut dire, ce
que l'utilisateur a déjà), `MarketplaceImportService` (l'import), `marketplace-tab/` (l'écran).

- **Un onglet de la page Strategies**, à côté de « My strategies ». Chaque fiche montre son nom, sa version, son auteur, sa
  date, sa description (repliée au-delà de quatre lignes) et le résumé de ses branches. Une phrase en tête dit que personne
  n'a vérifié ces stratégies : le contrat ne publie aucun résultat. Lire les règles avant d'importer viendra plus tard.
- **Le résumé nomme les latents**, partout où il s'affiche : une stratégie qui n'entre que par eux se lisait « Draft — no
  rule yet » alors qu'elle pose des ordres.
- **Lue à l'ouverture, au tirer-pour-rafraîchir et au retour au premier plan**, jamais sur un minuteur. Un échec n'est pas
  une marketplace vide : la liste déjà lue reste, et une ligne le dit, avec « Retry », ou « Sign in » si le jeton est
  refusé. Sans jeton, rien n'est demandé au compte et les onglets restent.
- **La copie arrive par la synchronisation**, jamais écrite à la main dans la bibliothèque locale. Si l'appareil n'a pas
  rejoint le compte, ou si le passage échoue, le message dit que la copie est sur le compte et pas encore ici.
- **Une réponse perdue ne fait pas deux copies.** Après un échec réseau ou un `5xx`, la copie a peut-être été rangée : un
  passage le vérifie, et sinon la tentative suivante reprend le même `id`, que le compte reconnaît. Un `id` tenu par une
  trace de suppression en fait tirer un autre, une fois. ⚠️ Cet `id` ne vit qu'en mémoire : l'app fermée entre les deux
  tentatives, une copie rangée sans réponse se voit tout de même à la synchronisation suivante.
- **Ce qu'on a déjà se voit** : « In your library: v1, v2 » (les versions dont partent les copies), « Published by you ».
  Importer de nouveau se confirme, et la copie existante ne change pas.
- **Une fiche qui a avancé ou disparu** n'est pas importée : la liste est relue, et le message dit pourquoi.

Éprouvé par 20 mutations, toutes attrapées. À 360 px avec un nom long et un auteur de 40 caractères, rien ne déborde ;
contrastes calculés : 5,24:1 au plus bas en clair, 6,80:1 en sombre.

**Essayé en réel le 2026-12-06**, base de dev, depuis l'écran à 360 px, sur une fiche publiée pour l'essai : l'import range
la copie en v1 avec l'origine posée par le compte, et la marque passe à « In your library: v1 ». Une fiche passée en v2
pendant que l'écran montrait la v1 est refusée et relue ; une fiche dépubliée, de même. Aucun des deux refus n'a ajouté de
copie.

**Complété le 2026-12-08 sur un banc jetable** (le vrai service utilisateur sur un mongod en mémoire, le vrai bot, deux
comptes de test) : un compte importe la fiche d'un autre ; un second import se confirme et fait une seconde copie, pas
plus ; les réponses perdues à chaque fois, la copie est retrouvée en relisant le compte ; sans session, l'onglet le dit et
propose « Sign in ».

#### Publier dans l'app, depuis 5e2c

Fait le 2026-12-08, sur le contrat 0.48.0. Le code : `StrategyPublishingService` (l'enchaînement et ses questions),
`publishing.util.ts` (les règles), `AccountProfileService` (les droits).

- **La description s'écrit dans le builder**, sous le nom, 2 000 caractères au plus. Enregistrée sans les espaces qui
  l'entourent ; celle que personne n'a touchée reste au caractère près, sans quoi ouvrir et enregistrer fabriquerait une
  différence, donc un conflit. La copie d'une paire n'en a pas.
- **Publier se trouve dans le menu d'une stratégie**, si le compte en a le droit. Dans l'ordre : une description (sinon
  l'app propose d'ouvrir le builder), un passage de synchronisation, la fiche actuelle, le verdict du bot, la question, la
  requête. On ne publie que ce que l'utilisateur a sous les yeux **et** que le compte tient : une version arrivée d'un autre
  appareil arrête tout.
- **Le bot injoignable bloque**, à la différence d'un enregistrement : rien ne presse, et d'autres liront. C'est un
  garde-fou de l'app ; le compte ne juge pas les règles.
- **La question dit** ce que les autres verront, la version remplacée, le nom du compte, et l'auteur d'origine si la
  stratégie est une copie.
- **« Published as v2, changed since »** sous la stratégie, pour un compte qui publie.
- **Dépublier** se trouve au même endroit, et dans l'onglet Marketplace sur **toute** fiche : le droit vaut pour toutes, et
  c'est le seul chemin vers celle dont la stratégie a été supprimée.
- **Supprimer une stratégie publiée laisse sa fiche en ligne**, et la confirmation le dit. Faute de lire la marketplace en
  2 secondes, elle le dit au conditionnel.
- **Une réponse perdue** n'est pas présentée comme un refus, et réessayer ne publie pas deux fois.
- **Les droits et l'agent viennent d'une seule lecture** de `/auth/me` (`AccountProfileService`), au moment où un wallet se
  connecte. Un échec se retente à l'ouverture de Strategies, et le menu dit pourquoi « Publish » manque. ⚠️ Un droit accordé
  par `set:roles` n'arrive qu'à la connexion ou au démarrage suivants.

Éprouvé par 32 mutations, toutes attrapées. À 360 px, dans les deux thèmes, rien ne déborde ; 5,24:1 au plus bas.
⚠️ Une description très longue repousse les règles vers le bas du builder, le champ n'ayant pas de hauteur maximale.

**Essayé en réel le 2026-12-08**, base de dev, vrai bot, depuis l'écran à 360 px : publier sans description propose de
l'écrire ; la description tapée est celle de la fiche v1 ; modifiée, la stratégie se republie en v2 ; supprimée, elle laisse
sa fiche, retirée ensuite depuis l'onglet Marketplace.

**Complété le même jour sur le banc jetable** décrit plus haut :

| Cas                                            | Ce qui se passe                                                                                |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| compte sans droit                              | ni « Publish » ni « Unpublish », dans le menu comme dans l'onglet                              |
| droit retiré pendant que l'écran l'offre       | `403`, « your account is not allowed to », droits relus, les deux gestes disparaissent         |
| administrateur, fiche d'un autre               | « It was published by alice-test, not by you. », puis la fiche est retirée                     |
| l'auteur republie ensuite                      | v3 : la numérotation continue. Rien ne lui a dit que sa fiche avait été retirée                |
| bot injoignable, ou règles refusées par le bot | rien n'est envoyé, la raison est affichée                                                      |
| réponse perdue, en publiant ou en dépubliant   | « No confirmation that… », et une seule version. La liste relue montre déjà l'état réel à côté |

⚠️ Dans le dernier cas, le message reste au doute alors que la relecture a tranché ; l'import, lui, conclut de sa
relecture. Une réponse perdue fait aussi **renvoyer la requête par le navigateur**, ce qui comptait pour les ordres :
[roadmap.md](../roadmap.md#le-navigateur-peut-envoyer-un-ordre-deux-fois--corrigé-2026-12-08).

**Mettre à jour une copie sur une version publiée plus récente** — conçu le 2026-12-03, pour après 5e2 (le « version N
disponible » reporté en 5e1). Sur le modèle de `merge-upstream` de GitHub (lu en brut : `fast-forward`, `none`, `409`
en cas de conflit) :

- l'app voit la base (`forkedFrom.version`), la dernière version publiée et le contenu de la base, figé ;
- **le compte applique la mise à jour** en une seule écriture qui remplace le contenu **et** fait avancer la base,
  protégée par la version attendue. C'est le seul autre chemin, avec l'import, qui écrit l'origine ;
- **champ par champ** : un nom ou une description changés par l'utilisateur sont gardés ; **le bloc d'un seul
  tenant**, jamais fusionné à l'intérieur — une fusion d'arbres de règles produirait une stratégie que personne n'a
  écrite ni éprouvée ;

  | logique de la copie | logique de l'auteur | résultat                                        |
  | ------------------- | ------------------- | ----------------------------------------------- |
  | inchangée           | inchangée           | rien à faire (au plus le nom ou la description) |
  | inchangée           | changée             | mise à jour (fast-forward)                      |
  | changée             | inchangée           | la logique de la copie reste, la base avance    |
  | changée             | changée             | conflit, que l'utilisateur tranche              |

- **un conflit n'est jamais forcé en silence** : prendre la version de l'auteur garde d'abord celle de l'utilisateur
  en copie séparée — la bibliothèque n'a pas d'historique, un écrasement serait irréversible — ; garder la sienne fait
  avancer la base sans toucher au contenu ; « plus tard » ne change rien ;
- **jamais automatique**, et rien ne change côté bot : une paire garde sa copie de la stratégie jusqu'à « Apply » (5c2).
  Backtester les deux versions avant de choisir.
- ⚠️ Après une mise à jour, la version importée au départ n'est plus visible sur la copie : une ligne du journal du
  compte et une entrée du journal de l'app la gardent, sans champ de plus.
- ⚠️ Un auteur supprimé emporte ses publications, donc la base : l'app devra dire « comparaison impossible », pas
  deviner.

**La synchronisation**, rendue nécessaire par le modèle de session : on construit et on backteste aujourd'hui sans jeton,
seule l'adresse du wallet étant mémorisée, alors que `nest-mongo-user` exige une authentification.

1. le serveur fait autorité quand l'utilisateur est authentifié, le stockage local sinon — jamais les deux en silence ;
2. à la première connexion, la bibliothèque locale rejoint le compte de façon **explicite**, avec la sémantique de
   l'import existant (« déjà là », ou copie sous un nouvel `id`, annoncée) ;
3. chaque document porte sa version, et le serveur refuse une écriture périmée : l'app montre le conflit au lieu
   d'écraser ;
4. une écriture faite sans jeton reste locale, marquée visiblement comme non synchronisée ;
5. la bibliothèque locale est rangée par wallet, le serveur par compte : la correspondance est à établir.

Le même mécanisme servira plus tard aux watchlists : il se construit une fois, pour deux collections.
Décidé le 2026-12-15, avec une autre règle de conflit (un chart par paire interdit la copie) :
[account-sync.md](../watchlist/account-sync.md).

**Local d'abord, confirmé le 2026-11-27**, en connaissant son coût. Le jeton ne vit qu'une heure
(`JWT_EXPIRES_IN=3600s` dans `nest-mongo-user`) : une bibliothèque « non synchronisée » sera l'état courant, et la
synchronisation se fera surtout à la connexion suivante — entre le PC et le téléphone, les conflits seront réels.
L'option écartée, le compte seul (lire hors connexion, n'enregistrer qu'avec un jeton, comme TradingView pour ses
scripts), était plus simple mais demandait un mot de passe par heure d'édition. Allonger le jeton n'est pas une issue :
le même jeton autorise les ordres auprès du gateway.

**Le contrat vit dans `trading-shared-types`** (`strategy-library.ts`, 0.40.0) — `nest-mongo-user` en dépend donc, comme
le bot et l'app :

- le compte range le document tel que l'app l'écrit (`StrategyLibraryDocument`), et y ajoute `version` (1 à la première
  écriture, +1 à chacune, suppression comprise), `storedAt` et `deletedAt` (`StrategyLibraryRecord`) ;
- `PUT /strategies/:id` porte la version attendue (`expectedVersion`, **0** pour un document jamais rangé) ; toute autre
  valeur que la version réelle donne `409 STALE_VERSION` avec ce que le compte range, création comprise ;
- une suppression laisse une trace, contenu compris : l'autre appareil l'apprend, et la réécrire la fait revivre ;
- **un seul document par `id`, jamais d'historique** : une écriture remplace le contenu, `version` ne fait que
  compter. Une trace est purgée par MongoDB (index TTL) **90 jours** après sa suppression
  (`STRATEGY_TRACE_RETENTION_DAYS`, décidé le 2026-12-01). Un appareil qui revient plus tard avec une écriture en
  attente reçoit `409` avec `current: null` : rien ne revit en silence. ⚠️ L'app ne distingue plus alors une trace
  purgée d'un document jamais vu : un document absent de la liste et sans écriture en attente se retire en local
  (étape 5c) ;
- `checkStrategyLibraryDocument` contrôle la forme et la taille, partagé pour que l'app sache avant d'envoyer : un champ
  inconnu est nommé et refusé, la forme 1 refusée (l'app migre avant), 32 768 caractères de JSON au plus par document,
  500 documents au plus par compte ;
- les `id` restent ceux de l'app (`st_…`), et les références de la watchlist (`strategyId`) survivent au passage sur le
  compte. L'import JSON refuse un `id` hors du motif partagé (`STRATEGY_ID_PATTERN`) depuis le 2026-12-28 : il passe
  par le même `checkStrategyLibraryDocument`.

Le compte et le wallet sont en 1:1 (`walletAddress` est unique dans le schéma `User`) : la correspondance du point 5
ci-dessus est donc l'adresse du wallet, sans table à tenir.

#### La synchronisation telle que 5c1 l'a faite

Décidé et fait le 2026-12-01. Le code : `library-state.util.ts` et `library-sync.util.ts` (les règles, en fonctions
pures), `StrategyLibrarySyncService` (les passages), `StrategyLibraryApiService` (les trois routes). Depuis le
2026-12-15, ce qui n'est pas propre aux stratégies — l'état local, le passage, les refus du compte — vit dans
`core/sync/`, commun avec les charts à venir ; ces fichiers gardent les mêmes exports, et la copie en conflit, l'origine
et la jonction ([account-sync.md](../watchlist/account-sync.md#un-moteur-de-synchronisation-pour-deux-collections)).

- **Chaque document garde la version du compte sur laquelle il repose** (`base`, 0 s'il n'a jamais été rangé) et **ce
  qui reste à envoyer** (`pending` : rien, une écriture, une suppression). Le stockage local passe au format 2
  (`WalletLibrary`) ; la liste nue d'avant se lit toujours, chaque document devenant une écriture en attente.
- **Un conflit se règle comme Joplin le fait** — lu en brut dans sa documentation (`readme/apps/conflict.md`) : il copie
  la note locale dans un carnet « Conflicts », puis la note distante la remplace. Ici, la version du compte garde
  l'`id`, donc les références de la watchlist ; celle de l'appareil est gardée sous un nouvel `id`, nommée « (conflict
  MM-DD HH:mm) », et envoyée comme une création. Le journal le dit. Rien ne bloque, rien n'est écrasé, rien n'est
  perdu. Écarté : un choix à chaque conflit, qui laisse le document bloqué tant qu'on n'a pas répondu, pour une
  bibliothèque qui n'exécute rien (une paire garde sa copie). Même règle quand le compte a supprimé le document, ou ne
  l'a plus. Une suppression faite ici sur un document modifié ailleurs n'est pas appliquée, et c'est annoncé.
- **La jonction est explicite**, comme décidé : tant que l'appareil n'a pas rejoint le compte, rien ne part. Le plan
  (ce qui sera envoyé, ce qui est déjà là, ce qui deviendra une copie) s'affiche, et « Send » l'applique. Une jonction
  qui n'enverrait rien se fait seule.
- **Un document absent du compte sans trace n'est pas retiré sans demander**, à rebours de ce que le contrat prévoyait
  (« se retire en local ») : une trace purgée et un compte vidé ou remplacé se ressemblent trait pour trait. L'écran
  demande : le retirer ici, ou le renvoyer au compte.
- **Les `base` sont liées à l'URL du service de comptes.** Si elle change (de développement à production), tout
  redevient une écriture en attente et la jonction est redemandée. Sans cela, le compte de production vide aurait fait
  retirer ici tout ce qui avait été synchronisé avec le développement.
- **Quand ça part** : après chaque geste sur la bibliothèque, quand un jeton arrive (connexion, session restaurée,
  wallet changé), à l'entrée de la page Strategies, au tirer-pour-rafraîchir. Jamais sur un minuteur. Un passage à la
  fois ; un passage demandé pendant un autre est fait juste après, une fois.
- **Un échec ne perd rien** : réseau, `401`, `500` laissent les écritures en attente, et la ligne d'état le dit. Un
  document que le contrôle du contrat refuserait (`checkStrategyLibraryDocument`, un nom de plus de 120 caractères par
  exemple) n'est pas envoyé, et la raison s'affiche sous lui.
- **Ce qui se voit** : une ligne d'état en haut de la page Strategies (« 2 changes not on your account yet · Sign in »,
  « Synced at 14:03 », « Sync failed: … · Retry »), « Not synced yet » ou « Cannot sync: … » sous un document, et le
  journal des passages, signalé sur la ligne d'état tant qu'il n'a pas été ouvert.

Vérifié le 2026-12-01 dans le navigateur, contre `strategies-dev` : jonction d'une bibliothèque vide, création et
édition (`PUT` à la version attendue 0 puis 1), un vrai `409` — la copie locale ramenée à une version périmée, ce que
le serveur ne distingue pas d'un autre appareil — réglé par une copie « (conflict …) » envoyée en création, puis deux
`DELETE` acceptés, relus sur Atlas comme des traces datées. Contrastes calculés à 360 px dans les deux thèmes : 5,24:1
au plus bas (« Not synced yet » et l'heure du journal, en clair). Un vrai conflit entre deux appareils a été éprouvé le 2026-12-06 (section suivante).

#### Modifier et supprimer sans perte, depuis le 2026-12-06

Un audit avant la suite de la marketplace a trouvé une perte **muette**. Un passage de synchronisation pouvait
tomber pendant que l'éditeur était ouvert : la `base` avançait avec la version de l'autre appareil, et « Save »
écrivait par-dessus à la bonne version. Le compte acceptait sans `409`, et le travail de l'autre appareil
disparaissait. Le même défaut frappait un second « Save », l'éditeur restant ouvert après un brouillon
incomplet, quand le premier avait perdu un conflit.

- **On ne remplace que ce qu'on a lu** (`applySave`). `library.save(document, read)` exige ce dont l'édition
  est partie, ou `null` pour un document neuf. La comparaison porte sur le contenu (`sameContent`) et non sur la
  version, que nos propres écritures font avancer.

  | Ce qui est rangé au moment du « Save » | Ce qui se passe                                                           |
  | -------------------------------------- | ------------------------------------------------------------------------- |
  | ce qu'on a lu                          | remplacé                                                                  |
  | autre chose, et on a édité             | ce qui est rangé reste ; l'édition devient une copie « (conflict …) »     |
  | autre chose, sans rien avoir édité     | ce qui est rangé reste, sans copie ; l'éditeur le dit et se ferme         |
  | déjà ce qu'on veut ranger              | rien à faire                                                              |
  | plus rien (supprimé ailleurs)          | l'édition devient une stratégie neuve, l'ancien `id` n'est pas ressuscité |

  L'éditeur l'explique dans une **alerte**, et continue sur la copie.

- **Supprimer suit la même règle** (`applyRemoval`) : une version arrivée pendant que la confirmation était
  ouverte n'est pas supprimée, et un toast le dit.
- **Supprimer se confirme.** L'alerte nomme les paires tirées de la stratégie (elles gardent leur copie, rien ne
  change pour le bot) et les charts de l'appareil qui la perdent. Sans jeton, ou sans réponse du compte en deux
  secondes, la phrase reste vraie sans les nommer.
- **Une stratégie neuve n'existe qu'à son premier « Save »** (`library.draft`). « + » puis « Cancel » laissait une
  « New strategy » vide, envoyée au compte.
- **Fermer l'éditeur demande avant de perdre des modifications**, copies de paires comprises. `canDismiss` est
  posé par l'éditeur sur son `ion-modal` : Cancel, bouton retour, Échap et balayage y passent tous.
- **Une réponse du bot arrivée après un abandon ne ferme plus rien.** Elle aurait fermé la modale d'en dessous,
  celle de la paire, en lui rendant le document.

Éprouvé : 29 mutations du code, toutes attrapées par les specs. Dans le navigateur, à 360 px, avec un wallet de
test sans jeton : suppression annulée, « + » puis Cancel, Cancel, Échap et bouton retour (par l'événement d'Ionic)
sur une modification, et une version écrite dans le stockage pendant l'édition.

**Éprouvé à deux appareils le même jour** : le volet du navigateur intégré et Chrome, deux bibliothèques locales sur le
même compte de développement.

- Une stratégie changée dans Chrome, et une autre supprimée, pendant que le volet les éditait : la version de Chrome
  garde l'`id`, la supprimée n'est pas ressuscitée, et les deux éditions du volet sont gardées en copies, annoncées.
- Deux « Save » de suite dans Chrome sans refermer l'éditeur, sur une stratégie changée entre-temps dans le volet : le
  premier prend le `409` du compte, le second n'écrase plus la version du volet.
- Une version arrivée pendant que la confirmation de « Delete » était ouverte : rien n'est supprimé, le toast le dit.
- « Delete » nomme la paire liée, lue sur le compte. Le balayage de l'éditeur d'une paire (geste simulé) demande avant de
  perdre une modification ; aucune écriture n'est partie vers la paire.

⚠️ Dans le deuxième cas, rien n'est perdu, mais **deux copies** restent, une par « Save » : l'éditeur ne suit pas la copie
qu'un passage de synchronisation fait de son premier enregistrement. Le bouton retour d'un vrai téléphone reste à
essayer.

#### La provenance telle que 5c2 l'a faite

Décidé et fait le 2026-12-01, sur le contrat **0.43.0**. Le code : `pair-provenance.util.ts` (les règles, en fonctions
pures), la modale de paire et la page Bot Strategies (les gestes), `exchange-pairs.ts` dans `trading-shared-types`
(le contrat), `pairs.service.ts` dans `nest-mongo-user` (le rangement).

- **La provenance est `{ strategyId, version, name }`** (`PairProvenance`) : le document, la version **du compte**
  appliquée, et son nom à ce moment-là. Le nom gardé est celui que la carte affiche, jamais le nom courant : un
  renommage fait une nouvelle version, et « From “long only” v1 » attribuait à la v1 un nom qu'elle n'a jamais porté
  (vu dans le navigateur le 2026-12-01). Il sert aussi quand le document a quitté la bibliothèque.
- **Le bot ne la voit pas.** `pairDocumentOf` a disparu au profit de deux vues : `exchangePairOf` (ce que lit le bot,
  `IExchangePair` sans provenance) et `storablePairOf` (ce que l'app réécrit, provenance comprise). Supprimé plutôt que
  changé de sens, pour que chaque appel choisisse. Le compte retire la provenance d'une paire écrite sans elle : c'est
  pourquoi chaque geste de la page — un interrupteur, un stop réglé — renvoie la paire par `storablePairOf`, sans quoi
  il la délierait en silence.
- **Quand elle se pose, se garde, se retire** : choisir un document dans la modale la pose, **après un passage de
  synchronisation**, à la version que le compte range, et c'est ce contenu qui devient la copie ; un document dont des
  changements d'ici n'ont pas rejoint le compte n'a pas de version à nommer, la paire en prend la copie sans lien, et la
  modale le dit. Éditer la copie la garde. Choisir une stratégie codée la retire à l'enregistrement.
- **Ce que dit la carte** : « From “X” v3 », puis « · edited since », « · v5 available · Apply », « · no longer in
  your library » ou « · library not synced ». Un document absent n'est déclaré parti qu'après un passage de
  synchronisation **lancé après la lecture des paires** — un autre appareil a pu le créer et y lier la paire entre-temps
  ; d'où la synchronisation à l'entrée de Bot Strategies. « Edited since » compare la copie au document passés tous
  deux par `pairStrategyOf`, pour qu'un `settings: {}` d'un build plus ancien ne se lise pas comme une édition. Et
  avec les défauts des protections en toutes lettres (`followMode`, `boundedByEntry`), depuis le 2026-12-30 : l'éditeur
  les écrit sur tout un côté dès qu'on y touche une protection, et une paire revenue à l'identique restait « edited
  since ». « Apply » compare de la même façon.
- **« Apply »** dit ce qui change, côté par côté (règles, interrupteur, latents, protections, comportement de sortie),
  prévient si la paire est activée, demande le verdict du bot — un bot injoignable avertit et laisse passer, comme la
  modale — puis écrit à la version lue de la paire. Le bloc vient entier, comme dans la modale. Paire par paire :
  appliquer à plusieurs paires depuis la bibliothèque viendra plus tard.
- **« Save to library »** (bouton glissé de la carte) range la copie comme un document, le synchronise, puis lie la
  paire. Si le passage n'aboutit pas, le document reste sur l'appareil, la paire sans lien, et c'est dit. Une stratégie
  codée est refusée : la bibliothèque est faite de règles.
- ⚠️ **Pas d'empreinte, limite acceptée** : quand la bibliothèque est passée à une version plus récente, l'app ne sait
  plus si la copie avait été éditée depuis celle qu'elle nomme (le compte ne garde pas les anciennes versions). La
  carte dit « v5 available » sans prétendre que la paire est intacte.

Vérifié le 2026-12-01 dans le navigateur, contre le compte de développement, sur une paire `xyz:BRENTOIL` **désactivée**
créée pour l'occasion : la stratégie HMA 9/21 importée (v1), choisie dans la modale — un `GET /strategies` avant le
lien, puis `POST /pairs` rendu avec la provenance v1 ; le document passé en v2 (règles short éteintes, renommé) ; la
carte « v1 · v2 available · Apply » ; l'alerte « Short: rules turn off. », le verdict du bot, puis `PUT` à la version 1
rendu en version 2 avec la provenance v2 ; « Save to library » : un document neuf en v1 et la paire en version 3, liée,
lue « current » et non « edited since ». Contrastes calculés à 360 px dans les deux thèmes : ligne de provenance
6,37:1 en clair et 6,00:1 en sombre, « Apply » 15,84:1 et 6,80:1, bouton glissé 6,39:1 et 7,48:1, la note « without a
link » 5,43:1 et 8,68:1 — mise sur `warning-shade`, la base jaune d'Ionic tenant 1,59:1 en clair. Les cinq boutons
glissés tiennent 324 px sur 360.

⚠️ **`tradingSettings` approche sa limite** — le « à mesurer » ci-dessus, mesuré le 2026-11-27 : une paire HMA 9/21 des
deux côtés, avec un latent et deux protections par côté, fait 1 879 caractères ; le compte en tient **5** sous les
10 000, moins avec des règles plus riches. Au-delà, `updateStrategy` lève une `Error` nue, donc un `500` anonyme. La
limite date du squelette initial de `nest-mongo-user`, sans motif écrit. **Résolu côté serveur par 5a** (2026-12-01) : la
route et sa limite sont retirées, et une paire est bornée seule (`MAX_PAIR_DOCUMENT_CHARS`, 32 768 caractères).

**La validation** (décidé le 2026-11-23). `nest-mongo-user` ne connaît pas le catalogue, qui appartient au bot. La
bibliothèque accepte donc les **brouillons**, comme aujourd'hui en local : le service ne contrôle que la forme et la
taille. Le verdict du bot (`POST /exchanges/strategies/validate`) est exigé pour **attacher** une stratégie à une paire
et pour la **publier** ; le bot revalide de toute façon chaque paire à chaque passage.

**La version** est un entier, incrémenté par le serveur à chaque enregistrement, qui sert aussi à refuser une écriture
périmée. Une empreinte du contenu n'aurait d'usage que pour rattacher des résultats stockés, ce que la phase 1 ne fait
pas.

---

## La migration

Un changement cassant, accepté à ce stade du projet, mais jamais silencieux.

- **Les paires enregistrées** : `rules.long` et `rules.short` deviennent `long.signals` et `short.signals`, activés ;
  chaque entrée latente rejoint le côté de son `side` ; `exitBehavior` passe dans la stratégie ; l'intervalle reste.
- **Une entrée latente reçoit le drapeau qui reproduit ce que le bot faisait** : il ne la posait que si le groupe **et**
  l'entrée portaient `enabled: true`, alors qu'un drapeau absent vaut désormais actif. Recopier l'entrée telle quelle
  aurait réveillé des latents que le bot ne posait pas ; elle reçoit donc `enabled: false` dans ce cas, et c'est dit.
- **Un côté sans règles ne ferme plus sa position, et la migration le dit.** Avant, l'absence de signal actif fermait
  au passage suivant toute position de ce côté — un short ouvert à la main sur une paire qui n'a que des règles longues.
  La configuration ne change pas ; ce que le bot en fait change, d'où une phrase dans le rapport de migration.
- **Les protections sont recopiées dans les deux côtés**, à l'identique. Le comportement est ainsi préservé
  exactement — y compris le défaut d'ancre décrit plus haut, qu'un avis de validation devra signaler sur une ancre
  directionnelle plutôt que la migration ne le corrige en devinant.
- **La bibliothèque locale** (`StrategyDocument`) **a gardé sa forme jusqu'au builder**, décidé le 2026-11-23 : des
  règles seules (`schemaVersion` 1), rangées dans les `signals` de chaque côté au moment de les poser sur une paire.
  **Depuis l'étape 4a (2026-11-26), elle range le bloc complet** (`schemaVersion` 2, `block`) ; un document 1 se migre
  explicitement à la lecture (`migrateStrategyDocument`). Elle rejoindra le compte à l'étape 5.
- **Le geste de migration est dans l'app** : une paire de l'ancienne forme s'affiche « Saved in the previous format »
  dans Bot Strategies, aucune modale d'édition ne s'ouvre dessus, et la migration (`migrateLegacyPair`, partagée) se
  montre phrase par phrase avant d'être écrite comme toute modification de la paire (`PUT /pairs/:id` depuis 5a). Le bot, lui, refuse l'ancienne forme
  (`LEGACY_STRATEGY_SHAPE`) et ne la traduit jamais en douce.
- Un document de l'ancienne forme qui arriverait après la migration (un import JSON, par exemple) est migré
  explicitement ou refusé avec un message, comme `atrMultiplier` l'a été pour `distance`.

---

## L'ordre de réalisation

1. **Ce modèle**, dans les types partagés, avec sa validation et sa migration : tout le reste s'appuie dessus.
2. **Que le bot fasse ce que le modèle promet** : respecter les drapeaux `enabled` ; refuser les latents à déclencheur ;
   distinguer « règles désactivées » de « plus de signal » ; qu'une garde ne purge rien à plat. Côté app, prévenir à la
   pose d'un ordre manuel sur une paire du bot.
3. **Le backtest du bloc** : latents limite et protections.
   - **3 bis — le bot prioritaire et la sortie sur un changement d'avis** (décidé le 2026-11-26, voir
     [la décision](#le-bot-prioritaire-et-la-sortie-sur-un-changement-davis)) : avant le builder, qui la montrera.
4. **Le builder** : éditer le bloc complet, côté par côté. Les protections se règlent aujourd'hui dans la modale de Bot
   Strategies ; ses composants se réutilisent plutôt qu'ils ne se dupliquent. Décidé le 2026-11-26 : **la bibliothèque
   range le bloc complet, et un seul builder l'édite** — pour un document de la bibliothèque comme pour la copie que
   garde une paire (l'option A ; écartée, l'édition dans la bibliothèque seule puis la réapplication sur la paire, qui
   demande deux gestes pour régler un stop et n'aurait de garantie de version qu'à l'étape 5). En quatre temps :
   - **4a — le format et la migration** : le document 2, l'interrupteur de chaque côté et le comportement de sortie dans
     le builder, la règle de sortie de 3 bis écrite sous chaque côté ;
   - **4b — les protections dans le builder**, le formulaire de la modale Protective extrait en composant ;
   - **4c — l'éditeur de latents** : limite seulement, ancre, distance, taille, interrupteur. La `condition` d'un latent
     en est exclue tant qu'il n'est pas vérifié que le bot l'applique en réel et que le backtest la rejoue ;
     - **avant 4c, le bot** (décidé le 2026-11-26) : deux latents d'un même côté s'annulaient l'un l'autre au carnet, un
       passage sur deux. Corrigé, voir `nest-trading-bot/docs/known-gaps.md`, « Deux latents d'un même côté s'annulaient
       l'un l'autre » ;
   - **4d — Bot Strategies ouvre le builder sur la copie de la paire**, et la modale Protective est retirée.
5. **La bibliothèque sur le compte** (le module `strategies` de `nest-mongo-user` et sa synchronisation), puis le rôle
   `admin` et ses droits, puis la marketplace : publier, lire, importer. En cinq temps (2026-11-27) :
   - **5a — les paires dans leur collection** : écriture paire par paire avec version et `409`, assemblage pour l'app et
     le bot, _watcher_, migration explicite de `tradingSettings`, Bot Strategies qui écrit paire par paire ;
   - **5b — le module `strategies`** côté serveur, dans sa base, sur le même mécanisme, avec le contrat déjà écrit ;
   - **5c — la synchronisation dans l'app**, l'état « non synchronisé » visible, « Save to library » depuis une paire, et
     la provenance des paires avec le geste « appliquer la nouvelle version ». En deux temps (2026-12-01) :
     - **5c1 — la synchronisation**, dans l'app seule, sur le contrat 0.42.0 ;
     - **5c2 — la provenance des paires** : un champ de plus sur la paire (`strategyId`, `version`, `name`), donc un
       contrat 0.43.0, `nest-mongo-user` et l'app ; « Save to library » y va, enregistrer la copie d'une paire devant
       poser sa provenance ;
   - **5d — `roles`, les droits**, leur lecture dans `/auth/me`, et le script qui accorde le rôle ;
   - **5e — la marketplace** : publier une version figée, lister, importer (`forkedFrom`).
6. **L'outil d'aide au placement des SL, TP et trailing stops** (une échelle de niveaux calculée par le bot).

Plus tard, hors de cet ordre : marquer les ordres du bot par `cloid`, pour qu'il ne touche que les siens. Ce n'est
**pas** un préalable de l'historique des trades, contrairement à ce que ce paragraphe a dit jusqu'au 2026-12-08 :
l'historique reliera une décision à ses exécutions par l'`oid`. Son plan, dont une partie est à faire avant la première
activation : [roadmap.md](../roadmap.md#en-cours--lhistorique-et-lexplication-des-trades-du-bot).

### Où en est la réalisation

⚠️ État au 2026-12-02 — les étapes 1 à 5d sont committées ; 5a est vérifiée dans le navigateur et migrée sur la base
de développement ; **rien de 5a à 5e n'est encore en production**. 5e1 est faite dans `trading-shared-types` (0.45.0,
**non taguée**) et `nest-mongo-user`, **rien n'en est committé**, vérifiée contre une copie locale du contrat. Le bot,
l'app et `nest-mongo-user` sont épinglés sur trading-shared-types **0.44.0** (les droits du compte).

| étape                         | état                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 — le modèle                 | **fait** : types, validation par côté (`LEGACY_STRATEGY_SHAPE`, `UNKNOWN_EXIT_BEHAVIOR`, `INVALID_SIDE_SIGNALS`, `SIGNALS_ON_CODED_STRATEGY`, `NOTHING_CAN_ACT`, `RETIRED_LATENT_SIDE`, `UNSUPPORTED_LATENT_ORDER_TYPE`), `migrateLegacyPair`. Le bot lit la forme par côté ; l'app l'écrit et fait migrer                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 2 — le bot tient la promesse  | **fait** : latents à déclencheur refusés ; « règles désactivées » ne fait plus sortir (`decidingSides`, éprouvé sur le faux gateway) ; une garde ne touche à rien à plat ; une position prend les protections de **son** côté ; le placement respecte le drapeau `enabled` d'une protection, que l'app montre et rend éditable ; l'app prévient à la pose d'un ordre manuel, avec l'heure du prochain passage servie par le bot                                                                                                                                                                                                                                                                                                    |
| 3 — le backtest du bloc       | **fait** : `POST /analysis` reçoit le bloc entier (`strategy`) et le bot le rejoue avec les fonctions du réel (latents limite en maker sur traversée stricte, stops et cibles en taker, le pire d'abord dans une bougie, une position à la fois) ; en position, il annule les ordres limite non `reduceOnly`. L'app envoie le bloc, dessine les positions simulées, et backtest une paire depuis Bot Strategies                                                                                                                                                                                                                                                                                                                    |
| 3 bis — la sortie             | **fait** — le bot : les règles ne ferment plus que sur un changement d'avis après l'ouverture. L'app : la confirmation avant d'ouvrir à la main sur une paire activée, et l'avis d'ordre manuel qui décrit la nouvelle règle                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 4a — le format                | **fait** : `StrategyDocument` 2 (`block`) et sa migration, à la lecture comme à l'import (enveloppe de transfert 2) ; le builder règle le comportement de sortie et l'interrupteur de chaque côté, et écrit sous chaque côté ce qui ferme une position (`signalExitOf`) ; backtest et validation reçoivent le bloc rangé ; le chart n'évalue que les côtés allumés ; la modale de paire reprend le comportement et les interrupteurs du document choisi ou édité                                                                                                                                                                                                                                                                   |
| 4b — les protections          | **fait** : le builder édite les protections de chaque côté, les range dans le bloc et refuse d'enregistrer une protection invalide en le disant ; ouvert depuis une paire, il s'ouvre sur les latents et protections de la paire, et ce qu'il rend fait foi                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 4c — les latents              | **fait** : le builder édite l'ancre (sans `ENTRY`, que le bot n'offre pas à un latent), la distance, la taille et l'interrupteur de chaque latent ; la somme des latents actifs d'un côté s'affiche, et celle des latents sans condition se borne à 100 %, comme la validation partagée (0.39.0, puis 0.61.0) ; la `condition` et le type d'ordre voyagent sans champ, et l'écran dit qu'ils sont là ; le builder refuse d'enregistrer un latent invalide en le disant ; le chart backteste un document fait de latents seuls. Vu à 360 px dans les deux thèmes le 2026-11-27                                                                                                                                                      |
| 4d — la copie de la paire     | **fait** : le builder s'ouvre sur la copie de la paire (`pairCopy`) — depuis la modale de paire (« Edit strategy ») et directement depuis le bouton glissé de la carte, qui enregistre au retour ; il fait juger au bot la stratégie réelle de la paire (`pairStrategyOf`) et n'écrit rien dans la bibliothèque. La modale de paire ne garde que marché, ratio, intervalle, activation, choix et réglages de stratégie, plus un résumé. La modale Protective est retirée. Choisir un document de la bibliothèque prend son bloc entier, après confirmation si des latents ou protections de la paire disparaîtraient                                                                                                               |
| 5a — les paires               | **fait** — le contrat dans `trading-shared-types` (`exchange-pairs.ts`, tagué 0.41.0) ; `nest-mongo-user` : collection `pairs`, routes avec version et `409`, assemblage pour `/auth/me` et `/internal/users`, _watcher_, `PATCH /auth/strategy` en `410`, migration à blanc sur la base de développement ; l'app écrit paire par paire (`PairsApiService`), avec alerte de conflit et confirmation de suppression. vérifié dans le navigateur et migré sur la base de développement le 2026-12-01 (un compte, aucune paire à déplacer). ⚠️ Reste la production                                                                                                                                                                    |
| 5b — le module `strategies`   | **fait côté serveur** (2026-12-01) — le contrat complété dans `trading-shared-types` 0.42.0 (routes, `checkStrategyLibraryWrite`, purge à 90 jours) ; `nest-mongo-user` : module `strategies` dans sa propre base (`STRATEGIES_DATABASE`), `GET /strategies`, `PUT` et `DELETE` à la version attendue, trace de suppression, index TTL mesuré dans les tests e2e, bibliothèque retirée avec le compte. Vérifié sur Atlas, base de développement, le 2026-12-01 : le service ouvre `strategies-dev`, y crée l'index unique et l'index TTL (7 776 000 s, soit 90 jours), et ses routes répondent `401` sans jeton. L'app ne l'appelle pas encore (5c). ⚠️ Droit Atlas de production sur `strategies` à vérifier avant le déploiement |
| 5c1 — la synchronisation      | **fait dans l'app** (2026-12-01) — chaque document garde sa `base` et ce qui attend ; la jonction explicite ; un conflit réglé comme Joplin (la version du compte garde l'`id`, celle d'ici devient une copie « (conflict …) ») ; un document absent du compte retiré seulement après confirmation ; la jonction redemandée si l'URL du service change ; ligne d'état, puces et journal sur la page Strategies. Vérifié dans le navigateur contre `strategies-dev`, un vrai `409` compris. ⚠️ Reste un vrai conflit PC ↔ téléphone                                                                                                                                                                                                 |
| 5c2 — la provenance           | **fait** (2026-12-01) — `PairProvenance` dans le contrat 0.43.0, `exchangePairOf` pour le bot et `storablePairOf` pour l'app ; `nest-mongo-user` la range, la retire d'une paire écrite sans elle, ne la passe jamais au bot ; l'app la pose au choix d'un document (après un passage de synchronisation), la garde à l'édition, la retire pour une stratégie codée, la montre sur la carte, applique une version plus récente (« Apply », avec le verdict du bot) et range la copie d'une paire (« Save to library »). Vérifié dans le navigateur sur une paire désactivée du compte de développement. ⚠️ Pas d'empreinte : une paire éditée avant une version plus récente ne se distingue pas                                   |
| 5d — les droits               | **fait** (2026-12-01) — `User.roles` en `select: false`, la table rôle → droits dans le code, `@RequirePermission` relu en base à chaque requête, `permissions` dans `/auth/me` (`AccountProfile`, contrat 0.44.0), `set:roles` ; `hasPermission` dans l'app, sans appelant avant 5e                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 5e1 — la marketplace, serveur | **fait** (2026-12-02) — contrat 0.45.0 (`PublishedStrategy`, `MarketplacePublish`, `forkedFrom`), collection `published_strategies`, `GET`/`POST`/`DELETE /marketplace`, le compte publie ce qu'il range, auteur relu en base, rejeu idempotent, course départagée par index                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 5e1b — l'origine immuable     | **fait** (2026-12-02), tagué, vérifié en direct le 2026-12-03 — contrat 0.46.0 (`checkForkedFromChange`) : `forkedFrom` posé à la création, gardé par une écriture qui l'omet, refusé s'il change ; le double de l'app suit                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 5e1c — l'import par le compte | **fait** (2026-12-03), tagué, vérifié en direct le même jour — contrat 0.47.0 : `POST /marketplace/:publishedId/import`, le compte copie et pose l'origine, `PUT` n'en pose jamais ; le double de l'app suit                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 5e2a — l'origine dans l'app   | **fait** (2026-12-05) — `forkedFrom` porté en lecture seule, repris au compte à la même version, retiré de toute copie dérivée en le disant, montré sous le nom dans la liste                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| consolidation                 | **fait** (2026-12-06) — un « Save » ou une suppression ne touche que ce qui a été lu, création au premier « Save », confirmation avant de supprimer ou d'abandonner, origine dans le sélecteur                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 5e2b — la marketplace, app    | **fait** (2026-12-06) — l'onglet Marketplace, l'import par le compte, sans doublon après une réponse perdue ; essayé en réel sur la base de dev                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 5e2c — publier, dépublier     | **fait** (2026-12-08) — la description dans le builder, publier après le verdict du bot, dépublier, la fiche annoncée à la suppression ; essayé en réel sur la base de dev                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 6                             | à faire                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |

Les deux éditeurs de liste des étapes 4b et 4c (`ProtectionListEditorComponent`, `LatentListEditorComponent`) sont retirés
depuis le 2026-12-30 : un ordre s'édite sur sa fiche, `OrderEditorComponent`. Voir
[overview.md](overview.md#une-vue-densemble-et-une-fiche-par-chose-à-éditer).

Ce que l'étape 3 a fixé, et où le lire : la simulation et ses limites dans `nest-trading-bot/docs/known-gaps.md` et
`nest-trading-bot/docs/trading/analysis-api.md` ; l'écran dans [chart-overlays.md](../watchlist/chart-overlays.md#le-rapport-de-backtest),
section « Backtester une paire du bot ». Deux constats en sont sortis, qui regardent le **réel** et non le backtest :

- **un latent sur un côté qui décide est refermé à sa propre clôture** quand le signal de ce côté n'est pas actif — la
  sortie sur signal suit l'absence de signal. **Tranché le 2026-11-26** :
  [la sortie sur un changement d'avis](#le-bot-prioritaire-et-la-sortie-sur-un-changement-davis). Mesuré par la simulation : 65 trades sur 86 entrés par un latent sur BTC
  en 4 h, 69 sur 92 sur ETH. Un latent ne tient donc que sur un côté aux règles éteintes, ou avec un `exitBehavior` qui
  retient la sortie ;
- ⚠️ **le `TIGHTEN_ONLY` d'une protection se lit dans le code sans avoir été éprouvé** : la simulation reproduit la
  comparaison du réel (`planMatchesBook`), particularité comprise. Un scénario du faux gateway est à écrire avant de
  s'en servir en réel.

La ligne de l'avis d'ordre manuel ajoutée avec l'étape 3 (« en position, un ordre limite non `reduceOnly` ») n'a pas été
vue dans le navigateur : elle ne paraît que sur une paire **activée** avec une position **ouverte** sur son marché.
Les tests de `bot-pair-notice.util.spec.ts` la couvrent.

**Une garde sans aucune règle se crée d'un seul geste depuis 4b.** La modale de paire accepte une stratégie à règles qui
n'en a aucune quand quelque chose agit (`rulesReady`, la règle `NOTHING_CAN_ACT` du bot recopiée en pré-contrôle). Pour
une paire neuve : « Build rules » (« Edit strategy » depuis 4d), aucune règle, des protections, enregistrer. Fait dans le navigateur le 2026-11-26 sur
`xyz:BRENTOIL`, jusqu'au « Save » de la paire exclu : le bot valide la garde (`{"valid":true}`) et la modale l'accepte.
La modale de paire résume alors « No rule » puis « Protections: Long 1 SL », et la bibliothèque de même
(`activeProtectionsLine`) : « No rule yet » seul faisait lire une garde comme une stratégie vide.

**Depuis 4d, un seul endroit porte la stratégie d'une paire : sa copie, que seul le builder édite.** Avant, deux
endroits portaient le comportement de sortie et les interrupteurs (le formulaire de la modale de paire et le document
qu'elle gardait), et deux éditeurs les latents et protections (la modale Protective et le builder), réconciliés par une
règle de préséance (`carriedSides`). Les décisions de 4d, prises le 2026-11-27 :

- **le builder a un mode « copie de la paire »** (`pairCopy`). Le champ Name y est remplacé par le nom de la paire et de
  sa stratégie, avec « Nothing is added to the library ». Enregistrer fait juger au bot la stratégie **réelle** de la
  paire — l'enveloppe choisie dans la modale de paire (`shortname`, réglages) et le bloc —, codée ou à règles, et rend
  la copie sans rien écrire. Pas de brouillon dans ce mode : un refus du bot ou une règle que ce build sait cassée garde
  la modale ouverte sur le rapport. Bot injoignable : un avertissement, puis la copie est rendue, comme la modale de
  paire le fait à l'enregistrement. Avant 4d, le builder ouvert depuis une paire rangeait à chaque édition un document
  neuf dans la bibliothèque, SL et TP de la paire compris ;
- **le builder montre toujours les deux côtés**, même sans branche de règles : une stratégie codée n'en déclare aucune,
  et ses latents et protections n'auraient sinon plus d'éditeur ;
- **un assemblage unique**, `pairStrategyOf` (`bot-strategies/domain/pair-strategy.util.ts`), pour la modale de paire,
  le builder et la page : trois assemblages écrits séparément finiraient par ne pas faire juger au bot ce qui
  s'enregistre. Une stratégie codée y perd ses signaux (`SIGNALS_ON_CODED_STRATEGY`) et garde ses ordres ;
- **choisir un document de la bibliothèque prend son bloc entier**, ordres compris : garder les latents et protections
  de la paire sous d'autres règles ferait un mélange que rien n'a backtesté. Quand la paire en porte que ce choix
  remplacerait, une confirmation le dit avant (« Replace latent entries and protections? ») ;
- **le bouton glissé de la carte ouvre directement le builder** sur la copie de la paire et l'enregistre au compte au
  retour : régler un stop reste un seul geste, comme du temps de la modale Protective. Une paire de l'ancienne forme
  passe d'abord par la migration ; une stratégie que le catalogue ne sert pas, par la modale de paire, qui le dit ;
- **la modale de paire résume la stratégie** sans l'ouvrir : branches renseignées, côtés éteints (« Long rules off » —
  leurs interrupteurs ont quitté le formulaire), comportement de sortie, latents et protections actifs. Et le bot juge
  désormais **toute** stratégie à l'enregistrement de la paire, codée comprise : elle porte aussi un bloc édité.

Hors de 4d : enregistrer dans la bibliothèque la copie d'une paire (« Save to library »), qui vient avec l'étape 5.

**Vu dans le navigateur le 2026-11-27, à 360 px et dans les deux thèmes**, sur une paire fictive `xyz:BRENTOIL` ouverte
par la page (le compte de test n'a aucune paire, et en créer une l'écrirait au compte) ; aucune requête d'écriture vers
le User Service, seulement `/auth/me` :

- le builder sur la copie d'une stratégie codée, ouvert par `openPairStrategy` : la note de la paire, pas de Name, aucune
  branche, latents et protections des deux côtés ; note à 16,8:1 et 5,2:1 en clair, 16,8:1 et 7,8:1 en sombre ; aucun
  débordement ;
- la modale de paire d'une stratégie à règles : le résumé, « Short rules off » compris, à 5,2:1 en clair et 7,8:1 en
  sombre ; « Edit strategy » ouvre le builder, dont Save fait juger la copie au **vrai** bot (`{"valid":true}`) et la
  rend à la modale, la bibliothèque restant inchangée ;
- la confirmation d'un document de la bibliothèque. **Son premier texte était faux** : sur le brouillon vide « New
  strategy », il disait que le document « apporte ses propres latents et protections », alors que la paire allait les
  perdre. Un document sans ordre demande désormais « Remove latent entries and protections? ». Annuler garde la copie ;
  confirmer vide le résumé et fait paraître l'avertissement « The bot cannot run this yet ». Alerte à 6,8:1 au plus bas en
  sombre.

⚠️ Non vu à l'écran : le bouton glissé d'une **vraie** carte (il faudrait une paire au compte) — sa route est couverte
par `bot-strategies.page.pair-strategy.spec.ts`. Relevé en passant, antérieur à 4d : l'avertissement « The bot cannot
run this yet » est posé en `ion-text color="warning"`, mais le `p` d'`ion-label` lui impose le gris moyen
(`rgb(108, 108, 108)` en clair) — il se lit (5,2:1), sans la couleur d'un avertissement.

**Plusieurs latents sur un côté : leur taille cumulée est bornée à l'allocation** (décidé le 2026-11-27, types partagés
0.39.0 ; ⚠️ depuis la 0.61.0, le 2026-12-30, **seuls les latents sans condition comptent**). Chaque latent prend son `sizePercent` du capital alloué à la paire, et une bougie qui en traverse plusieurs entre
deux passages les remplit tous en réel, un seul dans le backtest (`nest-trading-bot/docs/known-gaps.md`). La validation
partagée refuse une taille hors de ]0, 100] (`INVALID_LATENT_SIZE`) et des latents actifs **sans condition** d'un côté
au-delà de 100 % ensemble (`LATENT_SIZE_OVER_ALLOCATION`) : le bot écarte la paire, et le builder reçoit le refus à
l'enregistrement. Un latent éteint ne compte pas. L'éditeur de 4c montre la somme et refuse d'enregistrer au-delà, comme
celui des protections. Les latents qu'une condition commande peuvent dépasser 100 % : l'éditeur l'annonce sans refuser, et
le bot partage l'allocation à chaque passage. Avant, deux latents de 100 % à conditions contraires étaient refusés, alors
que le bot n'en pose jamais qu'un à la fois.

Lu le 2026-11-26 dans le bot, en préparant 4c : la `condition` d'un latent est appliquée en réel (`evaluateCondition`
dans la couche latente de `hl-protection.service.ts`) et rejouée par le backtest (`conditionReader`), testée des deux
côtés. Ce qui manque pour l'éditer est l'écran, plus la vérification. L'éditeur de 4c la garde telle quelle, et la
carte du latent dit qu'il n'est posé que tant qu'elle tient. Un latent rangé sans type reçoit `limit` à l'ouverture : le
bot le refusait sans type, il n'a donc jamais rien posé (`latent-entry-form.util.ts`).

**Le chart backteste un document fait de latents seuls** depuis 4c : `partitionAttachedStrategies` ne demande
`isLocallyExecutable` qu'aux documents qui portent des règles, et `backtestabilityOf` juge le reste. ⚠️ Pas vu dans le
navigateur : la watchlist du wallet de test est vide. Les tests de `attached-strategies.util.spec.ts` le couvrent.
