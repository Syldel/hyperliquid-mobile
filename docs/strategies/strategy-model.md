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
8. **Une position ouverte par un latent reste nue jusqu'au passage suivant**, risque accepté le 2026-11-22. Voir
   `nest-trading-bot/docs/known-gaps.md`, « Une position ouverte par un ordre latent reste nue jusqu'au passage
   suivant ».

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

- **Une stratégie qui peut entrer** (signaux ou latents) : l'approche reste permissive. On peut poser un ordre à la main
  sur sa paire, en sachant qu'il peut être annulé au passage suivant s'il ne correspond pas à la stratégie. **L'app le
  dit à la pose**, avec le délai du prochain passage.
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
  | un côté qui décide                                | la position se ferme sur signal, selon `exitBehavior` (rien pour `NEVER`)     |

  Le profil illisible ou une position non lue se disent (« unknown », « if no position is open by then ») ; une
  paire de l'ancienne forme est dite refusée. Un ordre qui ne fait que réduire la position ne reçoit rien, et le
  trailing stop natif non plus : le bot le laisse dans `unmanaged`.

- **Marquer les ordres du bot par `cloid`**, pour qu'il ne touche que les siens, est **reporté** : c'est un chantier du
  gateway et du bot, avec deux points à mesurer d'abord. Voir `nest-trading-bot/docs/known-gaps.md`, « Order idempotency /
  duplicate protection ».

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

| option écartée     | pourquoi                                                                                                                                                             |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| un nouveau service | la séparation la plus nette, mais un service de plus à déployer et à maintenir seul (Dokku, secrets, CORS, versions de Node)                                         |
| le bot             | il possède le catalogue et la validation, mais n'a pas de base, et mettre du stockage dans le processus qui passe les ordres ajoute du risque là où il coûte le plus |

**Un module délimité, pour pouvoir l'extraire un jour sans réécriture** : ses propres collections (`strategies` et les
versions publiées, `watchlists` plus tard), aucun champ ajouté au document `User` hormis `roles`, et aucune dépendance
vers le code des utilisateurs en dehors de l'authentification.

Le webhook de `nest-mongo-user` ne surveille que la collection `users` (`mongo-watcher.service.ts`) : enregistrer une
stratégie dans la bibliothèque ne resynchronise donc ni le bot ni le gateway, et c'est voulu. Le bot n'exécute que la
copie rangée dans la paire, qui vit, elle, dans `tradingSettings`.

