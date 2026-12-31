# Direction et portée

## Purpose

Ce que ce projet a **délibérément remis à plus tard**, et pourquoi. Les autres documents
décrivent ce qui existe ; celui-ci existe pour qu'un manque ne soit pas pris pour un
oubli, et qu'on ne rouvre pas par zèle un sujet qui a déjà été tranché.

Ce ne sont pas des tâches datées, ce sont des décisions de portée. Elles se relisent quand
le contexte change.

---

# L'objectif du moment

**Valider l'architecture actuelle et le fonctionnement du rule-builder** : construire des
conditions à partir d'indicateurs, d'arithmétique, de transformations ; les voir se
comporter sur un chart ; les confier au bot. Tant que cette boucle n'est pas éprouvée, le
reste attend — y compris des chantiers qui paraissent plus structurants.

---

# Prochaines étapes

À distinguer des [limites acceptées](#limites-acceptées) plus bas : ce qui suit est en
attente, pas arbitré.

## Rendre la simulation digne de confiance

Ordre arrêté le 2026-09-17. Un chiffre de backtest se lit spontanément comme « ce que la
stratégie aurait rapporté ». Tant qu'il ne l'est pas, l'import de stratégies écrites par
une IA n'aurait rien de fiable sur quoi les juger. D'où cet ordre, **une étape = un commit
cohérent** :

1. **Fait — A, dire ce que la simulation ne fait pas** (mobile). Limites listées sous le
   bilan, sortie implicite annoncée dans le builder, signal sur la bougie en cours marqué
   provisoire. Voir
   [watchlist/chart-overlays.md](watchlist/chart-overlays.md#ce-que-le-backtest-ne-dit-pas).
2. **Fait — étape 0, mesurer la bougie en cours** (nest-trading-bot, sans rien changer au
   live). Rejeu cycle par cycle, bougie en cours comprise, comparé à une décision par bougie
   close : `docs/trading/forming-candle-replay.md` dans nest-trading-bot, résumé dans les
   [risques identifiés](#risques-identifiés).
3. **Fait — B, le rapport de simulation**, en rupture coordonnée sur les trois dépôts.
   `TimelineSignal` est typé strictement (`side`, `price`) ; `buildBacktestReport`
   (trading-shared-types) remplace le `summary` et tourne **dans le bot**, sur la fenêtre
   demandée ; l'app affiche un bloc compact et un rapport détaillé (côtés, courbe à chaque
   bougie, drawdown, trades cliquables qui recentrent le chart), sans rien recalculer. Voir
   [watchlist/chart-overlays.md](watchlist/chart-overlays.md#le-rapport-de-backtest).
4. **Étapes 1 à 3 côté bot**, chacune annoncée avant d'être commencée : décider sur des
   bougies closes uniquement, traiter chaque bougie une seule fois — avec une marge après
   la clôture, une bougie n'étant pas définitive à l'instant où elle se ferme —, et simuler
   au même prix que celui que le live peut réellement obtenir.

   **Fait — 1a, sortir la décision de `processPerp`** (2026-09-17). La fonction qui place
   les ordres décidait sans un seul test, et le script de rejeu portait une copie tenue à
   la main de ses règles. `decidePerpAction` les détient désormais, `processPerp` ne fait
   plus qu'exécuter, et le rejeu appelle le code de production au lieu d'une transcription.
   Comportement inchangé, confronté exhaustivement à l'ancien code.

   **Fait — phase A, les coutures** (2026-09-20), sans changer une seule décision. Elle
   absorbe les deux points qui étaient listés ici comme « à ne pas redécouvrir » :
   - **une seule fenêtre de bougies par passage**, passée explicitement au lieu d'être
     relue par chaque branche de stratégie. Le signal et les protections ne peuvent plus
     décider sur deux fenêtres différentes : les deux lectures traversaient un cache dont
     le seau vaut `max(intervalle / 4, 15 s)`, et rien ne garantissait le même seau ;
   - **le prix live a sa propre source** (`domain/live-price.ts`), journalisée avec la
     valeur. Il vaut toujours le close de la dernière bougie — c'est précisément le seul
     endroit à changer quand il devra cesser de sortir de la fenêtre que la phase B va
     tronquer ;
   - **`waitSeconds` est renommé `waitMs`** : il prenait déjà des millisecondes, et la
     phase B touche justement à ces délais.

   **Fait — garde-fous d'appels vers Hyperliquid** (2026-09-21), avant la phase B parce
   qu'elle touche au cron. Hyperliquid limite le débit par IP sans documenter la sanction, et
   l'audit a trouvé quatre chemins vers un bannissement : un 429 rendu en 500 que le bot
   relançait, des passages accumulés sans borne puis relâchés d'un coup, aucune requête
   bornée dans le temps, et un gateway qui plantait au démarrage et se faisait relancer en
   boucle. Tous fermés ; détail dans `nest-hyperliquid-gateway/docs/rate-limits.md` et
   `nest-trading-bot/docs/known-gaps.md`.

   **Fait — phase B** (2026-09-22) : bougies closes, une décision d'entrée par bougie,
   passages décalés. Les trois étaient indissociables — filtrer sans le garde-fou aurait
   fait voir le même signal 3 à 4 fois, et décaler les crons sans filtrer n'aurait servi à
   rien. Le bot décide **30 s** après la frontière, en UTC, sur la bougie choisie **par son
   heure** (`ouverture + intervalle ≤ maintenant − 30 s`), jamais par sa position dans le
   tableau : juste après la frontière, l'API renvoie encore la bougie qui vient de se fermer
   en dernière position. Le garde-fou ne retient que les entrées, une sortie se réévaluant à
   chaque passage ; au redémarrage, une bougie dont le moment de décision précède le
   démarrage ne déclenche aucune entrée. Le prix d'exécution garde la bougie en cours, sans
   appel de plus.

   **Fait — les deux premiers défauts que la simulation a trouvés** (2026-09-22). Le faux
   gateway et les scénarios de bout en bout ont été écrits pour être dignes de confiance ;
   voici ce qu'ils ont rapporté, corrigé le jour même :
   - **une paire sans bloc `protective` arrêtait tout le passage.** L'app en crée une à
     chaque nouvelle paire, et « Remove all protective configurations » le retire : la
     configuration la plus ordinaire de l'app tuait le passage de l'utilisateur, paires
     suivantes comprises. Le garde manquant est posé, l'échec d'une paire est désormais
     contenu à cette paire — sauf limite de débit et ordre dans un état inconnu, qui
     concernent l'IP et le compte —, et il est journalisé **et** alerté ;
   - **le reste d'un ordre au marché était calculé en virgule flottante.** Sur une sortie
     pourtant complète, le bot lisait une sortie partielle et interrompait le passage : un
     **retournement était perdu**. Tout se compte désormais en chaînes décimales exactes.

   Le second n'était atteignable qu'en faisant répondre un faux exchange fidèle : c'est le
   premier retour sur investissement de cette étape. Détail dans
   `nest-trading-bot/docs/known-gaps.md`.

   **Fait — étape 3, l'écart mesuré puis documenté** (2026-10-14). Le backtest exécute au
   close de la bougie du signal, le live 30 s après : restait à savoir ce que ça coûte.
   Mesuré sur **162 signaux réels** d'un croisement HMA (BTC, ETH, SOL, 15 min, 3 jours),
   compté dans le sens qui dessert le trade — **+1,53 point de base en moyenne** par
   exécution, IC 95 % `[0,22 ; 3,00]`, t = 2,14, **50,6 %** d'exécutions défavorables. Soit
   4 à 9 points de rendement sur 302 trades, contre 27 points pour les frais.

   **La conclusion est de ne pas corriger**, et elle est argumentée plutôt que subie :
   simuler le prix à +30 s demanderait une seconde série de bougies d'une minute à chaque
   backtest — 24 requêtes pour 500 bougies de 4 h, contre la règle qui passe avant tout —
   pour un biais dont le **signe dépend du type de stratégie**, et que la mesure n'établit
   que sur du momentum. Et s'aligner sur l'ouverture de la bougie suivante, comme Freqtrade
   et TradingView, ne déplacerait les chiffres que de 0,12 point de base, `open(T)` valant
   `close(T−1 min)` sur un marché continu. L'écart est donc **écrit sous le bilan**, comme
   le funding et le slippage. Méthode et relevé :
   `nest-trading-bot/docs/trading/execution-price-gap.md`.

   Ce que la phase B laisse ouvert par ailleurs est listé dans
   `nest-trading-bot/docs/known-gaps.md`.

5. **Fait — C, import / export JSON** (2026-10-15), par le **presse-papier**. Le circuit
   visé est ouvert : une IA écrit du JSON, on le colle dans la bibliothèque, on le
   backteste dans `watchlist-detail`, on le confie au bot. Détail des décisions plus bas.

## Plus tard : simuler `latent` et `protective`

Le backtest n'évalue que les règles d'entrée et de sortie. Les ordres latents, les
take-profit / stop-loss et le `exitBehavior` d'une paire ne sont **pas simulés**, alors que
le bot les applique : une paire protégée ne rapporte donc pas ce que le bilan affiche.
C'est dit à l'écran. Les simuler est une évolution à étudier — elle exige de savoir ce qui
se passe à l'intérieur d'une bougie (un stop touché avant ou après le take-profit ?), ce
qu'aucune bougie seule ne dit.

## La régularité : hors de cet écran, et c'est une décision

L'exposition et l'achat-conservation sont à l'écran depuis les types partagés 0.33.0
(2026-10-14), avec le rapport gain/perte : voir [watchlist/chart-overlays.md](watchlist/chart-overlays.md).
Reste la troisième lecture que le `CLAUDE.md` du bot réclame, et elle **n'ira pas ici**.

**La régularité** — sur combien de tranches de 30 jours la stratégie bat la référence —
reste le révélateur de sur-ajustement le moins cher à produire : un gain qui vient de 2
tranches sur 74 n'est pas une stratégie. Mais elle se mesure sur des **tranches de 30
jours**, quand la fenêtre d'un chart en fait souvent sept : l'y porter afficherait
« 0 tranche sur 0 ». Elle vit donc dans les campagnes du harnais (`blocksBeatingHold`),
où les périodes sont longues et choisies pour ça.

⚠️ L'achat-conservation affichée est **brute de frais**, comme chez TradingView
(« Buy & hold return ») et Freqtrade (`market_change`). L'écart avantage la référence, donc
désavantage la stratégie — une asymétrie conservatrice, chiffrée dans la note des limites
plutôt que tue.

## Traité récemment

**Fait** — le thème sombre s'appliquait à moitié. Deux chemins y mènent, la classe
`.dark-theme` et la requête média ; seule la première recevait la palette Ionic, et
`ThemeService` n'ajoute de classe que pour un choix **explicite**. Un utilisateur en mode
`auto` — le défaut — gardait donc l'échelle de paliers claire : cartes blanches sur fond
noir, action-sheet à 1,60:1, texte secondaire à 2,54:1. Les deux branches appliquent
désormais le même mixin, et l'échelle se calcule depuis le fond et le texte au lieu d'être
collée à la main. Mesures avant/après et ce qui reste ouvert :
[theming.md](theming.md).

Trois sujets laissés ouverts par ce chantier, tous chiffrés dans ce document : le texte
des puces Ionic colorées, corrigé seulement là où le défaut avait été constaté ; le vert
de succès d'Ionic, illisible en thème clair (1,68:1), qu'on ne change pas sans décider ;
et les étiquettes rouges sur fond rouge, à 3,84 et 4,18:1.

**Fait** — la modale Protective n'efface plus ce qu'elle n'affiche pas. Elle reconstruisait
chaque entrée à partir de ses trois champs, si bien qu'ouvrir puis cliquer Save suffisait à
perdre le reste : `condition`, que le bot évalue avant de poser la protection,
`protective.enabled`, qu'il lit `!== false`, et les réglages d'ancre, de mode de suivi et
de plancher. Le type ne protégeait rien, un `as ProtectiveOrderEntry[]` affirmant au
compilateur ce que l'objet n'avait pas — `anchor` y est obligatoire et n'était jamais
écrit.

Ce qui s'édite et ce qui se **transporte** sont désormais séparés
(`bot-strategies/domain/protective-entry-form.util.ts`), le transporté voyageant dans la
ligne du formulaire plutôt que dans un tableau parallèle à resynchroniser. Deux décisions
qui vont plus loin que la réparation :

- **l'ancre implicite s'écrit.** Le bot applique `ENTRY` quand aucune ancre n'est déclarée
  (`entry.anchor?.source || 'ENTRY'`) : l'écrire ne déplace aucun prix, ça rend explicite
  ce qui se passait déjà et ça honore le type. Même règle que l'éditeur d'opérande, qui
  écrit les paramètres d'un indicateur même laissés à leur défaut ;
- **un champ inconnu traverse, un champ retiré se nomme.** Les deux ne se confondent pas :
  un inconnu vient peut-être d'un build plus récent et se transporte ; un retiré est une
  décision datée, prise en sachant ce qu'on jette (`RETIRED_ENTRY_FIELDS`). `label` en est
  le premier et, à ce jour, le seul.

Éprouvé par dix mutations, dont deux sur le seul câblage — une conversion juste, branchée à
moitié, redonne exactement le défaut d'avant.

**Fait** — la bande de positions ne tait plus un chevauchement long / short. Constaté en
vérifiant l'étape B : `buildPositionBars` retenait le premier segment couvrant chaque
bougie, si bien que le chart taisait ce que le rapport annonçait. Ces bougies sont
désormais en ambre, et l'avertissement du rapport renvoie à cette couleur. Choix
délibéré contre deux couloirs par stratégie : le chevauchement est un cas que le bot ne
peut pas reproduire, il se signale plutôt qu'il ne se détaille. Voir
[watchlist/chart-overlays.md](watchlist/chart-overlays.md#le-rapport-de-backtest).

**Fait** — les paires héritées sans `shortname` sont désormais signalées dans la liste et
dans le formulaire, et le moteur du bot ne les écarte plus en silence. Voir
[strategies/overview.md](strategies/overview.md#limites-connues).

**Fait** — le catalogue se lit par exchange. `resolveEditedStrategy` cherchait dans
`Object.values(meta.strategies).flat()` ; le report tenait à ce que le bot ne déclare
qu'un exchange, donc que rien ne pouvait diverger. Le traiter a montré que le défaut
s'était dédoublé, et que l'une de ses variantes était **déjà active** :

- la résolution comparait en `===` strict quand le statut comparait sur
  `toLowerCase().trim()`, comme le moteur. Une paire que le bot exécute grâce à cette
  tolérance était jugée saine _et_ laissait le sélecteur vide, sans une ligne pour le
  dire ;
- le sélecteur repliait sur le catalogue aplati quand `meta.strategies[exchangeKey]`
  manquait, et changer d'exchange ne vidait pas la stratégie déjà choisie — deux façons
  d'enregistrer un `shortname` que le bot n'aiguille pas sur cet exchange.

Les trois règles ont été ramenées à une seule,
`bot-strategies/domain/exchange-catalogue.util.ts`, qui nomme quatre situations plutôt
que de replier sur une valeur commode. Le repli annoncé au report n'existe donc plus :
**un exchange sans stratégie déclarée se dit à l'écran** au lieu d'emprunter la liste
d'un autre. Voir
[strategies/overview.md](strategies/overview.md#une-stratégie-appartient-à-un-exchange).

---

# Fait : la bibliothèque est sur le compte

La bibliothèque de stratégies vit sur le compte (`nest-mongo-user`) depuis l'étape 5c (2026-12-01), et
chaque appareil en garde une copie utilisable hors ligne. Elle survit donc à une réinstallation et à un
changement d'appareil, une fois l'appareil connecté. Les règles de la synchronisation sont dans
[strategies/strategy-model.md](strategies/strategy-model.md#la-synchronisation-telle-que-5c1-la-faite).

Cette section s'intitulait « Décidé : la bibliothèque reste locale » et interdisait de construire une
persistance côté serveur sans décision explicite. Cette décision a été prise le 2026-11-23.

## Fait : import / export JSON, par le presse-papier

La réponse au risque de perte quand la bibliothèque était locale, et elle apporte plus que de la sauvegarde.

Le vrai gain visé est un **circuit d'écriture assistée** : une IA qui connaît ce projet,
ses indicateurs et les constructions logiques qu'il autorise produit directement des
stratégies en JSON, que l'utilisateur n'a plus qu'à importer, tester dans
`watchlist-detail`, puis activer comme vraie stratégie via le bot.

```
IA → JSON  →  import  →  watchlist-detail (backtest, expressions)  →  paire du bot
```

C'est aujourd'hui le chemin le plus court entre une idée de stratégie et son évaluation,
et il vaut mieux qu'une bibliothèque partagée tant qu'il n'y a qu'un utilisateur.

### Produire une stratégie exploitable

Le format est un `StrategyDocument` (voir
[strategies/overview.md](strategies/overview.md)), dont `block` est **exactement** le bloc
d'une `IExchangeStrategy` du paquet partagé — aucune conversion, aucun format intermédiaire.
Depuis le 2026-11-26 (schéma 2) ; un document 1, qui portait `rules` seules, s'importe
toujours et se migre en règles allumées, `STRATEGY_SIGNAL`, sans latent ni protection. Les
contraintes à respecter sont dans [strategies/rule-model.md](strategies/rule-model.md) ;
les deux qui se ratent le plus souvent :

- **écrire les paramètres d'un indicateur explicitement**, même à leur valeur par défaut,
  sinon la stratégie changera de sens le jour où les défauts du bot bougeront. Ils se rangent
  à côté de `name`, jamais dans un objet `params` : l'import refuse les deux fautes, et le bot la
  seconde ;
- ne pas dépasser la profondeur d'imbrication acceptée pour les opérandes composés.

Ce qui est produit doit être **validé par le bot avant d'être remis** :
`POST /exchanges/strategies/validate` répond `200` avec un rapport d'anomalies. Livrer un
JSON non validé contredirait l'exigence du projet — c'est exactement le genre
d'approximation qui se paie plus tard.

L'import existe depuis le 2026-10-15 : les deux boutons de la barre de la page Strategies
copient la bibliothèque entière et ouvrent une zone où coller du JSON ; la feuille d'actions
d'une stratégie porte « Copy as JSON ».

### Vérifié avant d'entrer, depuis le 2026-12-28

L'import est le **seul endroit** où un texte étranger devient une stratégie : après lui, tout
travaille sur la forme interne. C'est donc là, et là seulement, qu'on vérifie que le texte a été
compris. Avant, il laissait tomber ce qu'il ne lisait pas. Sur 22 fautes d'écriture plausibles, 9
entraient sans un mot : des protections écrites à côté de `block` donnaient une stratégie sans
protection, annoncée « 1 imported ».

**1. Ce qui n'est pas compris est refusé**, avec le champ et sa place dans le texte :

- un texte que JSON ne lit pas, ou une clé écrite deux fois (JSON garde la seconde en silence) ;
- un format étranger, ou une enveloppe plus récente que l'app ;
- un champ inconnu, une valeur illisible, un morceau du bloc écrit au mauvais niveau ;
- un **paramètre d'indicateur oublié**, comme une EMA sans `period`. Le bot prendrait son défaut.
  La liste des paramètres vient de son catalogue.

Une stratégie **inachevée** entre, comme brouillon annoncé : le builder sait l'enregistrer, donc
l'exporter, et la refuser perdrait une sauvegarde.

**2. Ce qui est compris est relu avant d'être écrit.** L'écran « Check the import » écrit chaque
stratégie en clair : règles, latents, protections, ce qui ferme la position. Il dit aussi ce qui
manque sans être une faute, comme un côté sans stop actif. Rien n'entre dans la bibliothèque sans
le bouton « Import ». Aucun contrôle ne peut voir un 9 écrit à la place d'un 21 : seul celui qui a
demandé la stratégie le peut. Freqtrade affiche de même sa configuration telle qu'il l'a comprise
(`show-config`).

Le bot n'est pas indispensable. S'il ne répond pas en deux secondes, l'écran dit que les paramètres
oubliés n'ont pas été cherchés, et un indicateur sans valeur s'y voit (`EMA` au lieu de `EMA(21)`).
Un champ que ce build ne connaît pas lui est soumis (`POST /exchanges/strategies/validate`), car il
est peut-être neuf chez lui ; sans réponse, il est refusé.

Le code : `strategy-transfer.util.ts` (le texte et l'enveloppe), `strategy-import-check.util.ts` (le
bloc), `strategy-readback.util.ts` (la relecture), `strategy-import.service.ts`.

### Les questions du format, tranchées

Les trois ont été réglées **par précédent** plutôt qu'au goût, et `strategy-transfer.util.ts`
porte le raisonnement :

- **un lot**, parce que `StrategyLibraryService.importMissing` prend déjà un tableau — une
  stratégie seule est un tableau d'un ;
- **l'`id` est conservé**, comme le fait délibérément la migration des anciens charts : ça
  rend l'import idempotent et laisse un sens aux références. Jamais au prix d'un
  écrasement, voir ci-dessous ;
- **un `schemaVersion` plus élevé n'est pas rabaissé** : le document continue de se déclarer
  comme venant d'un build plus récent, ce dont `isFromNewerSchema` se sert pour avertir.

⚠️ Le seul écart avec l'existant est voulu. `importMissing` saute un `id` déjà connu **sans
un mot** : c'est juste pour une reprise de données, où l'on ne veut pas remplacer ce que
l'utilisateur a édité, et faux pour un texte étranger — coller trois stratégies et n'en voir
apparaître que deux en silence est la défaillance que ce dépôt met en premier. Un `id` pris
donne donc « déjà là » quand le contenu est identique, sinon une **copie sous un nouvel
`id`**, annoncée. Et chaque entrée refusée est nommée, avec ses raisons.

⚠️ **Le presse-papier, et pas un fichier.** `@capacitor/filesystem` et `@capacitor/share`
sont absents. Mesuré dans le navigateur le 2026-10-15, **lire** le presse-papier est refusé
(`NotAllowedError`) ; l'import prend donc son texte dans une zone de saisie, et seule
l'écriture passe par `navigator.clipboard`.

## Décidé : la watchlist sur le compte (2026-12-15)

La watchlist et la configuration de chaque chart (indicateurs, stratégies et expressions attachées, ce
qui est affiché ou masqué, l'intervalle) rejoindront le compte comme la bibliothèque de stratégies : on
modifie sans session, rien ne part sans session valide. Un chart par paire, la paire étant l'identité du
document ; des envois à des moments clés et non à chaque geste ; les conflits réglés par une fusion
élément par élément. **Les étapes 1 à 3 sont faites, et le code des étapes 4a et 4b** (2026-12-15) : la
watchlist est rangée dans la forme que la synchronisation demandera, l'intervalle choisi dans le chart
s'enregistre, le mécanisme de synchronisation des stratégies est devenu commun, dans l'app comme dans
le compte, le contrat des charts est écrit dans les types partagés, et la base des stratégies du
compte est renommée `workspace`, démarrée vide, et le compte range les charts (`/charts`) ; l'app
n'envoie encore rien de la watchlist. Les décisions, ce qui en est écarté et l'ordre de
réalisation : [watchlist/account-sync.md](watchlist/account-sync.md).

## Plus tard : le mode de marge et le levier depuis le mobile

**Non prioritaire.** Le formulaire d'ordre affiche le mode et le levier d'une paire
(« Cross · 3x / 25x ») mais ne sait pas les changer : `updateLeverage` reste un `TODO` dans
`core/services/hyperliquid-gateway.service.ts`. Mesurer la marge isolée le 2026-11-13 (point 15
de « À éprouver en réel ») a demandé de passer ETH en isolé 3x sur l'interface web
d'Hyperliquid. Or l'estimation de liquidation de la confirmation ne vaut **qu'en isolé** : sans
ce réglage, elle n'est accessible qu'en passant par le web.

Ce que ça demandera :

- le contrat du gateway (`nest-hyperliquid-gateway`) et des types partagés ;
- la doc d'Hyperliquid lue en brut : `updateLeverage`, et le mode de marge qui ne change pas
  avec une position ouverte sur la paire ;
- un refus d'Hyperliquid montré, jamais muet.

Dans l'app, une petite feuille ouverte depuis la ligne du levier.

**Et un levier par paire du bot** (demande du 2026-12-12) : le réglage se ferait dans « Edit Pair »,
borné par le levier maximal du marché choisi. Aujourd'hui, le bot ne règle aucun levier avant une
entrée : il garde celui que le compte a sur la paire. À trancher avant de coder : le ratio donne une
**valeur de position**, pas une marge (section suivante). Changer le levier ne changerait donc que la
marge bloquée et le prix de liquidation, pas la somme investie, sauf à redéfinir le ratio.

## Fait : un champ d'ordre prend la valeur qui partira, sans message (2026-12-23)

Prix limite, déclencheur et taille s'arrondissent à la grille du marché **quand on quitte le champ** (`settledPrice`,
`settledSize`) : 85,5525 devient 85.553 sur `xyz:BRENTOIL`. Rien ne bouge pendant la frappe. Des notes « Sent as … »
au-dessus des champs ont été essayées puis retirées, choix de l'utilisateur : sur un téléphone elles alourdissent la
saisie, et l'arrondi de l'exchange ne change pas une décision. Les messages qui en changent une restent (minimum de
10 $, mauvais côté du marché, paire du bot), et un prix que le marché ne sait pas écrire est toujours refusé à l'envoi.

**Une protection garde un pourcentage, jamais un prix : c'est voulu.** Elle suit ainsi l'ordre principal quand on change
son prix ou sa taille. Le pourcentage se garde entier et ne se coupe qu'à l'affichage : coupé à deux décimales, un stop
saisi à 45000 pour une entrée BTC à 47162 partait à 45002. Un pourcentage vidé fait refuser la protection : il valait
0 %, donc un stop au prix d'entrée, sous l'ancien prix encore affiché.

**Le total d'un type ne dépasse pas l'ordre**, SL et TP comptés à part (`remainingPercent`), comme dans l'éditeur des
stratégies du bot. La modale propose ce qui reste : après un SL à 40 %, le suivant s'ouvre à 60 %. Chaque part s'arrondit
seule à la précision du marché : un 50/50 peut couvrir un cran de plus ou de moins que l'ordre, un 40/60 jamais.

## Fait : la somme que vaut le ratio, dans « Edit Pair » (2026-12-12)

Relevé sur une paire réelle (`xyz:BRENTOIL`, ratio de 10 %, 21,38 USDC sur le compte). Le montant existait
(`ratioInUsd` dans `trading-pair-modal.component.ts`), mais :

- **il ne s'affichait jamais à l'édition d'une paire**, sans rien dire : le chargement attendait que l'exchange
  **et** la paire changent. Il part maintenant de leurs valeurs à l'ouverture, et la réponse d'un marché quitté
  entre-temps est ignorée ;
- **il ne partait pas de la même base que l'ordre** : le disponible (`total − used`) au lieu du total, que le
  gateway applique (`resolveQuoteFromPercent`). C'est le total (`domain/ratio-amount.util.ts`) ;
- **il ne disait pas qu'un ordre de 10 $ ou moins est refusé** (`ORDER_MIN_VALUE`, levé par le gateway avant tout
  envoi). Ici, 10 % valaient 2,14 $ : la paire était activée et aucune entrée ne pouvait passer. Un avertissement
  le dit, et un autre entre 10 et 11 $, où l'arrondi de la taille peut encore faire refuser l'entrée. Ni l'un ni
  l'autre ne bloque l'enregistrement.

Vérifié à l'écran sur cette paire, à 360 px et dans les deux thèmes (contraste de l'avertissement : 8,68 en sombre,
5,43 en clair). ⚠️ Non vu en réel : un compte dont une part du capital est engagée, où total et disponible diffèrent.

## En cours : l'historique et l'explication des trades du bot

Demandé le 2026-12-01 (« quelle stratégie, quand, pour quel résultat »), élargi et analysé le 2026-12-08. **Les étapes 1,
2 et 3 sont codées** (2026-12-10), **la 4a aussi** (2026-12-11), essayée en réel les 12 et 15 décembre, et **la 5a et
la 5b1** (2026-12-17), **la 5b2** (2026-12-21, en script plutôt qu'en route). L'écran 5c est abandonné pour l'instant, 4b
remise à plus tard. Pour chaque trade du bot, pouvoir répondre après coup à trois questions :

1. quelle stratégie tournait, dans quelle version, de quand à quand ;
2. pourquoi le bot est entré ou sorti — avec des `OR`, quelle branche était vraie, et avec quelles valeurs ;
3. ce que ça a donné : taille remplie, prix obtenu face au backtest, frais.

**L'usage premier est la fiabilité** (doctrine du 2026-12-17, `nest-trading-bot/CLAUDE.md`, « Le réel vérifie le bot et
le backtest ») : vérifier que le bot a décidé ce que le backtest décide, et mesurer ce que le backtest ne rejoue pas, pour
corriger l'un ou l'autre. Comprendre un trade, pour le développeur comme pour un agent, vient ensuite. Le bilan d'une
période d'activation est remis à plus tard.

**Le principe** : enregistrer tôt ce que nous seuls savons ; ce qu'Hyperliquid garde peut attendre. Chaque étape est utile
seule, et on peut s'arrêter après n'importe laquelle.

| étape                                  | où                                 | quand                                    |
| -------------------------------------- | ---------------------------------- | ---------------------------------------- |
| 1 — relire les paires avant un passage | bot                                | **fait** le 2026-12-10                   |
| 2 — le journal des paires              | `nest-mongo-user`, petit contrat   | **codée** le 2026-12-10                  |
| 3 — les raisons dans le backtest       | moteur du bot, types partagés, app | **codée** le 2026-12-10                  |
| 4 — enregistrer les décisions réelles  | bot, `nest-mongo-user`             | **4a codée** le 2026-12-11, 4b plus tard |
| 5 — la revue réelle face au backtest   | `nest-mongo-user`, bot             | **5a, 5b1 et 5b2 codées** (12-17, 12-21) |

⚠️ **Les étapes 2 et 4 ne se rattrapent pas** : une paire modifiée avant l'étape 2 ne laisse que son dernier état, et une
décision prise avant l'étape 4 n'a pas de raison enregistrée. C'est sans perte tant qu'aucune paire n'est activée.

### Étape 1 — Relire les paires avant chaque passage

Le défaut qu'elle corrige, et où le lire : `nest-trading-bot/docs/known-gaps.md`, « Le bot peut garder une liste de paires
périmée ».

- `GET /internal/users` avant chaque passage, sans aucun appel à Hyperliquid. L'avis actuel reste, pour la rapidité ;
- si la lecture échoue : garder la dernière liste connue, pour continuer à protéger les positions, et alerter sur Slack
  sans inonder le canal ;
- **tranché le 2026-12-08** : les entrées restent permises 15 minutes après la dernière lecture réussie, puis sont
  refusées. Les protections et les sorties suivent toujours. Pourquoi, et ce que fait Freqtrade :
  `nest-trading-bot/src/services/entry-policy.ts`.

### Étape 2 — Le journal des paires

- à chaque modification ou suppression d'une paire, archiver la version qui s'en va. Les versions sont numérotées, donc
  un trou se voit ;
- noter aussi l'interrupteur de l'exchange (`setExchangeEnabled`), qui n'est pas dans la paire ;
- les périodes se déduisent : paire activée, exchange activé, même stratégie, même intervalle, même ratio ;
- un échec d'archivage ne doit **jamais** empêcher de désactiver une paire ;
- donner au bot l'`id` et la `version` de chaque paire, que `exchangePairOf` ne porte pas : l'étape 4 en a besoin.

**Codée le 2026-12-10**, non déployée. Le modèle est celui des tables temporelles de SQL Server : la version courante
reste dans `pairs`, et chaque version remplacée ou supprimée est copiée dans `pair_versions` avec sa période ;
l'interrupteur a son journal, `exchange_switches`. Le détail et l'écart voulu (l'archive suit l'écriture au lieu de la
même transaction) : `nest-mongo-user/src/pairs/pair-version.schema.ts` et son README, « The history of the pairs ». Le
bot reçoit `BotPair` (types partagés 0.49.0), et `/internal/users` refuse en entier un compte encore à l'ancien
emplacement. L'app lit `/auth/me` en `AccountProfile` depuis le 2026-12-10 : la montée à 0.49.0 avait été commitée sans ce
changement, et l'app ne compilait plus. Neuf fichiers nommaient encore `ExternalUser`, et non les deux que cette note
annonçait.

Ce que 5a a déjà posé (voir [strategy-model.md](strategies/strategy-model.md#les-paires-dans-leur-propre-collection)) : un
`id` de paire stable et jamais réutilisé, une `version` et une date à chaque écriture, et depuis 5c2 la provenance de la
stratégie (`strategyId` et `version` de la bibliothèque).

### Étape 3 — Les raisons dans le backtest

- `evaluateLogicalTri` (`strategy-engine.service.ts`, dans le bot) s'arrête à la première branche vraie d'un `OR` : évaluer
  toutes les branches, mais seulement au moment d'une entrée ou d'une sortie ;
- `buildExplanation` écrit déjà une condition avec ses valeurs, en texte pour les journaux : en produire une forme
  structurée ;
- sans règle de sortie, on sort quand l'entrée cesse d'être vraie : dire quelle condition a cessé de l'être ;
- le rapport de backtest porte déjà `entryKind` (signal, latent) et `reason` (signal, stop-loss, take-profit) ;
- dans le builder, un nom facultatif par branche (« Breakout ») — fait en 3c, sauf « sans nom, afficher la condition ». `LogicalGroup` n'avait pas
  de champ pour ça aujourd'hui.

**3a, codée le 2026-12-10** (types partagés 0.50.0) : chaque position du rapport dit pourquoi elle est entrée et sortie.

- Le moteur trace une règle (`traceRule`, `RuleTrace`) : toutes les branches, trois verdicts, les valeurs comparées. Le
  détail : `nest-trading-bot/docs/trading/strategy-engine.md`, « La trace d'une règle ».
- Une entrée : la branche vraie du `OR` de tête (**tranché le 2026-12-10** : seul celui-là fait des branches ; une tête
  `AND` n'en a qu'une, la règle), ou le latent rempli. Une sortie : la règle de sortie, la règle d'entrée qui a cessé
  d'être vraie et les conditions qui ont cessé de l'être, un retournement, ou quelle protection, avec la bougie de la
  décision (`decidedAt`). Le rapport refuse une cause qui ne concorde pas avec `entryKind` ou `reason`, et une décision
  postérieure à sa sortie.
- **Le rapport ne porte pas la trace** (l'arbre et ses valeurs), par décision du 2026-12-10 : en backtest tout se
  recalcule, et l'écran n'en montrait que la branche. L'arbre d'un trade se redemande au bot depuis la 3b-2. En réel, c'est
  l'inverse : il s'enregistrera au moment de la décision (étape 4).
- L'app l'écrit sur la ligne du trade (`positionHow`) : `Branch 2 · reversal`, `Limit entry #1 · stop-loss #2`,
  `exit rule, held`. Le cas courant ne se dit toujours pas : **rien ne change à l'écran pour Basic HMA 9X21**, tête `AND`
  et sorties par sa règle — mesuré sur 5 000 bougies BTC 4 h, 652 sorties par la règle de sortie, aucun retournement,
  le croisement qui sort du long étant celui qui entre dans le short.
- Éprouvée par 25 mutations dans les trois dépôts : chacune fait tomber au moins un test.

**Ce que les causes pèsent**, mesuré le 2026-12-10 sur les bougies en cache du harnais (aucun appel) : environ
100 octets par position, quelle que soit la taille de la règle. Le rapport de 1 000 bougies BTC 4 h passe de 176 à
188 Kio avec Basic HMA 9X21 (+7 %) et de 149 à 155 Kio avec un `OR` de quatre branches (+4 %) ; compressé en gzip, de
42 à 43 Kio et de 38 à 38,4 Kio. Avec la trace complète, c'était +45 % et +95 %.

**La ligne à 360 px**, vérifiée le 2026-12-10 sur le bot local, avant l'allègement, qui ne change pas le texte
affiché, avec `xyz:BRENTOIL` en 1 h et la stratégie « xyz:BRENTOIL rules » : la réponse de `/analysis` porte les causes (13 trades, tête `AND`, toutes les sorties par la
règle de sortie), et aucune ligne n'est écrite, comme prévu. Pour voir les cas longs, les causes de trois trades ont été
remplacées en mémoire dans la modale ouverte, sans rien écrire dans la bibliothèque. La colonne fait 115 px :
`Branch 2 · reversal` tient sur une ligne, `Branches 1 + 3 · entry ended, held` sur deux, et
`Limit entry #2, 50% size · take-profit #2 50%, exit rule 50%` sur quatre, comme son équivalent d'avant 3a. Rien
n'est coupé, et la page ne déborde pas de ses 360 px. Contraste inchangé : 5,24:1 en clair, 7,75:1 en sombre.

⚠️ **Non vérifié** : la ligne sur le téléphone, et si le nginx de Dokku compresse les réponses du bot, qui ne le
fait pas lui-même.

**3b-1, codée le 2026-12-10** (types partagés 0.51.0) : le bilan par cause d'entrée, sous le nom « By entry » dans la
modale.

- `buildBacktestReport` groupe les trades refermés de chaque côté par **combinaison** de branches, ou par latent
  (`byEntryCause`) : un trade entré par les branches 1 et 3 a sa ligne « Branches 1 + 3 », et les lignes d'un côté
  refont sa colonne du tableau. C'est ce que donne Freqtrade, dont l'exemple concatène les `enter_tag` des signaux d'une
  même bougie et dont le rapport groupe par tag (lu en brut le 2026-12-10, références dans l'en-tête de
  `BacktestEntryGroup`). Le rapport refuse désormais des branches qui ne sont pas strictement croissantes, sans quoi
  `[2, 0]` et `[0, 2]` feraient deux groupes.
- L'app n'en fait que l'affichage (`entryGroupTables`) : une table par côté, seulement quand il a au moins deux groupes
  — une règle sans `OR` de tête ni latent n'a donc pas de section, Basic HMA 9X21 compris. Une ligne de moins de
  30 trades est grisée, sans vert ni rouge, avec une phrase qui le dit. **30 est une convention**, pas une mesure.
- Éprouvée par 14 mutations (10 dans les types, 4 dans l'app) : chacune fait tomber au moins un test.
- Vérifiée à 360 px le 2026-12-10 dans la modale ouverte sur `xyz:BRENTOIL` 1 h. Le bot local n'avait pas été relancé
  depuis 0.49.0 (le bandeau « App out of sync » s'est affiché, comme il le doit) : les causes et le bilan ont été ajoutés
  en mémoire à la réponse de `/analysis`, la page est restée intacte par ailleurs. La table fait 328 px, une ligne par
  groupe, rien ne déborde. Contraste : de 6,2 à 16,8:1 en clair, de 6 à 16,8:1 en sombre, la ligne grisée à 6,37 et 6.

⚠️ **Non vérifié** : la section sur le téléphone, et avec la réponse d'un bot relancé — l'ordre des lignes, qui vient des
types, n'est donc éprouvé que par leurs tests.

⚠️ Un bot plus ancien que l'app ne rend pas `byEntryCause` : le bandeau de version le signale, mais la modale lit le champ
sans garde, comme les autres champs du rapport.

**3b-2, codée le 2026-12-10** (types partagés 0.52.0) : toucher un trade ouvre « Why this trade », par-dessus le rapport.

- La ligne d'un trade ou d'une position ouverte ouvre l'explication ; son bouton cible (44 × 44 px) garde le centrage
  sur le chart. **Décidé le 2026-12-10.**
- Le bot rejoue la requête qui a produit le rapport, **au champ près** (`POST /analysis/explain`), retrouve la position,
  la compare au bit près à celle que l'app a montrée, et rend les traces de la règle d'entrée et de ce qui a décidé
  chaque sortie, à `decidedAt`. Une différence rend un 409 qui la nomme, affiché tel quel ; `fresh` est refusé. Le
  détail : `nest-trading-bot/docs/trading/analysis-api.md`.
- **Un défaut trouvé en route et corrigé** : la clé du cache de `/analysis` portait le début demandé, alors que le
  préchauffage dépend de tout ce qui est posé sur le chart. Elle porte maintenant le début reculé.
- L'app pose chaque nœud de trace sur la règle qu'elle a envoyée (`traceRows`, `explanationSections`), et refuse une
  trace qui ne suit pas l'arbre. `rule-tree` ne se réutilise pas : il relit le brouillon du builder et porte ses
  actions d'édition. Les valeurs sont affichées à six chiffres significatifs ; `?` dit « pas assez de données », jamais ✗.
- Éprouvée par 24 mutations (14 dans le bot, 10 dans l'app) : chacune fait tomber au moins un test.
- Vérifiée à 360 px le 2026-12-10 sur `xyz:BRENTOIL` 1 h, dans les deux thèmes : l'arbre, les verdicts ✓, ✗ et ?, une
  valeur absente (« — »), le 409, et le bouton cible qui recentre sans ouvrir l'explication. Contraste de 6 à 16,8:1. La
  requête envoyée est celle du rapport, sans `fresh`.

**De bout en bout le 2026-12-10**, contre le bot local reconstruit avec les types partagés 0.52.0, sur
`xyz:BRENTOIL` 1 h : deux trades (une perte, un gain) expliqués par les vraies traces, chaque croisement cohérent avec ses
quatre valeurs, l'heure et l'arrondi conformes à la réponse brute. L'explication n'a fait **aucun appel à Hyperliquid** —
les bougies sortent du cache de `/analysis`, lu 36 s plus tôt. Le même corps renvoyé tel quel rend 201, avec un prix
d'entrée faussé de 0,001 un 409 qui nomme l'écart, avec `fresh` un 400.

⚠️ Non vérifié : le téléphone ; un 409 **naturel** (bougies changées entre le rapport et le toucher), dont seuls l'affichage
et le refus provoqué ont été vus ; les valeurs des HMA, recalculées par le moteur que le backtest utilise et non par un
calcul indépendant.

**3c, codée le 2026-12-10** (types partagés 0.53.0) : un nom facultatif sur un groupe, que l'écran du backtest montre.

- `LogicalGroup.label` : le moteur l'ignore, la trace et le rapport ne le portent pas. L'app le relit dans la stratégie
  envoyée avec le rapport (`entryBranchNames`), qu'elle garde depuis la 3b-2 : `Breakout`, `Breakout + Branch 3` sur
  la ligne d'un trade, dans « By entry » et dans le titre de « Why this trade », `Breakout · AND` sur la ligne du groupe.
  C'est le `enter_tag` de Freqtrade (`strategy-advanced.md`, « Enter Tag », lu en brut le 2026-12-10).
- **Refusé plutôt que tronqué**, là où Freqtrade coupe à 255 caractères sans rien dire : un nom vide, non nettoyé, de plus
  de 32 caractères, sur deux lignes, ou porté deux fois dans un même groupe (`INVALID_GROUP_LABEL`,
  `DUPLICATE_GROUP_LABEL`). Le bot l'applique par ses types, sans code à lui.
- **Décidé le 2026-12-10**, deux écarts au plan : une branche sans nom reste « Branch 2 » — sa condition aurait pris 3 à 4
  lignes dans la colonne de 115 px, et elle est à un toucher dans « Why this trade » ; une condition seule n'a pas de nom,
  on la met dans un groupe d'une condition.
- Éprouvée par 23 mutations (8 dans les types, 15 dans l'app) : chacune fait tomber au moins un test.
- Vérifiée à 360 px le 2026-12-10 sur `xyz:BRENTOIL` 1 h, dans les deux thèmes, la stratégie et les causes du rapport
  remplacées en mémoire (rien d'écrit dans la bibliothèque) par une tête `OR` dont une branche s'appelle
  « Breakout above the 200-day highs » (32 caractères). Dans « By entry », un nom tient en deux lignes et le tableau garde
  ses 328 px ; la ligne d'un trade en prend trois, quatre pour deux branches nommées. Rien ne déborde. Contraste inchangé :
  7,75:1 pour la ligne d'un trade en sombre.

Le builder, vérifié à 360 px le 2026-12-10 après l'installation de 0.53.0 et le redémarrage de `ng serve`, dans les deux
thèmes, sur un brouillon abandonné ensuite (aucune écriture partie vers la bibliothèque) : le champ « Name » s'arrête à
32 caractères ; un nom tapé entre deux espaces est nettoyé ; un nom de 32 caractères tient en deux lignes à côté de
l'opérateur, et la corbeille d'un groupe imbriqué reste à l'écran. Contraste du nom : 16,83:1 en clair comme en sombre.

⚠️ Non vérifié : le téléphone ; le titre nommé de « Why this trade » dans le navigateur, éprouvé par les tests seuls.

### Étape 4 — Enregistrer les décisions réelles

- seulement quand le bot agit, jamais à chaque passage : raison, branches, valeurs, bougie de décision, `id` et `version`
  de la paire, numéros d'ordre (`oid`) ;
- l'`oid` relie la décision à ses exécutions, et distingue les trades du bot des trades manuels. ⚠️ Un `modify` change
  l'`oid` ;
- le bot n'a pas de base : il envoie au service utilisateur, qui range. Un échec ne doit jamais retarder ni bloquer un
  ordre ; le trade s'affiche alors « raison inconnue » ;
- couvrir aussi ce qui n'est pas un signal : ordre latent, stop-loss, take-profit, trailing, signal opposé, fermeture
  manuelle, liquidation.

**4a, codée le 2026-12-11** (types partagés 0.54.0) : chaque ordre au marché que le bot envoie sur un signal laisse une
décision (`BotDecision`), rangée par `nest-mongo-user` dans `bot_decisions` (`POST /internal/bot-decisions`, scope
`decisions:write`).

- **Ce qu'elle porte** : l'action et le côté, la bougie de la décision, la cause — branches vraies, règle de sortie,
  entrée qui a cessé, retournement, ou `coded` pour une stratégie codée —, la trace de la règle telle que le moteur l'a
  lue, l'`id` et la `version` de la paire, l'`oid` de chaque tentative (ALO puis IOC) avec ce qu'elle a rempli, et la
  version des types partagés du bot. Un ordre refusé ou rempli en partie s'enregistre aussi : c'est ce qui mesurera
  les entrées manquées.
- **Une seule dérivation des causes** pour le backtest et le réel (`signal-causes.ts`, sortie de la simulation du bloc).
- **Rien ne peut retenir un ordre** : les raisons se lisent avant l'envoi, sur les bougies déjà en main, et une raison
  illisible se dit (erreur, alerte) sans rien retenir ; la décision est rangée en mémoire après la réponse de
  l'exchange, et envoyée **après** le passage, hors de la file HTTP du bot, sans que le passage suivant l'attende.
  Un échec reste en attente et repart au passage suivant ; l'`id` que le bot tire rend le renvoi sans doublon.
  L'attente est bornée à 1 000, au-delà la plus ancienne part, dite et alertée. À l'arrêt, un dernier envoi borné à 10 s.

⚠️ Ce que 4a n'enregistre pas, et qui se lira « raison inconnue » à l'étape 5 :

- ce qui attend en mémoire au moment d'un plantage ou d'un arrêt brutal ;
- une paire sans `id` (service utilisateur antérieur au 2026-12-10 : erreur et alerte) ou simulée (avertissement).

**4b, remise à plus tard** : les `oid` des protections et des latents (six sites d'écriture dans
`hl-protection.service.ts`), et les fermetures de secours du service de protection. Le type de l'ordre exécuté, lu
chez Hyperliquid à l'étape 5, dit déjà stop-loss, take-profit ou trailing ; 4b n'y ajouterait que le lien à la règle.

**Éprouvée** par cinq scénarios du faux gateway (entrée remplie, entrée refusée, retournement en deux tentatives, sortie
sur règle de sortie, paire sans `id`), par les e2e de `nest-mongo-user` sur un vrai `mongod`, et par 30 mutations —
8 dans les types, 18 dans le bot, 4 dans le service — qui font toutes tomber au moins un test. L'une d'elles a trouvé une
boucle d'envoi sans fin, bornée depuis.

**Un ordre au résultat inconnu s'enregistre aussi** (2026-12-12, types partagés 0.55.0) : `filledBase` et `fullyFilled`
à `null`, jamais `0`. Le premier trade réel, `xyz:BRENTOIL` à 20 $, l'a imposé : le PC s'est mis en veille pendant que
l'entrée attendait au carnet, l'ordre s'est exécuté, et sa raison est perdue — ce trade se lira « raison inconnue ».
Même jour, dans le gateway : une lecture ratée n'abandonne plus un ordre posé
(`nest-hyperliquid-gateway/docs/rate-limits.md`).

**Essayée en réel le 2026-12-12** (`xyz:BRENTOIL`, 15m, ~20 $) : deux retournements et une sortie, cinq décisions envoyées et
cinq dites rangées par le service, sans échec. Déroulé : `nest-trading-bot/docs/hyperliquid/live-check.md`, « Le test de
l'étape 4a ». L'essai a trouvé deux défauts du gateway, corrigés le même jour :

- le reste d'une sortie, sous 10 $, était refusé alors qu'Hyperliquid l'accepte : sortie finie au passage suivant, et
  retournement manqué ;
- un ordre annulé pouvait être relu avec une quantité remplie en retard : le bot aurait renvoyé une entrée trop grande.

**Essayée de nouveau le 2026-12-15**, avec les deux correctifs : une entrée, puis un retournement dont la sortie en ALO est
restée 48 s au carnet sans rien remplir avant de finir en IOC. Trois décisions envoyées et dites rangées. La relecture
après annulation a servi en réel, et une relance avec le short ouvert a retrouvé sa date d'ouverture dans les exécutions.
Déroulé : `live-check.md`, « La suite du test de l'étape 4a ». Le journal du bot ne disait pas ce que chaque tentative
avait donné : c'est ce qui a fait ajouter les lignes `[attempt]`, `[opened]` et `[closed]` le 2026-12-17.

⚠️ Non vérifié :

- **le contenu** des documents de `bot_decisions`, et leurs `oid` dans `userFills`. Seul leur **nombre** a été compté dans
  Atlas : 5 le 12 décembre, puis 6 et 8 le 15, autant que de décisions dites rangées ;
- **une décision au résultat inconnu** ;
- **le reste d'une sortie sous 10 $**, qui n'arrivera que sur une sortie remplie en partie.

Le balayage d'un reste sous 10 $ n'enregistre aucune décision : il se lira « raison inconnue » tant que 4b n'est pas faite.

### Étape 5 — La revue réelle face au backtest

Réorientée le 2026-12-17, après la doctrine. Elle prévoyait de copier chaque jour les exécutions en base pour un écran
d'historique ; elle aligne désormais le réel sur le backtest, ce qui sert d'abord la fiabilité.

- **5a, codée le 2026-12-17** : `GET /internal/pair-history` (`nest-mongo-user`, scope `history:read`, types partagés
  0.57.0) rend au bot, pour une paire et une fenêtre de 31 jours au plus, les versions de la paire, l'interrupteur de son
  exchange et les décisions. Trop de décisions, ou une paire inconnue, sont refusées plutôt que tronquées ou rendues vides.
  Le contrat, et ce qu'il ne dit pas : `trading-shared-types`, `pair-history.ts` ;
- **5b, la revue, dans le bot** : le backtest de la version qui tournait, sur les mêmes bougies, aligné sur les décisions
  réelles. Chaque ligne a un verdict (`match`, `missed`, `extra`, `not-journaled`, `inactive`, `no-backtest`), la trace
  rangée comparée à la règle retracée, et, pour une décision exécutée, sa taille remplie, son prix moyen face à la
  clôture de la bougie, la part prise en taker, les frais et le délai, lus dans les exécutions d'Hyperliquid (un appel).
  Une décision au résultat inconnu (`filledBase: null`) se rattache à ses exécutions **sans `oid`** : même marché, même
  sens, après `sentAt`, avant la décision suivante, et qu'aucune autre décision ne réclame. Un doute s'affiche, il ne se
  tranche pas. **5b1, codée le 2026-12-17** : le contrat `PairReview` (types partagés 0.58.0) et la comparaison en
  fonctions pures (`nest-trading-bot`, `domain/pair-review.ts`). **5b2, codée le 2026-12-21** : un script
  en lecture seule, `nest-trading-bot/scripts/live-check/pair-review.ts`, qu'un agent lance à côté du bot. Une route du bot
  l'avait précédé d'un jour (types partagés 0.59.0) ; elle est retirée, n'ayant de sens que pour un écran. Son contrat
  reste dans les types (`PAIR_REVIEW_ROUTE`, `pairReviewPath`, `REVIEW_IN_PROGRESS`), à retirer à leur prochaine version.
  **Essayée en réel deux fois le 2026-12-21** : 9 décisions sur 9 concordent, à valeurs identiques. Le détail, et ce que la revue ne
  peut pas dire : `nest-trading-bot/docs/hyperliquid/live-check.md`, « Le réel face au backtest » ;
- **5c, l'écran** : abandonné pour l'instant (décidé le 2026-12-21). Ces données sont un bonus, pour vérifier le bot et le
  backtest : un agent les lit sans écran.

Les quatre pièges repérés avant 5b, et ce que 5b2 en fait : le backtest se rejoue depuis l'amorçage, avant le début de
la fenêtre, et `[start]` dit quand il ne part pas de la même position que le bot ; une paire modifiée se revoit version
par version (`[span]`), et un changement d'intervalle fait refuser la revue en disant où couper ; la version d'une bougie
se lit à sa clôture ; que le bot tournait n'est toujours écrit nulle part dans nos données, et une nuit où le PC était
éteint se lit « missed » : son journal gardé dans un fichier tranche (`live-check.md`, « Trancher une suite de manquées »).

**Abandonné le 2026-12-17** : copier en base les exécutions et le funding. Hyperliquid les garde, et un historique ancien
qu'il ne rend plus est perdu, ce qui est accepté. **Remis à plus tard** : le bilan d'une période (rendement réel, taux de
réussite, bilan par branche), qui demande de regrouper entrées et sorties en cycles et de compter funding et remplissages
partiels — un chiffre faux ferait prendre une mauvaise décision ; et les raisons dans Trade History, si la revue ne
suffit pas. `position-cycle.ts`, dans le bot, reconstitue déjà le cycle d'une position depuis les exécutions.

### L'affichage visé

Textes en anglais, 360 px, deux thèmes, un nom long comme `xyz:BRENTOIL`.

1. Dans la revue d'une paire, une ligne par bougie où le bot ou le backtest a agi, avec son verdict et une ligne courte :
   « Breakout → Stop-loss ».
2. En touchant une ligne : l'arbre de la stratégie telle qu'elle était, avec ✓ / ✗ et les valeurs par condition, et le
   chart centré sur la bougie.

### Les choix faits, et pourquoi

- **En réel, les raisons se stockent** : Hyperliquid ne garde que 5 000 bougies (52 jours en 15 min), et un recalcul peut
  différer (fenêtre de bougies, version du moteur). En backtest, elles se recalculent.
- **Les résultats se rattachent au trade, pas à la période** : une période mêlerait les trades manuels sur le même coin, et
  une position ouverte avant un changement de stratégie et fermée après.
- **Écarté, tout relire à l'affichage** : on ne saurait pas quelle stratégie tournait.
- **Écarté, calculer seulement à la désactivation** : désactiver ne ferme pas la position, et on ne verrait rien tant que
  la paire est active.
- **Écarté, marquer les ordres par `cloid`** : la doc ne le montre pas dans les exécutions, le trailing stop natif n'en
  accepte pas, et ça toucherait à l'envoi des ordres. L'`oid` enregistré à l'étape 4 suffit. Cette section en faisait un
  préalable jusqu'au 2026-12-08.
- **Améliorer une stratégie passe d'abord par le backtest** (des centaines de trades). Quelques dizaines de trades réels
  mènent au sur-ajustement ; le réel sert à mesurer l'écart avec le backtest : prix obtenu, entrées manquées.

### Les faits vérifiés (doc d'Hyperliquid et sources lues en brut le 2026-12-08)

- `userFillsByTime` : 2 000 exécutions par réponse, et seulement les 10 000 plus récentes du compte, toutes paires
  confondues. Poids 20, plus 1 par 20 éléments, sur 1 200 par minute. Deux comptes réels étudiés en octobre en totalisaient
  1 046.
- `userFunding` : une plage de temps, 500 éléments par réponse. ⚠️ La doc ne dit pas jusqu'où on peut remonter.
- Freqtrade range trades et ordres dans sa base, avec `strategy`, `timeframe`, `enter_tag`, `exit_reason` et
  `funding_fees`, et son backtest s'analyse par étiquette (`backtesting-analysis`). Hummingbot range chaque exécution avec
  sa stratégie. Un écart voulu : Freqtrade range le **nom** de la stratégie, qui ne change pas quand on la modifie ; ici,
  la version de la paire sépare les résultats.

## En cours : le trailing stop natif, en plus du stop du bot

Hyperliquid a ajouté le trailing stop natif le 2026-09-21. Le but est de pouvoir le **poser et le remplacer depuis
l'app**, **en plus** du stop intelligent du bot, jamais à sa place (décidé le 2026-11-16).

**Fait le 2026-11-16.**

- **La mesure** de ce que l'API en rend : `nest-trading-bot/docs/hyperliquid/live-check.md`, « Le trailing stop natif ».
- **Le garde-fou** : les trois dépôts le prenaient pour un stop ordinaire. Ici, « Edit Order » le refuse et dit pourquoi
  (`open-orders/editable-order.util.ts`). Le bot et le gateway le laissent intact.

**Reste à faire, dans cet ordre.**

1. **Le gateway** : l'action `trailingStop` (dont la doc n'a ni réponse d'erreur ni `cloid`), une route validée, et la
   signature éprouvée en réel. Son type rejoint `hl-shared-types` avec la liste des `orderType` connus.
   **Écrit le 2026-11-17, pas encore éprouvé en réel** : `POST /orders/trailing-stop` refuse une valeur hors grille au
   lieu de la tronquer et ne relance jamais (voir `nest-hyperliquid-gateway/docs/trailing-stop.md`) ; `hl-shared-types`
   porte l'action, `HL_ORDER_TYPE` et `parseTrailingStopCondition`, que l'affichage (2) lira. La mesure de la signature
   attend la publication du paquet et la sonde `trailing-stop-api.ts` du bot, lancée par l'utilisateur.
2. **L'affichage** : l'état lu dans `triggerCondition` (en attente à X, ou suit depuis W et déclenche à T), une ligne
   propre sur le chart. Le déclencheur est hors de la grille des prix, et vaut `"0.0"` en attente.
   **Écrit le 2026-11-17** : `open-orders/trailing-stop-view.util.ts`, lu par la liste, le détail et le chart (voir
   [watchlist/chart-overlays.md](watchlist/chart-overlays.md#le-trailing-stop-natif--son-départ-son-niveau-et-lescalier-reconstitué-entre-les-deux)).
   `limitPx` ne s'affiche plus pour ce type, ni « Trigger 0.0 », ni la taille en dollars qui en découlait.
   **Vu dans le navigateur le 2026-11-17**, sur un achat reduce-only en suivi et un achat en attente sous 1 250, en clair,
   en sombre et à 360 px, le chart par capture. La vérification a trouvé et corrigé deux défaillances muettes du chart :
   une activation hors de l'échelle se dessinait hors du canvas (elle se colle désormais au bord, avec une flèche :
   `pinToPane`), et une étiquette posée au bord droit perdait sa fin.
   ⚠️ Deux points ouverts, mesurés le même jour (`nest-trading-bot/docs/hyperliquid/live-check.md`, S5) :
   - **le détail montre un stop périmé** : la liste lit `frontendOpenOrders`, le détail `orderStatus`, et **tranché le
     même jour par un déclenchement réel** (`live-check.md`, S6) : `orderStatus` rend l'état de la pose, figé, et son
     stop n'est pas appliqué (rempli 0,255 % sous lui). **Corrigé le même jour** : pour un trailing ouvert, le détail
     lit aussi `frontendOpenOrders` (poids 20) et en prend l'état et les prix (`liveTrailingState`) ; absent de la
     liste, il le dit au lieu de montrer l'état de la pose. Un trailing qui n'est plus ouvert s'affiche « Ended », avec le
     dernier texte de l'exchange (`"Triggered"` une fois déclenché, que le lecteur strict ne connaît pas). **Vu dans le
     navigateur** le même jour, en clair, en sombre et à 360 px : le trailing ETH ouvert affiche 1 847,93 quand
     `orderStatus` répond 1 854,0, et le trailing BTC rempli « Ended (filled) ». La vérification a trouvé une fausse
     alerte plus ancienne : le détail d'un ordre déclenché **et rempli** disait « 0.0 is still resting … not
     protected » ; `isStuckTriggeredOrder` lit désormais le statut. ⚠️ Le cas « absent de la liste » n'a été vu qu'en
     test : il demande un déclenchement entre les deux lectures ;
   - l'exchange écrit `3.5000000000000004%` : **réglé le même jour**, le repli s'affiche arrondi à quatre décimales, la
     précision d'une action signée (`3.5 %`), et le détail montre le texte brut sous « Exchange text ».

   **L'escalier sur le chart, le 2026-11-20** : de la pose au niveau actuel, une marche par bougie, reconstituée depuis
   les bougies déjà chargées (`trailing-stop-staircase.util.ts`, aucune lecture en plus) — un pointillé où le stop n'a
   pas bougé, une **bande** où il a bougé dans la bougie, sans étiquette (le rond de départ perd aussi son texte). Les
   deux bouts sont exacts, le milieu approché : éprouvé contre les stops mesurés de S6 (à 1 $ près) et de BRENTOIL
   (exact). Voir [watchlist/chart-overlays.md](watchlist/chart-overlays.md#son-escalier-bougie-par-bougie-2026-11-20).
   Vu dans le navigateur à 360 px, en clair et en sombre, par capture et par lecture des pixels du canvas ; la capture
   a trouvé un escalier peint sous l'axe des dates (corrigé, coupé au pane). ⚠️ Pas encore vu sur le téléphone.

   **Le 2026-11-22** : l'étiquette du niveau revient, le prix seul comme un TP ou un SL ; les trailings **terminés**
   (déclenchés, annulés, remplacés) se dessinent comme un TP ou un SL terminé ; et toutes les lignes du chart prennent
   la couleur de leur **côté**, comme les badges et comme le chart d'Hyperliquid (mesuré par l'utilisateur). Voir
   [watchlist/chart-overlays.md](watchlist/chart-overlays.md#les-couleurs-suivent-le-côté-2026-11-22). Vu dans le navigateur le même jour, à 360 px, en clair et
   en sombre : le TP et le SL du long `xyz:SPCX` en rouge (lu aussi dans les pixels du canvas), les trailings de
   BRENTOIL étiquetés `85.9085` et `83.1956`, et les cinq trailings annulés du 19 (les essais de Replace) estompés avec
   leur escalier. Le vert d'un TP et d'un SL **d'achat** vu aussi, sur le short `xyz:ANT` rouvert par l'utilisateur
   (SL 89.91 au-dessus du prix, TP 89.2 en dessous), dans les deux thèmes. Cette vérification a trouvé un défaut plus ancien, corrigé le même jour :
   un ordre posé dans la seconde moitié de la bougie en cours se dessinait depuis le bord gauche (voir
   [watchlist/chart-overlays.md](watchlist/chart-overlays.md#un-ordre-saccroche-à-la-bougie-qui-le-contient-2026-11-22)).

3. **La pose** depuis une position : reduce-only, à la taille de la position par défaut, l'unité de chaque champ écrite
   (`%` ou prix). Une saisie prise pour un pourcentage a été refusée par l'exchange pendant la mesure.
   **Écrit le 2026-11-17, sans formulaire encore** : la validation de la saisie (`open-orders/trailing-stop-entry.util.ts`),
   qui reprend les refus du gateway et refuse l'activation du mauvais côté ; et la lecture d'un 400 du gateway par
   `errors` (`extractErrorMessage`), qui affichait « Validation failed » sur **toutes** les routes.
   **Avant le formulaire, décidé le même jour : la carte d'une position dit ce qui la fermerait** — ce qui manquait le
   plus. Deux ronds de 14 px à côté de LONG / SHORT (`perp-summary/components/coverage-pie`), lus dans
   `frontendOpenOrders` de son dex (`perp-summary/position-protection.util.ts`, la règle de couverture du bot recopiée,
   deux écarts écrits en tête du fichier) :
   - **SL** : vide rouge, part orange, plein vert (le pourcentage écrit à côté a été retiré le 2026-11-18) ;
   - **TP** : vide gris (l'absence est un choix, pas une alerte), part ou plein vert ;
   - gris en pointillé quand les ordres n'ont pas pu être lus ;
   - un **robot** sur les paires que le bot gère (profil utilisateur, sa règle `enabled` stricte) : ses ordres n'ont pas
     de `cloid`, mais sur ses paires il tient tous les SL/TP. ⚠️ C'est la configuration, pas la preuve qu'il tourne ;
   - **ⓘ** seulement s'il y a quelque chose à dire, en quelques mots dans une bulle (« SL triggered, still resting »,
     « Trailing waits > 2355 ») ; orange quand la note change la lecture ;
   - dans le bloc déplié, une ligne `SL 1788.6 +1 · TP 2100` : les niveaux les plus proches du prix.

   Le bot ne publie pas son propre verdict : aucune route ne l'expose. Une première version écrivait `PROTECTED` /
   `UNPROTECTED` en toutes lettres, et les explications en phrases : deux lignes de plus par carte, remplacées le même
   soir à la demande de l'utilisateur. **Vu dans le navigateur le 2026-11-17**, en clair et en sombre, à 360 px,
   contrastes calculés (symboles ≥ 4,51:1 en clair, ≥ 6,00:1 en sombre ; seuil 3:1) ; le pire cas (`xyz:BRENTOIL`,
   deux parts, robot, ⓘ) passe sur deux lignes sans déborder — le bloc SL · TP · robot · ⓘ **entier** (`.coverage`,
   insécable), mesuré à x = 16 sur la seconde ligne, au lieu de laisser SL en haut et TP en bas comme d'abord. ⚠️ Le compte n'avait **plus aucune position** ce
   soir-là : la lecture réelle (0 position, 0 ordre, aucune paire au bot) a été vérifiée, mais les ronds ont été vus sur
   des positions **injectées** dans la page, aux formes d'ordres mesurées. **Puis vu sur une vraie position**, le même
   soir à 22:28 : un short `xyz:NVDA` de 0,138, couvert par un trailing posé depuis l'interface officielle (achat
   reduce-only, `Activation immediate, retracement 4%, best 160.13`, `triggerPx` 166.535 = 160,13 × 1,04). La carte
   montre SL plein vert, TP vide gris, et `TS 166.535` dépliée, en clair et en sombre, à 360 px. Reste à voir une vraie
   position couverte par le stop du bot. ⚠️ La page ne lit que les dex **cochés** dans son sélecteur : la position
   n'apparaissait pas tant que `xyz` n'y était pas — ce n'est pas une absence de position, c'est un filtre, et la
   page ne le dit pas. ⚠️ Le sens du seuil d'un **take-profit** (`Price above` pour fermer un long) est
   déduit par symétrie de celui du stop, mesuré : un désaccord ne compte pas (et ne se voit plus que comme un rond
   rouge, depuis le retrait de la bulle).

   **Revu le 2026-11-18, après usage sur le téléphone**, à la demande de l'utilisateur :
   - la carte ne garde que les ronds : ⓘ, sa bulle et la ligne `SL … · TP …` retirés. Le robot n'est plus une icône à
     part : **un rond par source**, avec une pastille posée dessus — robot pour le bot, **escalier** pour le trailing
     natif (choisi parmi six), rien pour un ordre manuel. Le stop du bot et un trailing qui cohabitent font deux ronds
     SL, chacun avec sa part. ⚠️ Profil illisible : les ordres ordinaires se disent manuels (le robot manque, la
     couverture reste juste) ;
   - les badges de côté perdent `OPEN` / `CLOSE` au profit d'un glyphe plein, ▶ ouvre, ■ ferme (`app-side-badge`), et
     **la couleur suit le mot** : `■ SHORT` est rouge, comme le short qu'il ferme. Open Orders, détail, History, Trade
     History, positions ;
   - les toasts d'ordre passent par `OrderToastService` : un seul toast par envoi, une ligne par ordre, vert si tout
     est passé, rouge dès qu'une ligne échoue. Ionic présentait chaque toast au même endroit, le dernier masquant les
     autres ;
   - la page des positions ne lit plus les ordres d'un dex **sans position** (20 de poids par dex coché), et ne relit
     au premier plan qu'une fois par minute. ⚠️ Cette limite n'a tenu qu'à partir du **2026-12-08** : le layout commun
     rechargeait de toute façon à chaque retour. La page le lui interdit maintenant (`reloadOnForeground`).

   **Mesuré dans le navigateur le 2026-11-18**, à 360 px, en clair et en sombre, sur la vraie position `xyz:NVDA` et
   des cas injectés (`xyz:BRENTOIL`, paires du bot) : centres du badge, de son glyphe, des libellés, des ronds et des
   pourcentages alignés au dixième de pixel près (l'encre des capitales Roboto est 0,15 px au-dessus du centre de sa
   boîte) ; pastilles 6,37:1 en clair et 6,00:1 en sombre sur leur fond, qui se détache à 6,26:1 et 8,65:1 du rond
   vert ; un toast de trois lignes fait trois lignes (60 px pour 20 de hauteur de ligne). La vérification avec
   `xyz:BRENTOIL` a trouvé un défaut plus ancien : dans Trade History, le nom **chevauchait** le badge de 12 px.
   L'en-tête passe désormais à la ligne, badge en dessous à droite. ⚠️ Le regroupement des toasts n'est vu qu'en
   test et avec un toast présenté à la main : aucun ordre n'a été posé.

   **Repris le même soir, après un second passage sur le téléphone** : les badges ▶ / ■ mesuraient **21,2 px** contre
   18,02 pour `Limit` ou `ALO`. Le composant passait l'`ion-badge` en `flex`, ce qui annule le rognage global sur les
   capitales (`text-box: trim-both cap alphabetic`, `styles.scss`). Le badge redevient un `ion-badge` ordinaire et le
   glyphe un SVG en ligne, relevé de `0,3555em − 3,5px` (demi-hauteur des capitales Roboto moins demi-glyphe). Mesuré à
   360 px, en clair et en sombre, sur Open Orders, History et la carte de position, pour ▶ et ■, LONG et SHORT :
   18,02 px partout, glyphe à 0,00 px du centre des capitales, texte à 0,03 px du centre du badge, 4 px de chaque côté.
   Dans Open Orders et History, **les badges forment un bloc insécable** (`.order-tags`) qui passe à la ligne entier
   sous un nom long : avec `xyz:BRENTOIL` et `Trailing Stop Market` / `Take Profit Market`, tous à x = 16 sur la
   seconde ligne. Les ronds de protection ne portent plus de pourcentage : la part et la couleur suffisent.

   **Puis, vu sur le téléphone : « tous les textes trop bas de 1 à 2 px, sauf HIP-3 ».** Dans le navigateur de
   développement, le chemin `text-box` est centré (0,01 px, encre mesurée, en Arial comme en Roboto chargé). Le
   **repli** ne l'était pas : réglé sans le savoir sur Arial (Roboto manque au PC de développement), il laissait sur
   Roboto le texte 0,69 px trop bas, 0,29 sur HIP-3 — la même forme que ce qui a été vu, et la première explication
   donnée. **Elle était fausse** : le téléphone (Xperia 1 III, Android 13, Chrome 157, relevé le 2026-11-19) gère
   `text-box` et ne lit pas le repli. Le repli reste corrigé (0,09 et 0,18 px sur Roboto), mais l'écart vu sur
   l'appareil n'est **pas expliqué**. L'utilisateur précise que les badges d'avant ▶ / ■ y étaient bien centrés.
   Plutôt qu'un troisième réglage fin, le glyphe sort du flux du texte (absolu, centré sur la boîte) : la ligne
   d'un badge redevient son seul texte, comme avant ▶ / ■. ⚠️ **Pas encore vu sur le téléphone** : à confirmer
   sur une capture native, mesurée au pixel. Le même jour, les badges gris d'un trailing stop natif (`Trailing`, `Trailing Stop
Market`) prennent l'escalier de la pastille du rond (`app-order-type-badge`), en trois marches à 7 px.

   **Le 2026-11-19** : l'escalier passe à 9 px (un trait fin pesait moins que ▶ et ■ à 7 px) ; un TIF hors de `Gtc` /
   `Alo` / `Ioc` s'affiche tel que l'API l'écrit (`FrontendMarket`, et non plus `FRONTENDMARKET`) ; et l'ouverture
   prend ▲ pour un LONG (un achat) et ▼ pour un SHORT (une vente) au lieu de ▶, la convention des marqueurs d'achat et
   de vente de TradingView et déjà celle des exécutions sur le chart de la watchlist. ■ ferme, inchangé. Écartés : le
   texte de l'API en toutes lettres (`Open Long`, `Close Short`, qui tenait à 360 px sur History, mesuré),
   `BTO` / `STO` / `BTC` / `STC` des options américaines. ⚠️ **Incohérence ouverte** : les marqueurs de stratégie du
   chart (`strategy-markers.util.ts`) disent flèche haute = entrée, flèche basse = sortie, quel que soit le côté ; un
   ▼ y veut dire « sortie », dans un badge « ouvre un short ». Toujours ouverte, **pas prioritaire**. Essayé le
   2026-11-19 puis annulé : ▲ / ▼ pour une entrée dans le sens de l'ordre, ■ pour une sortie, achat sous la bougie
   et vente au-dessus. Sur une stratégie qui se retourne (HMA 9/21), chaque croisement empile un ■ et une flèche,
   et le chart était **trop chargé** en vue dense (1W / 1H, vu à 360 px). Le carré ne peut pas y être allégé :
   lightweight-charts 5.2 le dessine à 0,7 fois la flèche (9 px contre 13), et son option `size` est bornée par
   un minimum de 12 px. Une reprise devra d'abord répondre à cette densité.

   **Revenu en arrière le 2026-11-20** : plus de glyphe, plus d'action. Le badge dit **le côté que l'API écrit**
   (`side`) : B → LONG vert, A → SHORT rouge, BUY / SELL sur un spot, reduce-only compris. Un stop qui ferme un long
   est une vente, donc SHORT, et « Reduce only » dit qu'il ferme ; un remplissage `Close Short` est un achat, donc
   LONG. Ni `CLOSE`, ni le mot de la position fermée : l'utilisateur veut le vrai sens de l'ordre, au plus près de
   l'API. L'incohérence avec les marqueurs de stratégie disparaît avec les glyphes.

   **Sur une paire du bot, le bouton « Trail »** : la cohabitation est mesurée (2026-11-16,
   `nest-trading-bot/docs/known-gaps.md`), mais un trailing plus serré que le stop du bot devance la sortie que le
   backtest a éprouvée. Le formulaire devra le dire.

   **Le formulaire, écrit le 2026-11-19** (`open-orders/trailing-stop-form`) : une ligne « Protect · Trail » sur la
   carte dépliée d'une position (sur la ligne « Close », il fallait 276 px pour 232 à côté du mini-graphique, à 360 px).
   Taille (25 à 100 %), repli en `%` ou en `$` (l'unité écrite à côté du champ), activation facultative, contrôlés à la
   saisie par `planTrailingEntry` sur le marqué et la grille lus dans `metaAndAssetCtxs` du dex (poids 20). L'écran dit
   le stop au départ et sa valeur au déclenchement, liste les trailings déjà posés sur la paire, et sur une paire du bot
   dit si le trailing part plus serré que le stop du bot (`botStopNotice`). Un échec se range en « rien n'est posé »
   (400, ou refus de l'exchange) ou « issue inconnue » (`trailingSendFailure`) : dans le second cas l'écran se
   verrouille et relit les ordres une fois, **jamais de second envoi** (pas de `cloid`). **Vu dans le navigateur** sur
   `xyz:BRENTOIL` à 360 px, en clair et en sombre : refus du mauvais côté à la saisie, aperçu juste (90,103 × 0,9 =
   81,0927), confirmation ouverte puis annulée. **Premier envoi réel le même jour à 16:55**, par l'utilisateur depuis
   l'app : une seule action signée (journal du gateway : actif 110049, vente reduce-only de 0,15, `10.0000%`, sans
   activation), oid 610331573505 ; relu dans Open Orders : `Stop 80.6796 · best 89.644 · 10 %` (89,644 × 0,9), taille
   0,15/0,15, reduce-only. Le chart affichait au même moment `TS 80.6562` (89,618 × 0,9) : l'état de sa lecture
   précédente, en cache — la limite connue, le stop était monté entre-temps. ⚠️ Le cas « issue inconnue » et l'avis du
   stop du bot ne sont vus qu'en test.

4. **Le remplacement**, qui n'est pas une modification : poser le nouveau, puis annuler l'ancien. L'écran dit que le
   suivi repart du prix marqué du moment.

   **Écrit le 2026-11-19, pas encore envoyé en réel** (`open-orders/trailing-stop-replace.util.ts`, et le formulaire
   Trail en mode `replacingOid`). Le point d'entrée est le crayon du détail d'un trailing : actif seulement s'il est
   ouvert, reduce-only et que son état **courant** est lu (`canReplace`). Le crayon relit la position (poids 2) et
   refuse une position fermée ou retournée depuis la pose. Le formulaire reprend la taille et le repli de l'ancien
   (`trailingPrefill` : le pourcentage arrondi à quatre décimales, l'activation seulement s'il attend encore), et
   compare l'ancien stop courant au nouveau stop au départ (`stopChange`) : orange s'il est plus lâche, sans bloquer.
   L'ordre est fixe : **poser, puis annuler** ; après une pose à l'issue inconnue, l'ancien reste. Une annulation qui
   échoue dit « Two trailing stops now protect this position » et propose « Cancel the old one », qui se renvoie sans
   risque ; un ancien qui n'était plus ouvert se dit (`gone`). **Vu dans le navigateur** à 360 px, en clair et en sombre
   (orange 5,43:1 et 8,68:1, rouge 6,20:1 et 6,11:1), avec l'état mesuré du trailing BRENTOIL **injecté dans la page** :
   ce trailing n'était plus ouvert au moment de la vérification. Rien n'a été envoyé, et les écritures vers le gateway
   étaient bloquées. L'état « deux trailings » a été posé à la main dans le composant, pour voir sa mise en page.
   **Premier remplacement réel le même jour à 17:35**, par l'utilisateur depuis le détail du trailing 10 %
   (oid 610366939959) : le 7 % posé (oid 610375977814), puis l'ancien annulé, réponse `statuses: ["success"]`. Une seule
   pose, une seule annulation. **Mais la page de détail relisait ensuite l'ancien oid**, et `orderStatus` répondait
   encore `open`, avec l'état de la pose, alors que `frontendOpenOrders` ne le listait déjà plus. L'écran disait
   « Status open » et « Not in the open orders list ». Relu à 17:36:55 : `canceled`, horodaté 17:35:07. **Corrigé le
   même jour** : le formulaire rend `{ kind: 'replaced' }`, et le détail revient à la liste (`afterTrailingForm`). La
   réponse de l'annulation fait foi, et la liste lit `frontendOpenOrders`. **Vu en réel le même jour à 18:36**, sur un
   second remplacement (7 % → 5 %) :
   - l'écran annonçait `85.6244` au départ (90,131 × 0,95), contre `84.1715` pour l'ancien (90,507 × 0,93), « tighter » ;
   - une pose (oid 610455230013), puis l'annulation de 610375977814 (`success`), et le toast « Replaced » ;
   - le détail est revenu à la liste **sans relire l'ancien oid** (aucun `GET` après l'annulation) ;
   - la liste ne montrait que le nouveau trailing, `Stop 85.6558 · best 90.164 · 5 %` : `frontendOpenOrders` le listait
     dès le retour, et il avait déjà suivi un nouveau plus haut.

   **Vu en réel avant ce remplacement** : passé par le bouton Trail de la carte en pensant remplacer, l'utilisateur a
   ajouté un second trailing (8 %). Le formulaire ne proposait le remplacement que depuis le détail.

   **Fait le 2026-11-19 au soir, pas encore envoyé en réel** : cumuler des trailings reste voulu (sortie en paliers,
   comme les `strategy.exit` multiples de TradingView avec `qty_percent` ; le trailing de Freqtrade porte sur toute la
   position). Le formulaire dit donc ce que les trailings couvrent :
   - **la couverture** (`trailing-stop-coverage.util.ts`) : « Trailing stops cover 0.1 of 0.15 (67 %) · 0.05 left.
     With this one: … », en orange au-delà de 100 %, sans bloquer. Les tailles s'additionnent en unités de la grille,
     et l'ancien est exclu en remplacement ;
   - **« Rest »** à côté de 25/50/75/100 % : la part sans trailing. C'est la taille par défaut d'une pose quand
     d'autres trailings couvrent déjà une part ;
   - **« Replace » sur chaque trailing listé** : le formulaire passe en remplacement de celui-là, pré-rempli.
     « Add a new one instead » ramène à une pose simple.

   Vérifié dans le navigateur, sur la position réelle `xyz:BRENTOIL` (puis un second trailing injecté), à 360 px, en
   clair et en sombre (contrastes ≥ 6:1), sans rien envoyer. ⚠️ Ce qu'un trailing plus grand que la position
   **restante** fait à son déclenchement n'est pas mesuré.

   **Deux paliers posés en réel, le 2026-11-19 à 23:15** : la position portée à 0,3, le 5 % existant (0,15, oid 610455230013) couvrait 50 %. Le formulaire présélectionnait **Rest = 0.15** et annonçait « With this one: 0.3
   (100 %) » sans orange. Une seule pose dans le journal du gateway (8 %, oid 610708645016). Relu ensuite : deux
   trailings, chacun avec son plus haut (90,281 et 90,129), et une couverture de 0,3 sur 0,3. ⚠️ Reste à voir le
   déclenchement d'un palier : l'autre doit rester ouvert pour la moitié restante.

   **Un stop-loss ordinaire se remplace aussi par un trailing, depuis le formulaire Trail (2026-11-19).**
   L'interface d'Hyperliquid n'attache pas de trailing à un ordre d'entrée (sa case TP/SL n'en propose
   pas) : elle le pose pour lui-même, dans « Pro ». On reste cohérent avec elle : rien dans New Order, et
   c'est le formulaire Trail qui permet de passer du stop fixe au stop suiveur.
   - la liste devient « Stops on … » : les SL et TP ordinaires de la position (`ordinaryProtections`, la
     même règle que la couverture de la carte), puis les trailings ;
   - **Replace sur un SL** : on pose le trailing, puis on annule ce SL, par le même circuit que le
     remplacement d'un trailing. La taille du SL est reprise, et `stopChange` compare son seuil fixe au
     départ du trailing ;
   - **jamais sur un TP**, ni sur une paire du bot (`botManaged !== false`) : le trailing s'ajoute au stop du
     bot, jamais à sa place.

   Vérifié dans le navigateur avec un SL et un TP **injectés** dans la page (le compte n'en a pas), à
   360 px, en clair et en sombre, sans rien envoyer. Le refus sur une paire
   du bot n'a pas été vu à l'écran (le compte n'en a pas) : il repose sur `replaceable` et sur la garde de
   `replaceOne`.

   **Envoyé en réel le 2026-11-20 à 00:09** : SL `Stop Market` 0,3 « Price below 83 » (oid 610732237592) remplacé
   par un trailing 5 % de 0,3. Le formulaire annonçait le départ à 85,5874 (marqué 90,092), « tighter ». Une
   seule pose dans le journal du gateway (oid 610736354584), annulation `success`. Relu ensuite : plus de SL,
   trois trailings, le nouveau à 85,5713 (le marqué avait reculé entre la saisie et la pose : 85,5713 / 0,95 =
   90,075). Un `POST /orders/trailing-stop` en **401** « User token missing » précède la pose réussie : la session avait expiré, l'utilisateur s'est reconnecté et a refait le formulaire. Rejeté par le gateway avant toute signature (`trailingSendFailure` le classe `nothing-placed`, l'intercepteur déconnecte sans rejouer).

   ⚠️ **Pas encore vu en réel** : une annulation refusée. Et le texte reconnu pour `gone` (« Order was never placed,
   already canceled, or filled. ») vient de la doc, pas d'une mesure.

⚠️ **Mesuré le 2026-11-17, à reporter dans la pose (3)** : l'exchange **accepte** une activation du mauvais côté (une vente
activée sous le marqué) et la suit tout de suite, sans rien dire. Le client officiel refuse cette saisie ; le gateway aussi
depuis le même jour (400), l'app devra le dire dès la saisie. Et un 400 du gateway arrive sans son code (`"message":"Validation failed"`, le texte dans
`errors`) : l'écran doit lire `errors`. Détail : `nest-hyperliquid-gateway/docs/trailing-stop.md`.

⚠️ **Pas mesuré** : l'activation et le déclenchement d'un trailing, un achat, un dex HIP-3.
**Vu le 2026-11-17 au soir** : un trailing natif **existe sur un dex HIP-3**. Un achat reduce-only sur `xyz:NVDA`, posé
depuis l'interface officielle, se lit dans `frontendOpenOrders` du dex `xyz` sous la même forme qu'au dex principal
(`limitPx` 183.18 ≈ stop × 1,1). **La pose y est mesurée le 2026-11-19** (`xyz:BRENTOIL`, S7 de
`nest-trading-bot/docs/hyperliquid/live-check.md`) : le gateway l'accepte depuis `d7f8273` et lit le marqué du contrôle
d'activation sur le dex de la paire ; l'exchange a accepté notre signature pour l'actif 110049, le trailing a suivi
(stop = best × 0,9) et s'est annulé par la route ordinaire. `planTrailingEntry` accepte HIP-3 depuis le même jour.
Non mesurés sur HIP-3 : une activation atteinte, un déclenchement, un achat.

---

# Limites acceptées

Connues, mesurées, et laissées telles quelles parce que les corriger coûterait plus que ce
qu'elles gênent.

**La bande de positions se tasse quand trois panneaux coexistent** (~45 px). Les panneaux
se partagent une hauteur totale fixe, et cette hauteur ne vient pas du CSS qu'on croit —
voir [watchlist/chart-overlays.md](watchlist/chart-overlays.md#les-hauteurs-sont-des-facteurs-pas-des-pixels).
La corriger vraiment veut dire changer la façon dont le chart est dimensionné.

**Le placement d'une expression ne se surcharge pas à la main.** L'heuristique vient du
catalogue et se trompe rarement ; ce que ce build ne reconnaît pas obtient son propre
panneau. Un réglage par expression serait l'échappatoire, s'il manque un jour.

---

# Risques identifiés

Ce qui n'a pas pu être vérifié est écrit plutôt que laissé dormir. Chaque `⚠️` des docs
désigne un risque et l'endroit où chercher s'il se manifeste.

## Les écrans face aux règles d'écran — cinq écarts corrigés (2026-12-31)

Les règles : [conventions.md](conventions.md#un-écran-se-comprend-sans-quon-lexplique).

Les trois écarts relevés le 2026-12-30 sont corrigés : le bouton d'envoi dit pourquoi il est bloqué, « Reduce only »
n'a plus de protections, et « + Latent », « + TP », « + SL » font 48 px, comme les boutons du formulaire d'ordre
([market-orders.md](market-orders.md#pourquoi-un-ordre-est-bloqué)).

⚠️ L'app n'a pas été relue écran par écran : d'autres boutons font sans doute moins de 48 px. À reprendre quand on touche
à l'écran.

Un quatrième l'est aussi : la fermeture, le trailing stop et l'ajout d'une protection bloquaient leur bouton sans un mot
quand un champ était vide ([market-orders.md](market-orders.md#pourquoi-un-ordre-est-bloqué)). Vu dans l'app
connectée à 360 px, avec des positions factices pour les deux premières ; pas encore sur le téléphone.

Le cinquième touchait à l'argent : sur Bot Strategies, un enregistrement raté ne se disait que par un toast de 5
secondes. Une paire qu'on croit désactivée est une paire que le bot trade encore. L'échec reste maintenant en rouge sur la
carte de la paire, sous le rang de l'exchange, ou en haut de la page pour une paire qui n'a pas pu s'ajouter
(`bot-strategies/domain/save-failure.util.ts`) :

- il part quand le compte prend une demande de la même sorte, ou quand il est déjà dans l'état demandé. Changer d'écran
  par le menu ne l'efface pas ; fermer ou recharger l'app, si ;
- **une coupure n'est pas un refus.** Le toast affirmait « The account still holds the previous state » même sans réponse,
  alors que l'écriture a pu passer. L'écran dit « No confirmation that… », et la relecture suivante tranche ;
- **« Try again » renvoie la même demande**, l'éditeur étant déjà fermé quand l'échec arrive. Si l'écriture était passée,
  le compte rend notre propre contenu, et c'est un succès, sans question. Une paire coupée depuis ne se rallume pas parce
  qu'on renvoie sa stratégie (`rebasedWrite`). Tout autre changement survenu entre-temps passe par la question habituelle.

Trouvé en le vérifiant : **la page, et la fiche d'une paire, ne s'affichaient plus quand Hyperliquid ne répondait pas.**
`value()` d'une `resource` en échec lève une exception, et le gabarit avec. Les deux passent par `hasValue()`, comme
`hyperliquid-cache.service.ts` ; les marchés restent alors non vérifiés, sans rien accuser.

Vu à 360 px dans les deux thèmes : les messages dans l'app connectée, écritures bloquées ; « Try again » avec un faux
compte dans la page. Pas sur le téléphone, ni après une vraie coupure. Reste sur cet écran : « Save to library » dit encore
ses échecs par un toast. Rien n'y change ce que le bot exécute.

Reste un cas voisin, noté dans [market-orders.md](market-orders.md#aucune-protection-avec--reduce-only-) : un ordre sans
« Reduce only » qui réduit une position, avec un stop attaché.

## Les écrans qui n'ont pas encore `app-notice` (2026-12-31)

Les messages importants ont une seule forme ([conventions.md](conventions.md#un-message-important-a-une-seule-forme)).
L'ont prise : le formulaire d'ordre, la fermeture, la confirmation au marché, le trailing stop, la protection, la fiche
d'une paire, la page Bot Strategies, le conflit d'un chart, les notes du rapport de backtest et l'explication d'un trade.

La première liste de cette section ne citait que ceux-là : elle ne relevait que quelques noms de classe. Restent, relevés
dans les gabarits et les feuilles de style :

- **les ordres ouverts** : dans `open-order-detail`, l'ordre introuvable (`order-not-found`), la modification refusée
  (`edit-refusal`), le déclencheur illisible et l'ordre déclenché resté bloqué (`stuck-triggered`) ;
- **l'éditeur de stratégie** : `strategy-builder-modal` (`.sheet-problem` et les autres textes en couleur, dont un cadre
  rouge et une barre jaune), `strategy-import-modal`, `order-editor` (`.hint--error`), `anchor-editor-modal`,
  `operand-editor-modal` et `expression-picker-modal` (`ion-note`) ;
- **la bibliothèque** : `strategies.page` (`.sync-problem`) et `marketplace-tab` (`.failed`) ;
- **le chart** : `watchlist-detail` (`.strip-note`) et la liste « What the simulation ran into » du
  rapport de backtest ;
- **les sélecteurs** : `market-picker-modal` et `indicator-picker` (jaune de base, 1,59:1 en clair), `dex-selector` ;
- **le reste** : `refreshable-layout` (`.stale-bar`, `.icon-note`, donc toutes les pages de liste), `agent-wallet`,
  `wallet-form` (`.error-message`).

Les notes sous un champ (configuration des URL, connexion, fiche d'une paire) et les raisons portées par une ligne
(`strategy-side`, `open-orders`, `watchlist-card`) restent du simple texte : c'est la règle.

⚠️ La bordure jaune ne tient 3:1 que de peu en clair, sur le fond de page (3,14) : la remesurer sur une carte grise. Aucun
des écrans convertis n'en pose une ailleurs que sur ce fond.

`agent-expiry-notice` et le bandeau de version gardent leur forme : ce sont des rappels qui accompagnent tout l'écran, pas
un message sur ce qu'on est en train de faire. Une ligne discrète pour le premier a été choisie le 2026-11-05.

## La ligne de backtest sous le chart : deux chiffres à ne pas lire tels quels (2026-12-31)

Mesuré les 2026-12-25 et 31 sur `/analysis`, croisement HMA 9/21, `BTC` et `xyz:BRENTOIL`. ⚠️ Pas corrigé ; dans
l'ordre proposé :

1. **La période annoncée peut ne pas être celle qui est mesurée.** Hyperliquid ne rend que 5 000 bougies : en 3M/15m, le
   rapport dit commencer le 2 octobre, et ses données le 9 novembre. L'achat-conservation de `xyz:BRENTOIL` s'y lit
   −3,67 % en 15m et −12,57 % en 4H, sous la même période. Touchés, par le calcul : 1W/1m, 1M/5m, 3M/15m, 6M/30m, 1Y/1H,
   et tout intervalle plus fin. Le bot sait déjà le voir (`candleCoverage`, `pair-review-inputs.ts`), mais `/analysis` ne
   s'en sert pas. Demande une version des types partagés : le rapport doit dire d'où il part vraiment.
2. **« vs hold » compare des trades fermés à un cours valorisé jusqu'à la dernière bougie.** L'écart est le résultat de la
   position ouverte, dans un sens ou dans l'autre : `BTC` 1W/1D affiche 0,00 % pour −2,50 % avec elle, 3M/15m −34,29 %
   pour −30,73 %. `equity.at(-1).total` porte le chiffre comparable. La ligne devrait aussi dire son intervalle, ses
   dates et son nombre de bougies : une paire en 4H s'ouvre sur 1W, donc sur 43 bougies.

## Le navigateur peut envoyer un ordre deux fois — corrigé (2026-12-08)

L'app et le gateway ne relancent jamais un ordre. **Chromium, si** : quand une connexion déjà utilisée se ferme avant le
premier octet de réponse, il renvoie la requête, `POST` compris, et l'app n'en voit qu'une. Découvert en perdant exprès la
réponse d'une publication, puis mesuré sur un serveur local qui compte (Chrome 156, `XMLHttpRequest` comme `HttpClient`,
HTTP/1.1) :

| La connexion est…                               | `POST` reçus, sur 3 essais |
| ----------------------------------------------- | -------------------------- |
| fermée ou réinitialisée aussitôt, sans réponse  | 2 à chaque fois            |
| fermée ou réinitialisée après 3 s, sans réponse | 2 à chaque fois            |
| fermée après le début de la réponse             | 1                          |
| gardée, avec un `502` pour réponse              | 1                          |

Le pré-contrôle CORS passe d'abord sur la même connexion : elle est donc toujours « déjà utilisée ». Pour un ordre, le
gateway en signait deux, rien ne les distinguant : une ouverture aurait été doublée, un trailing stop aussi. La publication
et l'import y échappent, le compte reconnaissant un rejeu. **Node ne renvoie pas** : 0 sur 60, `fetch` natif et
`node-fetch` ; ni le bot vers le gateway, ni le gateway vers Hyperliquid ne sont concernés.

⚠️ Non mesuré : la WebView du téléphone, HTTPS et HTTP/2 à travers le serveur de production, un passage du Wi-Fi à la 4G.

**La correction** : `HyperliquidGatewayService` joint un numéro neuf à chaque envoi (`Idempotency-Key`), et le gateway
(`SendOnceInterceptor`) rend au second exemplaire la réponse du premier, attendue si l'ordre est encore en cours.

**Le numéro est facultatif et ne fait jamais refuser un ordre.** Un premier plan le rendait obligatoire, pour le bot aussi ;
l'utilisateur l'a écarté à raison : un ancien APK n'aurait plus pu fermer une position, un oubli dans le bot aurait fait
refuser un stop. Sans numéro, rien ne change ; un numéro réutilisé pour un autre ordre le laisse passer.

Éprouvé le même jour depuis le vrai formulaire, connexion coupée exprès, devant un gateway dont la signature était remplacée
par un compteur (3 essais par cas) : coupé après l'ordre ou pendant, 2 ordres sans numéro, **1 avec**, et l'app reçoit le
bon oid ; le même ordre envoyé deux fois exprès en pose bien 2.

⚠️ En mémoire du gateway, une heure : un redémarrage entre les deux exemplaires l'oublie. Et réessayer soi-même après un
« état inconnu » reste un nouvel ordre ; la relecture de la position est là pour ça.

## Une lecture qui échoue se lisait comme une liste vide — corrigé (2026-12-08)

`RefreshableLayoutComponent` affichait son message « vide » dès que rien n'avait été lu, échec compris. Vu sur Trade
History, API injoignable : un toast de 3 secondes, puis « No fills found for this period » et un PnL de 0.00. Même code,
donc même défaut sur Open Orders, Perp Summary, Balances, History et Bot Strategies.

L'échec reste maintenant à l'écran, avec sa raison et « Retry », sans toast :

- **un chargement raté remplace le contenu.** La page a pu changer de question (période, dex, ordre qui vient de partir) :
  l'ancienne liste y répondrait de travers ;
- **un tirer-pour-rafraîchir raté garde la liste**, sous un bandeau fixe : « Could not refresh. This was read at 12:47. » ;
- **un total ou un compte placé dans les filtres attend une réponse** (`hasAnswer`) : « — », et non « 0.00 » ni « All (0) » ;
- **le sélecteur de dex** restait en squelette pour toujours après une coupure : il le dit, et se relit d'un toucher.

Le chart et l'onglet Marketplace n'ont pas changé : ils disaient déjà leurs échecs. Essayé dans le navigateur à 360 px, les
lectures d'Hyperliquid coupées puis rétablies ; contrastes de 5,24:1 au plus bas en clair, 6,11:1 en sombre.

⚠️ Un retour dans l'app sans réseau retire donc la liste affichée avant, jusqu'à « Retry ». C'est voulu : des positions
périmées se liraient comme actuelles.

## Le bot décide sur une bougie qui n'est pas close

**⚠️ Ouvert.** Le plus sérieux des risques connus, parce qu'il touchera l'argent réel et
non l'affichage — aucune stratégie n'est activée aujourd'hui, c'est ce qui laisse le temps
de le traiter proprement.

**Mesuré** (2026-09-17) : Hyperliquid renvoie la bougie en cours comme dernière bougie, et
ni le gateway ni le bot ne l'écartent — la dernière bougie 1h de `/analysis` était ouverte
depuis 28 minutes.

Le cron évalue chaque paire 3 à 4 fois par bougie (toutes les 5 min pour une paire 15m,
15 min pour 1h, 1 h pour 4h, 6 h pour 1D), presque toujours en cours de bougie. Le bot
n'entre que sur un signal posé sur la **dernière** bougie (`start`), et sort aussi quand le
rejeu des 500 dernières bougies ne le voit plus en position (`!shouldBeActive`).

**Mesuré ensuite par rejeu** (nest-trading-bot, `docs/trading/forming-candle-replay.md` :
BTC, ETH, SOL ; 3,5 jours en 15m, 17 jours en 1h ; trois stratégies de natures
différentes) :

- **des faux départs systématiques** — d'un cinquième à la moitié des trades du live
  n'existent pas en bougies closes, et jusqu'à plus de la moitié se referment en moins d'une
  bougie : des frais pour un signal que la bougie close n'a jamais porté ;
- **des entrées manquées** — jusqu'à un tiers, voire deux tiers, des entrées confirmées à la
  clôture, quand la nouvelle bougie existe déjà au passage de la frontière ;
- **une frontière qui se joue à une ou deux secondes** — sondé à 12:30:00, le gateway rend
  encore la bougie close jusqu'à ~+1 s, la nouvelle entre +1,9 et +2,8 s selon le coin ; et
  la bougie close gagnait encore des trades après 12:30 : **une bougie n'est pas
  définitive à l'instant de sa clôture**. Mesuré à nouveau le 2026-09-21 sur quatre
  frontières : elle a bougé **jusqu'à 4-6 s** après la clôture, son close compris, puis
  plus rien jusqu'à +20 s. Le délai varie d'une mesure à l'autre ; la phase B décidera à
  +30 s, soit une marge de 5 sur le pire cas vu.

Conséquence : le live n'exécute pas la stratégie que le chart backteste. La norme du métier
est de ne décider que sur des bougies closes (Freqtrade n'expose jamais la bougie en cours ;
TradingView appelle le contraire _repainting_) et de confier le risque en cours de bougie
aux ordres posés sur l'exchange. **Corrigé côté bot le 2026-09-22** (phase B) : il décide
sur la bougie close, 30 s après la frontière, et entre au plus une fois par bougie. Reste
l'étape 3, le prix simulé du backtest — voir
[prochaines étapes](#rendre-la-simulation-digne-de-confiance).

Le chart dit qu'un signal sur la bougie en cours est provisoire
(`watchlist/utils/forming-candle.util.ts`) ; le bot, désormais, l'ignore.

## Le `summary` du bot ne décrivait pas la fenêtre affichée

**Fermé** par l'étape B : le `summary` n'existe plus, remplacé par un rapport calculé par
le bot sur la fenêtre demandée. Le constat, gardé pour mémoire : il couvrait **toute** la
fenêtre calculée, amorçage compris. Mesuré sur BTC 1h, 72 h, `close > EMA(50)` : 148 bougies dont
76 d'amorçage, 3 signaux sur 8 hors de l'écran, un bilan de −0,84 % sur 4 trades quand les
sorties visibles à l'écran totalisent −0,12 %. Il additionne aussi long et short, y compris quand les deux se chevauchent.

Le prix d'exécution simulé (clôture de la bougie du signal) reste, lui, l'affaire de
l'étape 3 ; le rapport le suivra sans changement, puisqu'il lit les prix des signaux.

## Le champ `label` des protections : retiré, son origine inconnue

**Arbitré le 2026-09-26.** Mesuré sur le compte de développement : les quatre entrées
protectrices de `vntl:ROBOT` portaient un `label: ''` qui n'existe dans aucun type partagé.
Cherché sans succès dans les cinq dépôts **et** dans `nest-mongo-user`, qui stocke
`tradingSettings` en `Record<string, any>` sans schéma par champ : aucun lecteur, nulle
part. Un vestige d'un build précédent.

Il est retiré **nommément** (`RETIRED_ENTRY_FIELDS` dans
`bot-strategies/domain/protective-entry-form.util.ts`), et pas par omission. La nuance
porte tout le reste : ce qui est inconnu se transporte, ce qui est retiré se décide. Une
liste blanche « on ne garde que ce qu'on connaît » rendrait exactement le défaut que cette
passe vient de réparer, et deux tests la refusent — dont un sur le `distance` que l'étape
suivante va introduire, précisément le champ qu'un mobile en retard rognerait.

La suppression est **paresseuse** : elle a lieu quand la modale d'une paire est ouverte
puis enregistrée, pas avant. Aucune migration ne balaie les documents.

**⚠️ Ce qui reste ouvert** : d'où venait ce champ, et s'il existe d'autres vestiges du même
genre ailleurs dans le document utilisateur. Rien n'a cherché hors des entrées protectrices.

## Le formulaire d'ordre disparaissait quand `activeAssetData` échouait

**✅ Corrigé le 2026-10-16** — découvert en réparant le « NaN » du champ de prix
(`open-orders/open-form/active-asset.util.ts`), reproduit, puis traité avec la décision
« bloquer l'envoi ».

**Ce qui était mesuré.** On fait échouer l'appel `activeAssetData` de l'API publique après
avoir choisi un actif : la modale « New Order » passait du formulaire complet (sens, sélecteur
d'actif, bouton PLACE) à **« New Order / No data found »**. Aucun toast ; la seule trace était
`loadActiveAssetData error … status: 0` dans la console. Et le prix de l'actif **précédent**
restait en mémoire (le prix de BTC sous un ETH choisi). La cause : l'échec était rendu par
`null`, que `RefreshableLayout` lit comme « vide ».

**Ce qui est fait.**

- L'échec rend un **marqueur typé et gelé**, `ACTIVE_ASSET_UNAVAILABLE`, comme « aucun actif
  choisi » rend `NO_ASSET_SELECTED`. Le layout reçoit un objet non nul : le formulaire reste
  affiché.
- Un **bandeau** dit pourquoi, avec un bouton **Retry** (le même appel que le changement
  d'actif). Le prix et le levier passent à `null` — jamais le prix de l'actif précédent — et
  sont aussi remis à zéro à chaque changement d'actif.
- **L'envoi est bloqué** tant que le prix manque, par le bouton **et** par `submit()` lui-même.
  Pourquoi : sans prix, `isPriceInvalid` rend `false`, et le garde-fou « un achat limite ne
  passe pas au-dessus du marché » cesse de s'exercer ; un ordre ainsi placé s'exécuterait
  aussitôt comme taker. C'est l'option qui échoue bruyamment et tôt.
- Un prix **illisible** (`markPx` qui n'est pas un décimal strictement positif) compte comme
  indisponible : même conséquence.

**Mesuré après correction**, dans le navigateur, avec une vraie session : appel en échec →
formulaire visible, bandeau, Retry, bouton désactivé alors que les champs sont valides (donc
c'est bien l'absence de prix qui bloque), prix `null`, `submit()` refusé avec le message ;
après Retry → état `ok`, prix de l'actif, bandeau parti, bouton actif.

**⚠️ Le spot, découvert en chemin — et pas un détail.** `activeAssetData` est une requête de
**perps** : l'API répond **500** pour `PURR/USDC` (mesuré sur cet actif seulement). Le spot
était donc déjà inutilisable depuis ce formulaire, avec exactement le même « No data found »,
et chaque choix d'actif spot envoyait une requête qui échouait à coup sûr. Désormais aucune
requête n'est envoyée pour un actif spot, un bandeau dit « the price check is not available
for spot markets yet », et l'envoi est bloqué. **Ce n'est pas une régression, mais ce n'est
pas non plus une réparation : passer un ordre spot depuis ce formulaire reste impossible.**
Il manque une source de prix pour le spot (méta spot, ou mids), à décider. Le spot n'a été
mesuré que sur `PURR/USDC`.

**Pas couvert par un test automatisé** : le câblage du composant (`isFormInvalid`, le garde de
`submit()`, le bandeau). Les décisions sont dans des fonctions pures testées (40 tests, neuf
mutations tuées) ; le câblage n'a été vérifié que dans le navigateur.

## Le bouton « + » disparaissait avec la liste vide

**✅ Corrigé le 2026-10-16.** Signalé par l'utilisateur : plus de bouton « + » sur
« Open Orders ».

**Mesuré.** Sans ordre ouvert, `RefreshableLayout` est dans l'état vide (`isEmpty()` vrai) et
n'affiche **que** le message « No open order found » : son contenu projeté — dont le
`<ion-fab>` posé par la page — n'était pas rendu. Le bouton n'existait donc pas dans le DOM, et
sans lui on ne pouvait créer aucun ordre depuis cette page. Rien n'était cassé par un changement
récent : le commutateur vide / contenu du layout date du 2026-03-27, le bouton a été ajouté dans
ce contenu le 2026-06-26, et il n'a été visible que tant qu'il y avait au moins un ordre.

**Les traces d'un défaut déjà rencontré.** `strategies` et `watchlist` posent leur bouton
**à côté** du layout plutôt que dedans : un contournement du même piège, jamais écrit.

**Ce qui est fait.** Le layout a un emplacement `<ng-content select="ion-fab" />` **toujours
rendu**, hors des blocs vide / contenu. Une page n'a rien à changer : son `<ion-fab>` y est
projeté tout seul. Mesuré avec la liste vide : le bouton est dans le DOM (56 × 56 px, dans la
fenêtre), et un clic ouvre bien le formulaire d'ordre. « Bot Strategies », la seule autre page à
poser son bouton dans le layout, n'est pas touchée (sa donnée n'est pas une liste).

**⚠️ Pas vérifié.** Le cas avec au moins un ordre ouvert — aucun n'existe sur le compte de
développement, et en placer un n'est pas un test acceptable. Le contenu projeté par défaut n'a
pas changé, seul l'emplacement du bouton, mais ce n'est pas mesuré. `strategies` et `watchlist`
n'ont pas été ramenés dans le layout : ils fonctionnent, et le faire serait un changement sans
gain visible.

## Modifier un ordre déclencheur remplaçait son prix limite

**✅ Corrigé le 2026-10-16.** Trouvé en examinant si la réécriture du prix limite à la bascule
Market/Limit était voulue.

**Mesuré.** L'effet qui dérive le prix limite du déclencheur (déclencheur ± 0,1 %) n'avait **pas
de garde `isModify()`**, contrairement à l'effet voisin. Formulaire ouvert en modification sur
trois ordres factices (rien n'a été envoyé) : un _Stop Limit_ et un _Stop Market_ de limite
80000 et de déclencheur 81000 affichaient **81081** dès l'ouverture, avant tout geste de
l'utilisateur ; un ordre limite simple restait intact. Un « Update order » aurait donc envoyé un
autre prix limite que celui de l'ordre, sans avertissement.

**Ce qui est fait.** Le **déclencheur est l'ancre** : c'est la décision (« à ce prix, j'agis »),
le limite n'est que le pire prix accepté. La décision est une fonction pure testée,
`limitFromTrigger` (`open-orders/open-form/order-limit.util.ts`) :

| Ordre déclencheur  | Écart du limite avec le déclencheur | Pourquoi                                              |
| ------------------ | ----------------------------------- | ----------------------------------------------------- |
| au marché          | **10 %**                            | la borne que l'exchange applique lui-même (mesuré)    |
| Stop Loss limite   | **5 %**                             | doit sortir ; en deçà de la liquidation à fort levier |
| Take Profit limite | **1,5 %**                           | garde le prix visé ; exemples officiels 1,7 et 2,2 %  |

Sous le déclencheur pour une vente, au-dessus pour un achat, dans tous les cas. Ces trois valeurs
sont, pour un déclencheur **limite**, des **choix** (validés le 2026-10-16), sources et
raisonnement dans l'en-tête de `limit-spread.util.ts` ; l'ancien écart unique de 0,1 % était dix
fois plus serré que l'exemple de Freqtrade. **Pour un déclencheur au marché, le 10 % n'est pas un
choix** : c'est la borne que l'exchange recalcule lui-même et dont il ignore le `p` envoyé (mesuré le
2026-10-18, voir « À éprouver en réel », point 1), arrondie comme lui par `marketTriggerBound`. Le
formulaire **dit**, sous le champ limite et sur deux lignes (« −5,00 % from trigger » puis
« default for Stop Loss », « edited », « exchange bound » ou « as placed »), d'où vient le limite. Sur une seule ligne le texte était tronqué à 360 px ; une marge de 10 px sous la dernière
ligne l'empêche de toucher la valeur (le libellé empilé d'Ionic est réduit à 75 %).

Règles de cohérence, toutes mesurées dans le navigateur le 2026-10-16 :

- **Une valeur saisie fait autorité.** Un limite saisi à la main n'est plus réécrit ni par le sens,
  ni par TP/SL, ni par le déclencheur ; vider le champ rend la main au prix dérivé. Au marché
  il n'y a pas de saisie : le champ est désactivé et le limite est la borne de glissement
  (c'est ce qui tranche l'ancienne question de la bascule « Market trigger »).
- **Le déclencheur n'est jamais réécrit** par un changement de sens (il l'était depuis le limite :
  81000 devenait 80838) ; c'est le limite qui se recalcule.
- **On ne pré-remplit que ce qui a une valeur sûre.** Un ordre limite reçoit le prix du marché
  (une fois par actif). Un ordre déclencheur ne reçoit **rien** : son côté du marché dépend de
  TP/SL et du sens, un pourcentage de départ serait inventé, et un déclencheur au prix exact du
  marché se déclenche tout de suite ou est refusé. Le marché reste affiché en repère. Passer de
  limite à déclencheur (ou l'inverse) **vide les deux champs** : le prix saisi pour l'un n'a pas de
  sens pour l'autre.
- **En modification**, l'ordre est montré tel qu'il est : son limite réel tant que le déclencheur,
  le type et TP/SL sont ceux de l'ordre — y compris quand on **remet** le déclencheur à sa valeur
  d'origine après l'avoir changé. Dès qu'ils changent, le limite suit.
- **Un prix manquant bloque l'envoi.** Avec une taille valable, un limite ou un déclencheur vide
  laissait le bouton actif et partait avec `limitPx: "NaN"` (`roundPrice(NaN)` rendait alors la
  chaîne `"NaN"`, truthy) ; c'est le serveur qui refusait. Depuis,
  l'app le bloque avant (`blockedReason`).

**Deux régressions attrapées avant de committer.** Le premier garde de modification coupait _tout_
recalcul, y compris le suivi du limite quand on change le déclencheur (mesuré : il restait à 80000
après un déclencheur à 82000). Le deuxième ne rendait pas le limite d'origine quand le
déclencheur revenait à sa valeur (2327,5 au lieu de 2300). Chacune a son test et sa mutation.

**La modale « Add protective order » avait un écart fixe de 0,1 %** entre le déclencheur et le
limite de l'ordre de clôture, quel que soit le type et même avec « Market execution » coché
(`buildProtectiveOrderDetails`, `TRIGGER_EXEC_OFFSET`). Relevé le 2026-10-18 en relisant ce que
j'avais affirmé du mobile : « le formulaire envoie déjà 10 % au marché » n'était vrai que du
formulaire principal. **Ce que cela coûtait dépend du type** : au marché, rien — l'exchange ignore
`p` (point 1) ; en exécution **limite**, un plancher trop serré, le cas que la doc officielle donne
pour rester en attente dans un gap. La première version de cette note disait que 0,1 % exposait un
SL au marché à ne pas s'exécuter : **c'était faux**, l'historique du compte le réfutait déjà.
Corrigé : au marché la modale envoie la borne de l'exchange (`marketTriggerBound`), en exécution
limite 5 % (SL) ou 1,5 % (TP). Les écarts vivent dans `core/utils/limit-spread.util.ts`, partagés
par les deux chemins. Mesuré par les tests (`protective-order.utils.spec.ts`), **pas dans le
navigateur ni sur l'exchange** : la modale n'affiche pas le limite, l'ordre n'est construit qu'à
l'envoi, et les ordres réels du 2026-10-18 ont tous été posés par le formulaire principal, pas par
cette modale.

**Le formulaire avertit d'un Stop Loss limite au limite trop serré** (`isStopLimitTight`,
`stopLimitWarning`) : sous **1 %** du déclencheur, le texte « Limit is only 0.00% from the trigger:
this stop may trigger without filling and leave the position open » apparaît sous « Market trigger ».
Un **avertissement, pas un blocage** : le cas est légitime à tester, et c'est ainsi qu'il a été
mesuré. Décidé le 2026-10-18 après le Stop Limit ETH resté 826 s au carnet (point 1 de « À éprouver
en réel »). Le seuil de 1 % est un **choix large**, pas une mesure : un cas, un seul. Pas de
message pour un Take Profit limite (un plancher serré garde le prix visé et ne laisse pas la
position sans protection), ni pour un déclencheur au marché (l'exchange ignore `p`), ni pour un
limite du mauvais côté (déjà bloqué). Couvert par des tests et des mutations, et **mesuré dans le
navigateur le 2026-10-18** sur ETH, à 360 px : le texte s'affiche sur deux lignes dans la colonne
(304 px, de 28 à 332), sans défilement horizontal ; contraste **8,68:1 en sombre**
(`rgb(224, 181, 43)` sur `rgb(29, 29, 29)`) et **5,43:1 en clair** (`#856500` sur `rgb(254, 255, 255)`),
la couleur étant `--ion-color-warning-shade`, la variante prévue pour du texte (`docs/theming.md`).
Absent avec le limite par défaut (« -5.00% from trigger »), absent avec « Market trigger »
(où le libellé lit « -10.00% from trigger (exchange bound) »).

**Changer d'actif repart du marché du nouvel actif.** Prix limite, déclencheur et taille saisis
concernaient l'actif précédent : un stop vendeur à 80080 survivait sur un ETH à 2414 (mesuré le
2026-10-16). En création, ils sont remis à zéro puis pré-remplis selon la règle ci-dessus — limite
au prix du marché pour un ordre limite, taille de 10 $ — dès que le prix **et** les décimales du
marché sont arrivés. Mesuré sur BTC, ETH, `xyz:BRENTOIL` et kPEPE.

**Le câblage du composant est couvert depuis le 2026-10-18** (`order-form.component.spec.ts`, 12 tests,
gabarit vidé et services doublés) : dérivation du limite, limite saisi qui fait autorité, vidage des
champs au changement de type ou d'actif, retour au limite d'origine en modification. Éprouvé par
mutation : cinq retraits dans le composant, chacun fait tomber au moins un test (le premier essai du
vidage au changement de type survivait — le test passait par une autre voie, il a été réécrit).
⚠️ Ce que le spec ne voit pas : le gabarit (rendu, classes rouges, bouton), mesuré dans le navigateur. ⚠️ Un limite
saisi à la main **reste** quand on change le sens : il peut alors se trouver du mauvais côté du
déclencheur (limite sous le déclencheur pour un achat). Refermé le 2026-10-18 : `isLimitOnWrongSide`
bloque l'envoi (bouton et `submit()`), et la ligne « % from trigger » passe en rouge. Mesuré sur un
stop vendeur BTC, déclencheur 81000 : limite à 82000 → rouge (6,20:1 en clair, 6,11:1 en sombre,
360 px sans débordement), bouton désactivé ; limite à 80000 → plus de rouge, bouton actif. Égal au
déclencheur reste permis.

**Un stop déclenché resté au carnet se voit dans la liste des ordres** (`stuck-triggered-order.util.ts`,
2026-10-18). Rien ne le disait : le badge « Trigger » n'apparaît que si `isTrigger` est vrai, et il vaut
**faux** pour cet ordre, qui ressemblait à un ordre limite de vente ordinaire (`Stop Limit`, `Gtc`,
`Reduce`) ; la ligne « Status » du détail vient d'un appel séparé et n'est pas garantie de dire
« triggered » (non lu en réel : sur un ordre au repos elle dirait vraisemblablement `open`). La liste
affiche maintenant un badge rouge **Triggered** et une phrase (« Triggered, but this order is still
resting unfilled: the position is not protected by it. »), le détail une bannière qui nomme le
limite. Même prédicat que le bot, strict (reduce-only, `isTrigger: false`, `triggerCondition:
"Triggered"`). Mesuré dans le navigateur à 360 px, **avec des données de test locales** (la réponse de
`frontendOpenOrders` interceptée dans la page ; rien n'a été envoyé) : texte rouge 6,11:1 en sombre et
6,20:1 en clair, badge 7,61:1 et 6,21:1, aucun défilement horizontal. ⚠️ Pas vu sur un vrai ordre
resté au carnet.

**Un ordre resté partiellement exécuté ne se dit plus « unfilled »** (2026-10-19). `sz` est la part
restante et `origSz` la taille posée ; un ordre limite peut être exécuté en partie, et la phrase
fixe « still resting unfilled » devenait fausse. `describeStuckTriggered` (même fichier) la remplace
par « Triggered, 0.9 of 1.5 already filled, but 0.6 is still resting: the position is not protected
by it. » (le détail y ajoute le limite). La soustraction est exacte (chaînes décimales, pas de
flottant) ; des tailles illisibles ou qui se contredisent (`sz` > `origSz`) ne font rien deviner :
l'ordre est décrit comme reçu. Le bot écrit la même chose dans son journal (`describeStuckTriggeredOrder`,
`nest-trading-bot`). ⚠️ **La forme d'un ordre resté _partiellement_ exécuté n'est pas mesurée** : tous
ceux relevés le 2026-10-18 étaient entiers, `sz` et `origSz` sont lus du type.

Mesuré dans le navigateur le 2026-10-19, à 360 px, **avec des données de test locales** (les réponses
de `frontendOpenOrders` et de `orders/open/{oid}` interceptées dans la page ; rien n'a été envoyé) : un
ordre entier, deux partiels (0,9 sur 1,5 ; 0,0014 sur 0,0044) et un ordre limite ordinaire. Liste : trois
lignes pour les trois phrases, rouge 6,11:1 en sombre et 6,20:1 en clair, aucun défilement horizontal ;
détail : quatre lignes pour la phrase partielle avec son limite, mêmes contrastes, aucun défilement
horizontal. Le contraste est celui d'avant, ce qui est attendu : couleur et graisse n'ont pas changé.
⚠️ Toujours pas vu sur un vrai ordre resté partiellement exécuté.

## Le formulaire d'ordre lisait la grille d'un autre marché — corrigé (2026-10-19)

`order-form.component.ts` cherchait le marché de la paire par
`universe.find((m) => m.name === coin || coin.includes(m.name))`, pour en tirer `szDecimals` et
`maxLeverage`. La correspondance par **sous-chaîne** renvoyait le premier nom contenu dans celui
cherché : un marché dont le nom en contient un autre, listé avant lui, recevait les données de
celui-là.

**Mesuré** en rejouant cette règle, telle qu'écrite, sur les 544 perps réels (`allPerpMetas`, 11 dex,
lecture publique le 2026-10-19) : **38 marchés** reçoivent les données d'un autre, et **36** d'entre
eux avec un `szDecimals` ou un `maxLeverage` différent. Exemples : `ETHFI` reçoit celles d'`ETH`
(`szDecimals` 4 au lieu de 1, levier maximal 25 au lieu de 5), `PEOPLE` celles d'`OP` (1 au lieu de 0,
levier 5 au lieu de 3), `HBAR` celles d'`AR` (2 au lieu de 0), `POPCAT` celles d'`OP`, `NEIROETH` celles
d'`ETH`. Ce n'était pas qu'un affichage : `buildOrderDetails()` arrondit avec cette grille
(`roundSize` et `roundPrice` **arrondissent**, ils ne tronquent pas), donc ce qui partait au gateway était
déplacé. Calculé avec le code exact : `MAVIA` (reçoit `MAV`, 0 décimale au lieu de 1) — une taille saisie à
12,5 partait à **13** ; `ETHFI` — une limite saisie à 0,52345 partait à **0,52**. Même grille pour les
tailles des ordres protecteurs liés et pour la clôture d'une position.

**Branche spot, mesurée aussi** (`spotMeta`, 334 paires) : le nom d'affichage `BASE/QUOTE` n'égale jamais
un nom de jeton, seule la sous-chaîne jouait, sur les jetons dans l'ordre de leur index — **les 334 paires**
recevaient le mauvais jeton (USDC, `szDecimals` 8, pour 317 d'entre elles). Masqué aujourd'hui : l'envoi
d'un ordre spot depuis ce formulaire est déjà bloqué (« the price check is not available for spot markets
yet »).

**Corrigé.** `HyperliquidMarketService.getMarketMeta(coin)` lit la grille par égalité **exacte**
(`market-meta.util.ts`) : un perp dans la méta de son dex (`hlPerpDexOf`), une paire spot par son nom de
protocole puis son jeton de **base**, et refuse un nom que `hlMarketKind` ne classe pas. Un seul résultat,
ou une erreur typée (`invalid-name`, `not-found`, `ambiguous`, `unreadable`) — jamais un voisin ni un repli.
Le formulaire en tire un état (`market-meta-state.util.ts`) qui **bloque l'envoi**, et `submit()` lui-même,
tant que la grille n'est pas celle du marché : en cours de lecture (sans bandeau, c'est un état de quelques
instants), introuvable (« The size and price grid of "X" could not be read (…), so placing an order is
disabled », sans réessai), ou méta qui ne charge pas (avec **Retry**). Une réponse qui arrive après un
changement d'actif est ignorée, et le levier de l'actif précédent ne lui survit plus. Les `subscribe` n'avaient
pas de callback d'erreur : `szDecimals` gardait le défaut `3` ou la valeur de l'actif d'avant, sans rien dire.

Éprouvé : les 12 marchés mesurés (valeurs de l'API recopiées), un extrait de `spotMeta`, le service sur ses
requêtes, le composant (grille d'ETHFI et de MAVIA, envoi bloqué, réessai, réponse périmée, levier) et vingt
mutations, toutes attrapées.

**Vu dans le navigateur le 2026-10-19, session authentifiée, à 360 px, dans les deux thèmes, sur le vrai
formulaire ouvert sur `ETHFI`** (rien n'a été envoyé : le bouton n'a pas été cliqué). Grille réelle : `szDecimals`
1, levier maximal 5 (« Cross · 5x / 5x », 25x avec l'ancien code), limite pré-remplie à **0,67296** (0,67 avec la
grille d'`ETH`), et `buildOrderDetails()` donnerait `limitPx` 0,67296 et `sz` **14,9**. Marché introuvable
(réponse de méta interceptée, sans `ETHFI`) : état `missing`, bandeau avec la raison, bouton désactivé, pas de
Retry. Méta qui ne charge pas : état `unavailable`, bandeau, **Retry** — qui, cliqué avec la vraie méta, lève le
blocage. Le texte du bandeau tient en trois lignes à 360 px, rouge 6,11:1 en sombre et 6,20:1 en clair, aucun
défilement horizontal, bouton compris. **Le navigateur a trouvé un défaut que les tests n'avaient pas** : après
une lecture réussie, un échec sur le même marché laissait « Cross · 5x / 5x » affiché sous le bandeau qui disait
la grille illisible. Corrigé (le levier et l'état « connue » sont retirés sur tout échec), avec un test qui
tombe sans le correctif, puis revu dans le navigateur.

⚠️ **Ce qui n'est pas établi.** Un ordre n'a pas été envoyé : ce qui partirait vient de `buildOrderDetails()`
lu sur le composant, pas d'une réponse du gateway. La liste des ordres mettait
en majuscules le nom reçu de `?coin=` (`kPEPE` devenait `KPEPE`) : ouverte depuis le chart de l'un des sept marchés
qui portent une minuscule (`kPEPE`, `kBONK`, `kFLOKI`, `kSHIB`, `kLUNC`, `kNEIRO`, `kDOGS`), elle était vide malgré
un ordre ouvert, et son formulaire recevait un nom qu'il refuse. Reproduit par un test, puis corrigé le 2026-12-22 :
le nom est pris tel quel.

Le voisin de même nature — « spot » décidé par cinq règles différentes — est traité dans la section suivante.

## « Spot » et le dex d'un marché : une seule règle, celle des types partagés — corrigé (2026-10-19)

« Est-ce un spot ? » et « de quel dex ? » étaient écrits **cinq fois, différemment** : `includes('/')` (liste
des ordres, `getAssetIndex`), `includes('/') || includes('-')` (formulaire, détail), `startsWith('@') ||
includes('/')` (résolution des noms), et deux découpes sur `:` (`parseCoin` du cache, `extractDex` du service de
marché). `hlMarketKind` et `hlPerpDexOf` (`@syldel/hl-shared-types`) sont la règle unique ; le bot l'a adoptée le
même jour (`nest-trading-bot/docs/known-gaps.md`).

**Mesuré** (lectures publiques du 2026-10-19 : 544 perps, 334 paires spot) : sous leur nom **brut** — celui que
l'exchange renvoie dans les ordres et les fills —, `includes('/')` ne reconnaît que **1 paire spot sur 334**
(`PURR/USDC`) ; les 333 autres s'appellent `@N`. Sous leur nom d'affichage (`BASE/QUOTE`) les règles s'accordaient,
ce qui masquait le défaut. Conséquences, par lecture du code : la liste affichait « Long/Short » pour un ordre
spot, `getAssetIndex` envoyait un `@N` dans la branche perp (« Perp asset not found ») donc **l'ordre ne s'annulait
pas depuis l'app**, et le sélecteur de marché s'ouvrait sur l'onglet perp. Les découpes sur `:` concordaient avec
`hlPerpDexOf` sur les 878 noms : pour elles, c'est une consolidation. Aucun perp ni paire spot ne porte de `-` :
l'ancien `includes('-')` était mort, mais un futur perp avec un tiret serait parti avec `isSpotAsset: true`.

**Corrigé.** `core/utils/market-kind.util.ts` : `isSpotMarket(nom)` (= `hlMarketKind === 'spot'`) et
`openOrdersDexOf(nom)` (le dex d'un perp, `''` pour un spot, `null` pour un nom que la règle ne classe pas).
`getAssetIndex` se dispatche sur `hlMarketKind` (spot → `10000 + index`, builder → `100000 + dex × 10000 + index`,
perp natif → son index, **le reste → une erreur**) et résout aussi un `@N`. `parseCoin` et `extractDex` sont
supprimés : le cache **refuse** (console.error) de sélectionner un nom douteux au lieu de le lire sur le dex
principal, la position active du formulaire n'est lue que pour un perp, la liste signale un nom douteux. Pour un
spot, `''` est **documenté** : « Spot open orders are only included with the first perp dex » (doc « Info
endpoint », relue le 2026-10-19). Garde-fou `shared/testing/no-handmade-market-rules.spec.ts` : il lit les sources
et refuse `includes`, `indexOf`, `split` et `startsWith` sur `/`, `-`, `:` ou `@`, avec deux dérogations **à la
ligne** (les deux `normalizeCoin`) et un test qui échoue si une dérogation devient périmée.

Éprouvé : les noms réels (bruts et d'affichage), `getAssetIndex` sur ses trois branches et ses refus (dont
`test:ABC` → 110000, l'exemple de la doc), les noms de paires et leur résolution, le cache, le sélecteur, le
formulaire, et seize mutations, toutes attrapées.

**Vu dans le navigateur le 2026-10-19, session authentifiée, avec des ordres de test interceptés dans la page
(rien n'a été envoyé ni annulé).** Liste : l'ordre brut `@107` s'affiche « HYPE/USDC » avec **Buy** (la doc donne
HYPE = paire 107), `PURR/USDC` Sell, `ETH` Long, `xyz:MU` Short. Détail de l'ordre `@107` : « HYPE/USDC », **BUY**.
`getAssetIndex` sur les vraies méta, comparé à un calcul indépendant fait depuis `allPerpMetas` et `spotMeta` :
onze cas concordent — `@107` et `HYPE/USDC` → 10107, `PURR/USDC` → 10000, `@1` → 10001, `BTC` → 0, `ETH` → 1,
`ETHFI` → 121, `xyz:XYZ100` → 110000 — et `:BTC`, le nom vide et `@99999` échouent avec leur raison.

⚠️ **Ce qui n'est pas établi.** L'**annulation** d'un ordre spot `@N` n'a pas été exécutée : ce qui est vu est
l'identifiant d'actif qu'elle enverrait, pas la réponse du gateway. Les deux `normalizeCoin`
ont été retirés le 2026-12-22, avec leurs dérogations : le cache compare au nom de protocole, la liste des ordres prend
le nom tel quel. ⚠️ Les **outcomes** (`#<encodage>`, `+<encodage>`) étaient lus comme des
perps tant que `hl-shared-types` ne les distinguait pas : repris dans la section suivante (types partagés 0.0.28).
~~Des résolutions de noms simultanées lançaient autant de requêtes `spotMeta` identiques que de noms avant la première
réponse~~ : corrigé le 2026-12-22 (`2dae7ff`), elles partagent une seule lecture (`spotMetaRead`), et un test le garde.

## Les outcomes (HIP-4) sont nommés pour ce qu'ils sont, et refusés (2026-10-20)

Les types partagés **0.0.28** font rendre `outcome` à `hlMarketKind` pour `#<encodage>` et `+<encodage>` (329
outcomes vivants sur mainnet, `outcomeMeta`, 2026-10-19). Avant, la règle les rangeait parmi les perps, et l'app,
par lecture du code, les traitait mal sans le dire : « Long/Short » dans la liste, « not a valid market name » ou
« not a market name this app can classify » comme motif de refus. L'app **ne négocie pas** les outcomes ; ce qui
est fait est de les **nommer** et de les refuser avec leur vrai motif.

- `isSpotMarket` reste strictement spot. `isPerpMarket` (perp ou perp de builder) et `orderSideLabel(nom, achat)`
  portent le vocabulaire : **Long / Short** pour un perp, **Buy / Sell** pour tout le reste — spot, outcome, nom
  douteux —, dans la liste des ordres et leur détail. Un outcome ne se prend ni long ni court, et `!isSpotMarket`
  l'aurait rangé parmi les perps.
- `getMarketMeta` refuse un outcome par `MarketMetaError('unsupported')`, et le formulaire a un état
  **`unsupported`** : l'envoi est bloqué, avec « "#10" is an outcome market (HIP-4), which this app does not trade,
  so placing an order is disabled » plutôt que « grid could not be read ».
- `getAssetIndex` le refuse avec son nom. L'identifiant d'un outcome existe (`100_000_000 + encodage`, doc « Asset
  IDs ») ; il n'est **pas** calculé, par décision : l'app ne négocie pas ce genre de marché.
- `openOrdersDexOf` rend `null` : où l'exchange renvoie les ordres ouverts d'un outcome n'a **pas été mesuré**
  (⚠️), donc ni dex principal par défaut ni dex deviné. Le cache et la liste le disent (`console.error`).
- **Le formulaire ne demande le prix qu'à un perp.** Trouvé dans le navigateur, pas par les tests : ouvrir le
  formulaire sur `#10` envoyait `activeAssetData`, requête de perps, à laquelle l'API répond **HTTP 500** (mesuré le
  2026-10-20, comme pour un spot), puis affichait « Market data could not be loaded » avec un bouton **Retry** qui ne
  pouvait jamais réussir. Le formulaire écartait seulement le spot ; il écarte maintenant tout non-perp (spot, outcome,
  nom douteux), et le message du contrôle de prix dit « only available for perp markets » au lieu de « spot ». Les
  libellés du formulaire suivent `usesBuySell` (Buy / Sell pour tout non-perp, Long / Short sans actif choisi).
- Un garde-fou source (`no-handmade-market-rules.spec.ts`) interdit de lire un genre par exclusion
  (`!== 'spot'`, `Exclude<HLMarketKind, …>`, `!isSpotMarket(…)`), avec une dérogation à la ligne (la résolution des
  noms d'affichage, où « pas un spot » veut seulement dire « nom rendu tel quel »).

**Un défaut voisin, trouvé en câblant ceci : « Error undefined ».** `extractErrorMessage` lisait `err.status` ;
une `Error` ordinaire — celle que lève `getAssetIndex` avant tout appel — n'en a pas, et le repli rendait
« Error undefined ». Annuler un ordre dont le nom ne se résout pas affichait donc ce texte, sans la cause (et c'était
déjà le cas pour un `@N` avant la section précédente). Corrigé : une `Error` donne son message
(`hl-error.utils.spec.ts`, éprouvé sur le code cassé : il rend bien « Error undefined »).

Éprouvé : tests de chaque branche, mutations (douze attrapées sur treize pour la première série, deux sur deux
pour le formulaire), et `npm run verify` (build compris).

**Vu dans le navigateur le 2026-10-20, session authentifiée, avec des ordres de test interceptés dans la page (aucune
écriture n'est partie : le simulateur bloquait tout appel d'ordre ou d'annulation du gateway, et aucun n'a été
tenté).** Liste : ETH **Long**, `xyz:MU` **Short**, `@107` affiché `HYPE/USDC` **Buy**, `PURR/USDC` **Sell**, `#10`
**Buy**, `+10` **Sell**. `?coin=#10` : le `console.error` « is an outcome market (HIP-4): it has no dex to read the
open orders of, so none is forced » et le seul ordre `#10` filtré. Détail de `#10` : BUY / SELL selon le sens, et
« Cancel Buy order on #10 ? ». **Annulation confirmée : le toast dit « Cannot resolve the asset index of "#10": it is
an outcome market (HIP-4), which this app does not trade or cancel », aucune requête n'est partie après le clic.**
Formulaire d'édition de `#10` : les deux bandeaux, le bouton d'envoi désactivé, **Buy / Sell**, et — une fois
corrigé — plus de requête `activeAssetData` ni de Retry (seule la lecture `collateral-balance` du gateway part, et
il répond `unknown-collateral`, ce qui est son verdict). Contrôles : ETH garde Long / Short, son prix de marché et son
levier ; `@107` garde Buy / Sell et le seul bandeau du contrôle de prix. À 360 px, rien ne déborde (scrollWidth = 360) ; seul le texte change, aucune couleur : pas de vérification de thème.

⚠️ **Ce qui n'est pas établi.**

- Le `console.error` de la liste des ordres pour un marché sans dex (`open-orders.page.ts`) n'a **aucun test** : la
  page n'a pas de spec, et une mutation qui le supprime survit. Il est vu dans le navigateur, pas protégé.
- Ce que le navigateur a vu était **simulé** : les ordres d'outcome viennent d'un simulateur, pas de l'exchange.
  La forme réelle d'un ordre ouvert d'outcome (`coin`, `side`) n'est donc pas établie.
- **Annuler dans l'app un ordre d'outcome posé ailleurs est refusé — décidé le 2026-10-20 : refuser et dire où
  aller.** Le message ajoute « use the Hyperliquid web app for it » (testé unitairement, non revu dans le navigateur
  depuis). L'identifiant (`100_000_000 + encodage`) n'est **pas** calculé : le gateway le transmettrait tel quel
  (`CancelItemDto.asset`, sans borne), mais l'exchange ne l'a jamais reçu de nous, et l'éprouver demande un vrai ordre
  d'outcome sur mainnet. Si des outcomes se négocient un jour à la main, c'est l'occasion de mesurer l'annulation
  avec un petit ordre réel, puis de la permettre. Rappel : l'exchange renvoie-t-il un ordre d'outcome dans la liste que
  l'app interroge ? Non mesuré non plus.
- Les formes de nom et les identifiants viennent des pages « Asset IDs », « Info endpoint », « HIP-4 outcome
  markets » et de la FAQ « Trade outcome looks incorrect », relues le 2026-10-19. **Où les retrouver, ce qui a été
  vérifié et ce qui reste à mesurer pour un futur chantier outcomes :
  `nest-trading-bot/docs/hyperliquid/spot-and-outcomes.md` (2026-10-20).**
- « Spot Balances » (`balances.page.html`) range ses lignes par `balance.token`, alors que l'exemple de la doc montre
  un solde d'outcome (`+1230`) **sans** `token` : deux soldes d'outcome auraient la même clé. Hypothèse tirée d'un
  exemple, non mesurée ; sans effet tant qu'aucun outcome n'est porté.

## Un escalier de take-profit créé dans la modale : le bot le tient (2026-10-20)

Le plan des protections du bot repose le palier exécuté, au même niveau franchi, sur ce qui reste, et
Hyperliquid l'exécute aussitôt : c'était le défaut mesuré le 2026-10-20. Le bot refusait pour cela, quelques heures,
toute paire à plusieurs take-profit ; ce refus est **retiré**. Le plan relit désormais ce qui a été pris dans les
exécutions de l'exchange et ne repose que le reste (`nest-trading-bot/docs/known-gaps.md`, « Le balayage de poussière
lit le résultat de son IOC », puis « Corrigé le 2026-10-20 »). La modale (`sizePercentSumValidator` : « la somme des
`sizePercent` d'un type est au plus 100 ») n'a donc **rien à changer** : un escalier de take-profit ou de stops créé ici
est tenu par le bot.

⚠️ Ce que l'écran ne montre pas, et qui reste du côté du bot : l'état d'un escalier (palier pris, dû, perdu, mode
dégradé faute d'historique) ne se lit que dans le journal du bot (`[PAIR][ladder]`). Si l'app doit un jour l'afficher, ce
serait un champ de plus dans ce que le bot expose — pas un calcul de l'app, qui ne calcule rien.

## Après une écriture, l'écran montre l'ordre qui en résulte (2026-11-15)

La page de détail d'un ordre traitait l'annulation et la modification de deux façons, et la seconde
affichait un état faux.

- **Modifier affichait « canceled » après un succès.** Une modification _remplace_ l'ordre (ancien
  oid `canceled`, nouveau né à la même milliseconde, point 3 ci-dessous), et la page relisait
  l'ancien oid. Un `modify` seul ne rend pas le nouveau (`{"type":"default"}`) ; un `batchModify` le
  rend par entrée (`statuses[0].resting.oid`, mesuré par la route du gateway le 2026-11-09, W4 de
  `nest-trading-bot/docs/hyperliquid/live-check.md`). `HyperliquidGatewayService.modifyOrder` passe
  donc par `/hyperliquid/order/batch-modify` avec une entrée, `readModifyOutcome` lit la réponse, et
  la page passe au nouvel oid en **remplaçant** l'URL : un retour arrière ramène à la liste, pas à
  l'ancien ordre. Sans oid dans la réponse, la page revient à la liste et le dit — on ne cherche pas
  l'ordre en comparant prix et taille, deux ordres identiques rendraient le choix arbitraire.
- **Une modification refusée laissait « open » à l'écran.** Un refus annule souvent l'original
  (mesuré le 2026-10-27 et le 2026-11-09), le formulaire le disait, mais la page ne relisait l'ordre
  qu'après un succès. Elle le relit désormais à la fermeture du formulaire **dès qu'une écriture a eu
  lieu** (`AccountActivityService`), et seulement dans ce cas.
- **Annuler imposait un filtre à la liste.** La navigation passait `?coin=` : mesuré le 2026-11-15,
  une liste ouverte sans filtre depuis le menu revenait filtrée sur le marché de l'ordre annulé.
  L'annulation revient désormais à la liste **telle qu'on l'a laissée** (retour dans la pile Ionic),
  et la liste s'y relit.

Éprouvé dans le navigateur **sans aucune écriture**, en appelant la page avec des issues simulées sur
les ordres réels du compte : retour à la liste sans filtre, passage au nouvel oid (URL remplacée,
statut `open` relu), retour à la liste sans oid, et une relecture de l'ordre à la fermeture du
formulaire après une écriture signalée, aucune sans. La modification réelle a été éprouvée
ensuite : point 17 ci-dessous.

## À éprouver en réel : ce qu'aucun double ne peut établir

Ces points ne se tranchent ni par la lecture du code ni dans le navigateur : il faut un
ordre réel (ou testnet), de petite taille. Ils sont écrits ici pour ne pas être oubliés le
jour où l'argent réel entre en jeu, et non pour être supposés connus.

1. **✅ `p` d'un ordre déclencheur « au marché » : ignoré par l'exchange.** Le champ est
   obligatoire dans le format d'ordre, et la doc officielle ne dit pas s'il est appliqué ; elle dit
   que les TP/SL au marché ont une tolérance de glissement de **10 %** par défaut. Le gateway
   envoyait `p = triggerPx`, et on craignait qu'un SL vendeur ainsi posé reste en attente dans un
   gap. **Mesuré le 2026-10-18 : `p` est ignoré.** À son déclenchement, l'exchange recrée l'ordre
   avec sa propre borne, **déclencheur × 0,9 pour une vente, × 1,1 pour un achat**, quel que soit
   le `p` posé.

   _La mesure_ : `historicalOrders` du compte de test (une requête publique, 1616 ordres) donne,
   pour chaque ordre déclenché, deux lignes de même `oid` — `triggered` (tel que posé) et `filled`
   (l'ordre exécuté). Sur les **26 ordres au marché déclenchés** du compte (stops et take-profits,
   BTC et SOL, achats et ventes, avril à octobre 2026), `p` valait le déclencheur pour 23, +8 %
   pour un, 10 % pour les deux du jour ; la ligne `filled` porte **toujours** la borne de 10 %. Les
   `73744` du jour, d'abord pris pour un écart inexpliqué, s'expliquent ainsi : ce n'est pas notre
   `p` + 1, c'est la borne de l'exchange.

   _L'arrondi_ de cette borne, déduit de ces 26 ordres : un achat **tronqué**, une vente
   **tronquée puis relevée d'un tick**, y compris quand le produit tombe juste (78130 × 0,9 =
   70317 exactement, il écrit 70318 ; 79960 × 1,1 = 87956 exactement, il écrit 87956).
   `marketTriggerBound` le reproduit sur les 26. ⚠️ **Déduit, pas documenté** : la raison du tick
   de plus pour une vente est inconnue, les deux produits exacts sont des entiers BTC, et une
   première explication (de l'arithmétique flottante) était fausse. Sans conséquence aujourd'hui,
   `p` étant ignoré.

   _Ce que cela change_ : le `p = triggerPx` du gateway n'avait **pas** le défaut craint, pour un
   déclencheur au marché. Le gateway envoie désormais la borne de l'exchange (changement sans effet
   sur l'exécution : il aligne ce qu'on pose sur ce qui sera exécuté). Ce que j'avais présenté
   comme un défaut possible, puis comme une correction, n'en était pas un.

   _Un ordre réel, le 2026-10-18_ (mainnet, 0,00014 puis 0,00015 BTC ≈ 11,5 $, levier cross 1x,
   coût total ≈ 0,035 $ ; lu par `frontendOpenOrders`, `historicalOrders` et `userFills`, requêtes
   publiques), posé **depuis le formulaire d'ordre du mobile** (pas par le gateway ni par la modale
   de protection) :
   - **Accepté**, avec un limite à 10 % du déclencheur : 81561 → 73405, 81764 → 73588, 81937 →
     73743, 81838 → 73654, 81867 → 73680.
   - **Posé sans position ouverte, il est accepté** (reduce-only), puis **actif** quand l'entrée a
     été exécutée : même `oid`, même déclencheur, même limite. Ce que cela donne pour la
     protection d'un ordre parent partiel (point 2) n'est pas établi.
   - **Déclenché et exécuté au marché**, deux fois : 81936.0 pour un déclencheur à 81937 (1 $),
     puis **81810.0 pour 81838 (28 $, 0,034 %)** — premier cas où un stop s'exécute plus bas que
     son déclencheur —, taker, 0,0055 $ de frais, PnL −0,0159 $.
   - **L'exchange retire le reduce-only restant** quand la position se ferme, avec le statut
     `reduceOnlyCanceled`, à la milliseconde du fill.
   - **Ce que cela ne dit pas** : le comportement dans un **gap**. Les deux exécutions se sont
     faites à 1 $ et 28 $ du déclencheur, bien en deçà de la borne de 10 % : elle n'a pas été mise à
     l'épreuve. Elle est celle de la doc de l'exchange.

   _Déclencheurs LIMITES, mesurés le 2026-10-18_ (formulaire du mobile ; `xyz:BRENTOIL`, `io:ANTH` et
   ETH, positions de 10 à 15 $) :
   - **`p` est appliqué.** À chaque déclenchement la ligne `filled` garde le `p` posé — Take Profit
     Limit 105.13, Stop Limit 1807.9, Stop Limit ETH 2377.0 (deux fois), `tif: "Gtc"` — au lieu de la
     borne de l'exchange. Quatre cas, contre 26 pour le marché, où `p` est ignoré : l'ordre posé au
     déclenchement est un ordre limite GTC à ce prix, comme la doc officielle le décrit.
   - **Un limite trop serré reste au carnet.** Stop Limit ETH, limite **égal** au déclencheur (2377.0) :
     posé à 15:36:04, déclenché à 15:36:06, exécuté à 15:49:52, soit **826 secondes plus tard**, en
     maker, à 2377.0, quand le prix est remonté. Pendant ces 13 min 46 s la position était **ouverte et
     sans protection**. Dans l'historique, `triggered` et `filled` n'ont plus le même horodatage : le
     `timestamp` de la ligne `filled` est la création de l'ordre limite, son `statusTimestamp` est
     l'exécution ; partout ailleurs ils étaient identiques. Un cas, pas un temps d'attente typique.
   - **Deuxième cas, même jour** : Stop Limit ETH, limite égal au déclencheur (2365.5), posé à
     16:54:04, déclenché 8,1 s plus tard, **resté au carnet 163,5 s**, exécuté en maker à 2365.5
     (PnL −0,00396 $). Lu dans `frontendOpenOrders` 70 s après le déclenchement : `orderType:
"Stop Limit"`, **`isTrigger: false`**, **`triggerPx: "0.0"`**, `triggerCondition: "Triggered"`,
     `limitPx` 2365.5, `tif: "Gtc"`, `reduceOnly: true` ; le marché était alors 0,7 sous le limite.
     Deux cas sur deux où un limite égal au déclencheur est resté au carnet (826 s et 163,5 s).
   - **Un limite à 5 % s'exécute tout de suite**, au meilleur acheteur : Stop Limit `io:ANTH`
     (limite 1807.9, fill **1906.0** pour un déclencheur à 1904.0, en taker, au-dessus de l'entrée) ;
     Stop Limit ETH (limite 2377.0 sous un carnet à 2377.5 : fill 2377.5).
   - **Un Take Profit limite** s'exécute en taker au prix du carnet (106.73 pour un déclencheur à
     106.73) : son plancher à 1,5 % n'a pas joué.

   - **Troisième cas, et la fermeture** : un Stop Limit ETH posé dans l'**interface officielle** avec un
     limite **très au-dessus** du déclencheur (limite 2380, déclencheur 2363.7) est **accepté** par
     l'exchange, déclenché 2,2 s après sa pose, et son ordre est resté au carnet aussi longtemps qu'on
     le voulait. Une vente **reduce-only IOC** passée alors dans notre formulaire a été acceptée,
     exécutée en un fill à 2364.0, et l'ordre resté est passé en **`reduceOnlyCanceled` à la
     milliseconde du fill**, sans jamais être exécuté. Notre formulaire, lui, bloque un limite de
     vente au-dessus du déclencheur (`isLimitOnWrongSide`), voulu. Un quatrième essai (entrée à
     2366.4, stop à 2365.9) n'a laissé l'ordre au carnet que 6,5 s : l'attente dépend du prix.

   _Le déclencheur se compare au mark price_, pas au carnet. Sur `io:ANTH` : mark 1904.2, milieu du
   carnet 1904.65, oracle 1902.4. Un stop remonté à 1904.0 (par le chart de l'interface officielle) a
   été **déclenché 1,2 s après sa pose**, alors que le carnet affichait un acheteur à 1906 : le mark
   était sous le déclencheur. Sur ETH, mark et carnet ne diffèrent que de 0,1 $. C'est le seul cas
   net pour le **point 5** : un déclencheur du mauvais côté du mark, posé par modification, est
   **accepté et déclenché dans la seconde**, pas refusé. Notre formulaire, lui, le bloque (il compare
   au `markPx` lu à l'ouverture, qu'il ne rafraîchit pas : un prix qui bouge pendant la saisie
   bloque le bouton, comme sur ETH le 2026-10-18).

   _HIP-3_ (`xyz`, `io`) : mêmes mécanismes que BTC — reduce-only accepté sans position, retiré à la
   fermeture avec `reduceOnlyCanceled`, modification = annulation + nouvel `oid`. `io:ANTH` est
   `onlyIsolated` (`strictIsolated`, levier max 6) : la position est isolated 6x, avec un
   `rawUsd` négatif. Une entrée ALO y a été exécutée en **deux fills** (0,001 puis 0,007, à 15 s
   d'écart) ; un ALO au prix de l'ask est refusé avec le statut **`badAloPxRejected`**.

   _Sources lues le 2026-10-18, et ce qu'elles valent_ (lues par un outil qui en rend un résumé,
   pas ligne à ligne ; **elles ne tranchaient rien**, c'est l'historique du compte qui a tranché) :
   - **SDK Python officiel, `examples/basic_tpsl.py`** : le TP part avec `p = triggerPx`, le SL
     avec un `p` écarté du déclencheur (2500 sous 2600 pour clore un long). Aucun commentaire ne
     dit pourquoi.
   - **SDK Python, `signing.py`** : `p` est écrit pareil pour tous les ordres, `isMarket` vrai ou
     faux. Le SDK ne décide rien ; ni lui ni le SDK Rust communautaire (hypersdk, qui ne place
     aucun ordre déclencheur dans ses exemples) ne documentent l'effet de `p`.
   - **Issue `hyperliquid-python-sdk#97`** : un Take Profit Market exécuté (AAVE) a un `limitPx` de
     320,91 à l'API et de 356,56 dans l'interface, soit 90,0 %. Lue avec la mesure ci-dessus, elle
     s'explique : 320,91 est la borne de l'exchange.

2. **⚠️ TP/SL enfants d'un ordre parent partiellement rempli.** La doc dit que les enfants
   ne sont placés que lorsque le parent est entièrement rempli ; annuler un parent partiel
   annule les enfants. Une position peut donc rester sans protection. À éprouver sur la
   section « protective » du formulaire.
3. **Le `limitPx` renvoyé par Hyperliquid pour un ordre déclencheur existant.** La modification
   (garde de `limitFromTrigger`) avait été mesurée sur des ordres factices de forme devinée.

   _Mesuré le 2026-10-18_ (Stop Market BTC et Take Profit Limit réels) :
   - **Au repos, l'exchange rend le `p` envoyé**, avec « .0 » en plus (`73405.0`, `73588.0`,
     `73743.0`, `73654.0`), y compris après une modification. Idem pour un Take Profit **limite**
     posé avec un limite à 1,5 % (81959 → `80730.0`), sa forme réelle étant `orderType: "Take
Profit Limit"`, `triggerCondition: "Price above 81959"`.
   - **Une modification est une annulation suivie d'un nouvel ordre** : l'ancien `oid` passe
     `canceled` à l'instant où le nouveau est créé (quatre fois mesuré, dont une fois depuis le
     chart de l'interface officielle, qui déplace le déclencheur **sans recalculer le limite** :
     81959 → 81973, limite resté à 80730 ; le formulaire du mobile, lui, le recalcule tant qu'il
     n'a pas été saisi).
   - **Au déclenchement, l'historique garde deux lignes** pour l'`oid` : `triggered` (tel que posé)
     et `filled` (`triggerCondition: "Triggered"`, `sz: 0.0`, `tif: "Gtc"`), dont le `limitPx` est
     **la borne de l'exchange**, pas le `p` posé (point 1). Le `limitPx` d'un ordre **déclenché**
     n'est donc pas celui qu'on a envoyé : le bot lit le déclencheur, pas la limite.
   - **L'interface officielle** affiche « Market » pour le prix d'un Stop Market, et le `p` pour un
     Take Profit Limit (80 730, valeur d'ordre 12,11 USDC = 0,00015 × 80 730).
   - **Reste à lire** : un Stop Limit / Take Limit **au déclenchement** — le TP limite posé n'a
     pas été déclenché (la position a été fermée par le stop, qui a retiré le TP avec
     `reduceOnlyCanceled`).

4. **Les écarts de limite d'un déclencheur LIMITE (5 % SL, 1,5 % TP).** Des choix argumentés (doc
   officielle, Freqtrade). Le 2026-10-18 a donné **un contre-exemple chiffré** : un limite à 0 %
   est resté 826 s au carnet (point 1), et un limite à 5 % s'est exécuté tout de suite, deux fois.
   Pour le reste : le bon écart d'un SL se lit sur des
   sorties réelles en marché agité, pas dans une doc. Le 10 % d'un déclencheur au marché n'est
   plus de ce point : c'est la borne de l'exchange (point 1).
5. **Déclencheur du mauvais côté du marché.** Le prix de déclenchement est le **mark price** ; un
   déclencheur du mauvais côté est déclenché tout de suite ou refusé — le comportement exact
   n'a pas été observé. Le formulaire ne pré-remplit plus de déclencheur, et `isPriceInvalid`
   **bloque** déjà un déclencheur du mauvais côté du marché (rouge, bouton désactivé) : il ne se
   teste donc pas depuis l'app. Il concerne les chemins sans ce garde — le bot, le gateway appelé
   directement — où le côté est calculé et non saisi. Valeur faible, laissé ouvert.
6. **⚠️ Un IOC au marché rempli en partie** ([market-orders.md](market-orders.md)). On suppose la
   forme `filled: { totalSz < taille demandée }` ; toute autre forme tombe en état inconnu, jamais
   en succès (`market-fill.util.ts`). La mesure : un ordre plus gros que le premier niveau du
   carnet, avec un glissement très faible. **Reportée le 2026-11-12, faute de taille** : sur 18 perps
   peu liquides lus ce soir-là, le meilleur prix portait 300 à 1 000 $ ; ME et GOAT n'en
   portaient que 34 à 42 $ le temps d'une lecture, puis 331 à 1 067 $ une minute plus tard. Avec un
   compte d'environ 22 $, le remplissage partiel ne s'obtient que par hasard. À reprendre avec un
   ordre de quelques centaines de dollars, glissement à 0,05 % ; la confirmation dit d'avance la
   part remplissable (« Fillable within max slippage »).
7. **✅ Le délai de `reduceOnlyCanceled` après une fermeture totale : aucun, trois fois sur trois.**
   Mesuré le 2026-11-12, avec des stops de **taille fixe** : le stop passe `reduceOnlyCanceled` **à
   la même milliseconde** que l'exécution de la fermeture. Sur BTC (0,00015, long) : stop limite
   602705157250 à 12:50:37.020 UTC, stop au marché 602706369092 à 12:52:20.339. Sur ETH (0,0343,
   **short**, le stop est un achat) : Stop Market 602789574942 à 21:57:32.974, fermé par
   `Close › Market` à 100 % depuis le mobile (IOC reduce-only 603225380721, plafond 2 037,4 =
   mid + 1 %, exécuté en une fois à 2 017,3, frais 0,031137 $ = 0,045 % du notionnel, le taux
   affiché). La feuille de fermeture dit « cancels it at once » pour eux, et pour un TP/SL « de
   position » depuis la mesure du point 12.
8. **✅ Une fermeture partielle sous 10 $ : refusée ; une fermeture à 100 % sous 10 $ : acceptée.**
   Mesuré le 2026-11-12, deux refus `minTradeNtlRejected` pour un IOC reduce-only partiel :
   0,00003 BTC (≈ 2,2 $, oid 602702312897) puis 0,00013 BTC (≈ 9,29 $ sur une position de 21,4 $,
   oid 603242720281, 22:31:33.505 UTC), avec le texte « Order must have minimum value of $10.
   asset=0 ». Le second a été envoyé depuis le mobile avec le blocage levé dans le worktree le
   temps d'un envoi, puis remis en place. Le seuil est le minimum ordinaire de 10 $, et le
   blocage de la feuille (`partialCloseRefusal`) évite un refus connu.

   **La fermeture à 100 % d'une position sous 10 $, elle, est acceptée.** Mesuré le 2026-11-12 à
   22:13:50.175 UTC, depuis le mobile (`Close › Market` à 100 %) : un IOC reduce-only de
   0,00001 BTC (≈ 0,71 $, plafond 70 740 = mid − 1 %) a été rempli à 71 459, frais 0,000321 $
   (603233856328). Le minimum ne s'applique donc pas de la même façon à une fermeture qui solde la
   position et à une fermeture partielle. La feuille ne bloque pas le 100 %, à raison.

9. **✅ Un stop au marché sous 10 $ à sa borne, mais pas à son déclencheur : accepté, déclenché,
   exécuté.** Mesuré le 2026-11-12, posé depuis le mobile. Ce matin, un Stop Market de 0,00015 BTC
   (déclencheur 71 510, borne 64 360, 9,65 $ à la borne) avait été **accepté à la pose**
   (602706369092), puis annulé par une fermeture avant tout déclenchement. Le soir, la mesure de
   l'exécution : position 0,00015 BTC, Stop Market reduce-only de **0,00014**, déclencheur 71 498,
   borne 64 349 — **9,01 $ à la borne, 10,01 $ au déclencheur** (603229340180). Posé à 22:04:31,
   `triggered` puis **`filled`** à 22:11:53.173 UTC, en une exécution à 71 493 (10,009 $), frais
   0,004504 $ (0,045 %). Hyperliquid n'a donc **pas jugé le minimum à la borne** au
   déclenchement : `notionalPrice`, qui juge un déclencheur au marché à son déclencheur, est
   cohérent avec lui sur ce cas.

   La mesure prévue (0,00013, ≈ 9,3 $ **au déclencheur**) était mal conçue : le formulaire bloque à
   juste titre un stop sous 10 $ à son déclencheur, c'est ce que l'utilisateur a constaté (« ≈ 9.29
   $ », bouton désactivé), et 0,00014 était le bon cas — sous 10 $ à la borne, au-dessus au
   déclencheur. Un stop sous 10 $ à son déclencheur : refusé au déclenchement, voir le point 13.
   ⚠️ Un seul cas, exécuté 5 $ sous le déclencheur ; un gap qui exécuterait sous
   10 $ de valeur n'est pas mesuré.

10. **✅ Un ordre au marché et ses protections, en réel (2026-11-12).** Achat 0,00015 BTC, plafond
    73 590, exécuté à 72 865 en taker, frais 0,004918 $ (0,045 %, le taux affiché). Avec un Stop
    Loss à 2 % : exécution à 72 969 (12:51:33.072), stop posé **0,89 s** plus tard sur 0,00015 (la
    taille remplie), déclencheur 71 510 = 72 969 × 0,98 — ancré sur le prix moyen obtenu.

11. **✅ Une fermeture LIMITE de toute la position sous 10 $ : acceptée, et exécutée.** Mesuré le
    2026-11-12 depuis le mobile (`Close › Limit`, le blocage du formulaire levé dans le worktree le
    temps d'un envoi) : position 0,00013 BTC, vente reduce-only **ALO** de 0,00013 à 71 422
    (≈ 9,28 $, 603249193381), `open` au carnet à 22:47:53.482 UTC, `filled` en maker à
    22:47:59.073. Avec le point 8 : Hyperliquid exempte du minimum un ordre qui **solde** la
    position, IOC comme limite, pas une fermeture partielle. Le formulaire bloquait ce cas ; il le
    laisse passer depuis (`isBelowOrderMinimum`). ⚠️ Pas mesuré pour un déclencheur, qui reste
    bloqué.

12. **✅ Un TP/SL « de position » est annulé, comme un stop de taille fixe, par une fermeture
    totale.** Mesuré le 2026-11-13 sur un short ETH de 0,008 : un SL de position posé depuis
    l'interface web d'Hyperliquid (le mobile n'en pose pas, il envoie en groupement `na`), Stop
    Market déclenché au-dessus de 2 100, `isPositionTpsl: true`, taille 0 (603932533273), à côté
    d'un Stop Market de taille fixe 0,008 (603925007022). Fermeture par `Close › Market` à 100 %
    depuis le mobile : IOC 603933829890 exécuté à 1 958,4 à 13:10:55.791 UTC, et **les deux**
    stops `reduceOnlyCanceled` à la même milliseconde. La feuille de fermeture disait « should
    cancel it » pour le premier ; elle dit depuis « cancels it at once » pour les deux.

13. **✅ Un stop sous 10 $ à son déclencheur : accepté à la pose, REFUSÉ au déclenchement.**
    Mesuré le 2026-11-13 depuis le mobile, le blocage du formulaire levé dans le worktree pour les
    seuls déclencheurs le temps de la mesure, puis remis en place. Long ETH 0,0056 à 1 975,2 ;
    Stop Market reduce-only de **0,005**, déclencheur 1 972, borne 1 774,9 — **9,86 $ au
    déclencheur** (603956585419). `open` à 13:36:09.860 UTC, puis `triggered` **et**
    `minTradeNtlRejected` à 13:52:35.538, à la même milliseconde : **aucune exécution**, la
    position est restée ouverte, sans ce stop. Un premier essai (603939512856, 9,76 $) avait été
    accepté à la pose, puis annulé par une fermeture manuelle avant tout déclenchement.

    Conséquence : le blocage du formulaire **n'est pas une prudence mais une nécessité**. Hyperliquid
    ne refuse pas ce stop quand on le pose, il le refuse quand il devrait protéger — une défaillance
    muette au pire moment. Avec le point 9 (10,01 $ au déclencheur, exécuté), le minimum se juge
    au déclencheur, comme le fait `notionalPrice`. ⚠️ Un stop posé hors de l'app (interface web)
    n'est pas contrôlé. Les protections posées avec une ouverture ne l'étaient pas non plus (un
    long de 10,05 $ avec un Stop Loss à 2 % posait un stop de 9,85 $ à son déclencheur) : elles le
    sont depuis le même jour (`protectiveMinimumRefusal`, `core/utils/order-minimum.utils.ts`), à
    l'ajout, dans le formulaire et à l'envoi.

14. **✅ Un stop LIMITE se juge aussi à son déclencheur, pas à son prix limite.** Mesuré le
    2026-11-13 depuis le mobile, le blocage du formulaire levé pour les déclencheurs le temps de la
    mesure, puis remis en place. Long ETH 0,006 à 1 965,1 ; Stop Limit reduce-only de **0,0052**,
    déclencheur 1 958, prix limite 1 860,1 — **10,18 $ au déclencheur, 9,67 $ au prix limite**
    (604013908327). `open` à 14:34:31.035 UTC, `triggered` puis **`filled`** à 14:35:48.778, en
    une exécution taker à 1 957 (10,18 $), frais 0,004579 $. Le stop ne couvrait pas toute la
    position (0,0052 sur 0,006) : l'exemption d'une fermeture totale ne joue pas.

    Le formulaire et les protections jugeaient un stop limite à son prix limite, une hypothèse
    jamais mesurée : ils bloquaient à tort ce cas, soit, pour un Stop Loss limite à 5 %, toute
    protection entre 10 et 10,53 $ au déclencheur. Ils le jugent depuis à son déclencheur, comme un
    stop au marché (`notionalPrice`, `triggerOrderValueUsd`). ⚠️ Exécuté aussitôt, en taker : un
    stop limite qui, après un gap, resterait au carnet à son prix limite (sous 10 $) n'est pas
    mesuré.

15. **✅ Les frais taker sortent de la marge isolée, calculée au prix d'entrée.** Mesuré le
    2026-11-13 depuis le mobile, ETH passé en isolé 3x sur l'interface web (le mobile ne change
    pas le mode de marge). Long au marché de 0,0056, exécuté à 1 925,2, frais 0,004851 $
    (604105843891). `clearinghouseState` : `rawUsd` −7,192265, donc une marge isolée de 3,588855 =
    0,0056 × 1 925,2 / 3 (3,593707) − les frais ; `liquidationPx` 1 310,5439139942, que la formule
    de `liquidations.md` redonne avec cette marge à 10⁻¹⁰ près. L'estimation de la confirmation
    prenait `taille × mark / levier`, sans frais, et affichait 1 309,83 : elle prend depuis le prix
    d'entrée estimé et retire les frais au taux du compte (`estimateLiquidation`, `takerRate`).
    Au passage, la relecture de la confirmation a refusé deux fois d'envoyer : le plafond avait
    bougé de 0,27 % et 0,17 % pendant la lecture, au-delà des 0,1 % tolérés.

16. **✅ Le chart relit un ordre posé, modifié ou annulé dès la réponse de `/exchange`.** Depuis
    le 2026-11-15, chaque `place`, `modify` et `cancel` fait relire au chart de watchlist-detail
    ses ordres et fills **à l'instant où la réponse arrive** (voir
    [chart-overlays.md](watchlist/chart-overlays.md#fraîcheur--ce-qui-sert-le-cache-ce-qui-le-passe)).
    On craignait qu'`historicalOrders` serve encore l'état d'avant à ce moment. **Éprouvé en réel
    par le développeur le 2026-11-15** : ordre limite posé depuis Open Orders, modifié, annulé, avec
    un retour au chart après chaque étape — la ligne a suivi à chaque fois, sans rafraîchissement.
    ⚠️ Un constat à l'écran, pas une mesure : aucun délai relevé, une séquence, ni oid ni marché
    notés. Si une ligne reste un jour à l'ancien prix, c'est ce point qu'il faut rouvrir — le bouton
    rafraîchir reste le recours, et le remède serait une seconde relecture après un court délai.

17. **✅ Une modification depuis le mobile mène au nouvel ordre (2026-11-16).** La modification passe
    par un `batchModify` à une entrée, dont la réponse donne le nouvel oid. Éprouvé en réel sur un
    take-profit BTC loin du marché (déclencheur, pas un ordre limite), modifié **deux fois de suite**
    depuis sa page de détail, gateway local : chaque fois le toast « Hyperliquid replaced it with order
    … », la page sur le nouvel oid (`open`, nouveau déclencheur), et dans la pile Ionic aucune page de
    l'ancien ordre derrière elle — l'URL est bien remplacée. L'historique montre la chaîne
    607443428761 → 607450567413 → 607451222390, chaque ancien oid `canceled` à la milliseconde même
    où le suivant naît `open`. Un retour arrière ramène à la liste telle qu'ouverte depuis le chart
    (`?coin=BTC`), sans oid périmé. ⚠️ Jamais mesuré : une modification qui **s'exécute aussitôt**
    (`filled`) ; elle est traitée comme un ordre `order` exécuté, forme supposée identique.

    **Revu le 2026-11-20 : après une modification, retour à la liste.** Sur le téléphone, la page passée
    au nouvel oid affichait souvent un **statut vide**, « open » n'apparaissant qu'après un ou plusieurs
    rafraîchissements : `orderStatus` ne connaissait pas encore le nouvel oid, et la page ignorait cette
    réponse **en silence**, sous les champs de l'ancien ordre. Même retard qu'après une annulation (S8).
    Désormais la page dit « Order updated · new OID … » et revient à la liste, qui lit `frontendOpenOrders`
    (point 18), comme après une annulation ou le remplacement d'un trailing ; et un oid que `orderStatus`
    ne connaît pas se dit sur la page (`unknownOrderText`), sans champs ni statut. Pas de relecture
    automatique, par décision : la durée du retard n'est pas connue, et la liste a déjà la bonne réponse.
    Vu le même jour sur une vraie réponse `unknownOid` (oid 1, gateway local, connecté) à 360 px, en clair (6,20:1) et en sombre (6,11:1) ; le cas normal (trailing 610736354584) affiche `open` sans message. Le retour à la liste et son toast, déclenchés à la main, sans modification réelle.

18. **Un ordre posé depuis le mobile est listé dès la relecture qui suit l'écriture** (mesuré une
    fois, le 2026-11-16). La relecture du compte part à l'instant où `/exchange` répond, une seule
    fois ; si le listing suivait avec retard — le bot en a déjà vu un, cause non établie
    (`nest-trading-bot/docs/hyperliquid/live-check.md`, « Le listing … n'est pas un verdict ») —, le
    chart resterait sur l'état d'avant. Mesuré : take-profit BTC posé depuis Open Orders, gateway
    local, et le nouvel ordre présent dès cette relecture — `frontendOpenOrders` à +611 ms de la
    réponse, `historicalOrders` à +1636 ms ; trois relectures forcées à +2, +5 et +15 s n'ont rien
    changé. Aucune relecture supplémentaire n'est donc ajoutée. ⚠️ Une seule mesure, sans passer par
    le gateway du VPS. Piège rencontré en la faisant : dans `historicalOrders`, un ordre rempli ou
    annulé dans la milliseconde de sa pose porte `open` et son état final au **même**
    `statusTimestamp` — laisser gagner `open` comptait 62 ordres ouverts sur un compte qui en avait un.

19. **⚠️ Un prix entier de plus de cinq chiffres.** Au-dessus de 99 999, un BTC part à l'unité près
    (`123457`), par la règle partagée, depuis le 2026-12-23 ; avant, l'app l'arrondissait à cinq chiffres
    (`123460`). La doc d'Hyperliquid permet tout prix entier, mais aucun ordre réel ne l'a confirmé
    (`nest-hyperliquid-gateway/docs/tick-and-lot-size.md`). L'échec serait un refus, visible. À regarder au
    premier ordre BTC passé au-dessus de ce prix.

## Précédent

Le dernier risque refermé — une expression malformée faisant rejeter toute la requête
d'analyse, indicateurs compris — a été reproduit, mesuré et corrigé : voir
[watchlist/chart-overlays.md](watchlist/chart-overlays.md#une-expression-malformée-emportait-tout-le-reste).
Il vaut d'être relu comme exemple : le risque avait été écrit sans être vérifié, et la
vérification a montré qu'il était non seulement réel, mais doublé d'un diagnostic faux
affiché à l'utilisateur.