⚠️ **Elle ne peut pas rejoindre `tradingSettings`.** Ce champ est un objet non typé (`Record<string, unknown>`), écrit en
bloc par `PATCH /auth/strategy`, et refusé au-delà de **10 000 caractères** de JSON (`users.service.ts`,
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
- **La bibliothèque locale** (`StrategyDocument`, `schemaVersion` 1) **garde sa forme jusqu'au builder** (étape 4),
  décidé le 2026-11-23 : elle ne contient que des règles, et l'app les range dans les `signals` de chaque côté au moment
  de les poser sur une paire (`bot-strategies/domain/strategy-sides.util.ts`). Elle rejoindra le compte à l'étape 5.
- **Le geste de migration est dans l'app** : une paire de l'ancienne forme s'affiche « Saved in the previous format »
  dans Bot Strategies, aucune modale d'édition ne s'ouvre dessus, et la migration (`migrateLegacyPair`, partagée) se
  montre phrase par phrase avant d'être écrite par `PATCH /auth/strategy`. Le bot, lui, refuse l'ancienne forme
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
4. **Le builder** : éditer le bloc complet, côté par côté. Les protections se règlent aujourd'hui dans la modale de Bot
   Strategies ; ses composants se réutilisent plutôt qu'ils ne se dupliquent.
5. **La bibliothèque sur le compte** (le module `strategies` de `nest-mongo-user` et sa synchronisation), puis le rôle
   `admin` et ses droits, puis la marketplace : publier, lire, importer.
6. **L'outil d'aide au placement des SL, TP et trailing stops** (une échelle de niveaux calculée par le bot).

Plus tard, hors de cet ordre : marquer les ordres du bot par `cloid`.

### Où en est la réalisation

⚠️ État au 2026-11-26 — les étapes 1 et 2 sont committées, trading-shared-types 0.37.0 publié. L'étape 3 ne l'est pas :
elle demande trading-shared-types **0.38.0** (le rapport bâti sur les positions simulées, `backtestabilityOf`), à publier
avant de faire évoluer les épingles du bot et de l'app.

| étape                        | état                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 — le modèle                | **fait** : types, validation par côté (`LEGACY_STRATEGY_SHAPE`, `UNKNOWN_EXIT_BEHAVIOR`, `INVALID_SIDE_SIGNALS`, `SIGNALS_ON_CODED_STRATEGY`, `NOTHING_CAN_ACT`, `RETIRED_LATENT_SIDE`, `UNSUPPORTED_LATENT_ORDER_TYPE`), `migrateLegacyPair`. Le bot lit la forme par côté ; l'app l'écrit et fait migrer                                                                                                                      |
| 2 — le bot tient la promesse | **fait** : latents à déclencheur refusés ; « règles désactivées » ne fait plus sortir (`decidingSides`, éprouvé sur le faux gateway) ; une garde ne touche à rien à plat ; une position prend les protections de **son** côté ; le placement respecte le drapeau `enabled` d'une protection, que l'app montre et rend éditable ; l'app prévient à la pose d'un ordre manuel, avec l'heure du prochain passage servie par le bot |
| 3 — le backtest du bloc      | **fait, non committé** : `POST /analysis` reçoit le bloc entier (`strategy`) et le bot le rejoue avec les fonctions du réel (latents limite en maker sur traversée stricte, stops et cibles en taker, le pire d'abord dans une bougie, une position à la fois) ; en position, il annule les ordres limite non `reduceOnly`. L'app envoie le bloc, dessine les positions simulées, et backtest une paire depuis Bot Strategies   |
| 4 à 6                        | à faire                                                                                                                                                                                                                                                                                                                                                                                                                         |

Ce que l'étape 3 a fixé, et où le lire : la simulation et ses limites dans `nest-trading-bot/docs/known-gaps.md` et
`nest-trading-bot/docs/trading/analysis-api.md` ; l'écran dans [chart-overlays.md](../watchlist/chart-overlays.md#le-rapport-de-backtest),
section « Backtester une paire du bot ». Deux constats en sont sortis, qui regardent le **réel** et non le backtest :

- **un latent sur un côté qui décide est refermé à sa propre clôture** quand le signal de ce côté n'est pas actif — la
  sortie sur signal suit l'absence de signal. Mesuré par la simulation : 65 trades sur 86 entrés par un latent sur BTC
  en 4 h, 69 sur 92 sur ETH. Un latent ne tient donc que sur un côté aux règles éteintes, ou avec un `exitBehavior` qui
  retient la sortie ;
- ⚠️ **le `TIGHTEN_ONLY` d'une protection se lit dans le code sans avoir été éprouvé** : la simulation reproduit la
  comparaison du réel (`planMatchesBook`), particularité comprise. Un scénario du faux gateway est à écrire avant de
  s'en servir en réel.

La ligne de l'avis d'ordre manuel ajoutée avec l'étape 3 (« en position, un ordre limite non `reduceOnly` ») n'a pas été
vue dans le navigateur : elle ne paraît que sur une paire **activée** avec une position **ouverte** sur son marché.
Les tests de `bot-pair-notice.util.spec.ts` la couvrent.

⚠️ **Une garde sans aucune règle ne s'enregistre pas encore depuis l'app** : la modale de paire exige des règles pour
une stratégie à règles, puis permet d'éteindre les deux côtés. Une garde s'obtient donc aujourd'hui en éteignant les
règles des deux côtés ; la saisir sans règles du tout viendra avec le builder (étape 4).
