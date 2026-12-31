# Chart Overlays

## Purpose

Le chart de la watchlist (`features/secure/watchlist/pages/watchlist-detail`) empile sept
couches sur une même échelle de temps. Elles n'ont ni le même propriétaire, ni le même
cycle de vie, ni la même façon d'être redessinées — et plusieurs des règles qui les
gouvernent ne se déduisent pas du code : elles ont été apprises en cassant quelque chose.

Ce document existe pour éviter de les réapprendre.

---

# Les couches

| Couche               | Propriétaire                    | Où                         |
| -------------------- | ------------------------------- | -------------------------- |
| Bougies              | la page                         | pane 0                     |
| Volume               | la page                         | pane 0, échelle dédiée     |
| Indicateurs          | `IndicatorOverlayService`       | pane 0 ou pane dédié       |
| Expressions          | `ExpressionsPaneService`        | pane 0 ou pane par échelle |
| Marqueurs de signal  | `StrategySignalsOverlayService` | sur la série de bougies    |
| Bande de positions   | `StrategyPositionsPaneService`  | pane dédié, index 1        |
| Ordres et exécutions | la page (`drawOverlay`)         | canvas séparé              |

Le volume vit sur le pane des bougies mais avec sa propre échelle (`priceScaleId: 'volume'`,
`scaleMargins: { top: 0.8 }`), ce qui le tasse en bas sans toucher à l'échelle des prix.

**L'axe des prix et le prix en tête montrent les décimales du marché**, lues dans les bougies (`candlePriceFormat`) :
trois pour `xyz:BRENTOIL`, aucune pour `BTC`. La librairie en montre deux partout si on ne lui dit rien, et 88,618 se
lisait « 88.62 » jusqu'au 2026-12-23. Le format est posé sur la série de bougies, la première de l'échelle : les
indicateurs et les expressions tracés sur les prix le suivent.

La règle d'Hyperliquid (`priceDecimals`, dans `hl-shared-types`) donne le même nombre, mesuré le 2026-12-23 sur 11 séries
de 9 marchés, HIP-3 et spot compris, et un test les confronte. Elle demande le `szDecimals` du marché, donc une lecture
de plus (20 de poids), qui peut échouer : on s'en passe pour afficher. Pour un prix qui part vers l'exchange, c'est elle.

⚠️ Les panes à part gardent les deux décimales par défaut : un MACD ou un ATR sur une paire à quelques centimes s'y
lit « 0.00 ». Lu dans le code, non corrigé.

---

# Ce qui est peint n'est pas ce qui est posé

Les sept couches ci-dessus vivent dans un `<canvas>`. **Rien dans le DOM ne décrit ce qui
est à l'écran** : un marqueur, une courbe ou une bande existent dans l'API du greffon bien
avant d'être dessinés — et parfois sans jamais l'être. C'est la seule partie de cette app
où une capture d'écran est une preuve plus forte qu'une requête DOM.

⚠️ Ce n'est pas une précaution de principe : elle a coûté **quatre tours de correctifs
inutiles** le 2026-10-14. Symptôme rapporté — aucune flèche d'entrée/sortie après un
passage 1H → 4H, alors que le chargement initial les montrait. Relevé dans le navigateur au
moment du défaut :

| ce qui a été vérifié             | résultat                                      |
| -------------------------------- | --------------------------------------------- |
| signaux rendus par la page       | 11, le bon compte                             |
| `markersPlugin.markers()`        | 11, aux bonnes dates                          |
| série porteuse                   | celle du chart affiché                        |
| pagination des bougies           | une seule page, pas de fenêtre tronquée       |
| coordonnées (`timeToCoordinate`) | 704, 1559, 1687 px sur 1838 de large — dedans |
| **flèches dessinées**            | **aucune**                                    |

Tout était juste sauf le dessin. Trois correctifs de plage se sont succédé — `fitContent`
écrasant la plage demandée, la plage perdue au redimensionnement, la réponse d'un intervalle
quitté qui repeignait — **tous réels, aucun n'étant la cause**. Chacun a été annoncé corrigé
sur la foi de coordonnées calculées, et chacun a été démenti à l'écran.

Ce qui a tranché : reposer **les mêmes marqueurs**, sans rien changer d'autre
(`setMarkers([...markers()])`), les fait apparaître. Donc ni leur contenu, ni leur position,
ni la fenêtre — **l'instant de la pose**. Posés dans le même tour synchrone que `setData`,
le greffon les retient et n'en dessine aucun ; reposés au cycle d'animation suivant, une
fois les bougies engagées, ils sortent. C'est ce que fait `renderCandles`, et c'est aussi
pourquoi la correction tient en un appel déplacé.

## Ce qui compte comme preuve

Pour une couche de canvas, une seule chose éprouvée : une **capture d'écran** du volet,
prise après le cycle d'animation. Les trois états qui distinguent ce défaut-là se vérifient
l'un après l'autre — chargement depuis la watchlist, aller-retour 1H → 4H, aller-retour
2H → 4H — parce que seul le second le faisait apparaître. ⚠️ Un relevé de pixels
(`getImageData` sur la bande attendue) serait l'équivalent automatisable ; jamais éprouvé
ici.

Et deux sondes qui rendent un faux chiffre :

- `timeToCoordinate(t) !== null` **ne teste pas la visibilité** — une coordonnée hors
  fenêtre est rendue comme une autre. Il faut `0 ≤ x ≤ largeur`, et cette sonde-là a
  produit un « 11 marqueurs à l'écran » qui ne voulait rien dire ;
- une coordonnée valide, elle, ne dit rien du **dessin** : c'est tout le défaut ci-dessus.

Pour le reste de l'app — un libellé, une puce, un bloc présent ou absent — la règle inverse
tient toujours : interroger le DOM plutôt que conclure d'une image (voir
[conventions.md](../conventions.md#vérifier-dans-un-navigateur)).

---

# Les règles de pane de lightweight-charts

Quatre comportements de la librairie, tous contre-intuitifs, tous rencontrés en
production.

## Un pane se supprime tout seul

Retirer la dernière série d'un pane **détruit le pane**. C'est
`_cleanupIfPaneIsEmpty`, et ce n'est désactivable qu'à la création :
`chart.addPane(true)` (`preserveEmptyPane`).

Conséquence directe : la séquence « je retire mes séries, puis je retire mon pane » est
un bug. Au moment du `removePane`, le pane n'existe déjà plus, l'index est périmé, et
l'assertion `Invalid pane index` **interrompt le rendu en cours** — le chart reste à
moitié dessiné, et le symptôme observé n'a rien à voir avec la cause (une bande qui ne
revient jamais après un toggle).

Les deux services à pane créent donc avec `preserveEmptyPane` et vérifient l'attache
avant de retirer :

```ts
const index = this.chart.panes().indexOf(pane);
if (index >= 0) this.chart.removePane(index);
```

## Un index de pane mis en cache devient faux

Corollaire du point précédent : quand un pane disparaît, les suivants se décalent. Un
`paneIndex` stocké au moment de créer une série pointe alors ailleurs.

`IndicatorOverlayService` documentait déjà le piège et le contournait en redemandant la
position à une série vivante (`series.getPane().paneIndex()`). Les deux services plus
récents ne l'avaient pas repris — d'où le bug ci-dessus. **Garder la référence au pane,
jamais son index.**

## `addPane` ajoute toujours à la fin

Il n'y a pas de « créer à la position N ». Un pane masqué puis réaffiché réapparaît donc
sous tout ce qui a été créé entre-temps, et l'ordre du chart dépend de l'historique des
toggles plutôt que d'une intention.

`pane.moveTo(index)` corrige après coup. La bande de positions se place ainsi en 1,
juste sous les bougies, quel que soit l'ordre de création.

## Les hauteurs sont des facteurs, pas des pixels

`pane.setHeight(px)` **ne tient pas**. Les panes se partagent une hauteur totale fixe, et
la répartition écrase la valeur proposée à la mise en page suivante. Le seul levier réel
est `pane.setStretchFactor(f)`, relatif : lire celui du pane 0 et exprimer les autres par
rapport à lui.

Et la hauteur totale, elle, ne vient pas du CSS qu'on croit : le `ResizeObserver` observe
`.chart-container`, qui n'a pas de hauteur propre — c'est le chart qui la lui donne.
Agrandir `.chart-wrapper` ne change donc rien au total ; cela ne fait que redistribuer.

---

# Où va une courbe : sur les bougies ou dans un pane

La question n'est pas esthétique. `EMA(9)` et `(EMA(20) + ATR(14))` sont des niveaux de
prix : les tracer ailleurs que sur les bougies cache la seule chose qu'on veut voir, leur
position par rapport au cours. `zscore(close, 200)` tient entre -3 et +3 ; posé sur des
bougies à 77 000 $, c'est une ligne plate collée au bas du graphe.

**Pour un indicateur**, la réponse est dans le catalogue : `IndicatorMetadata.overlay`.

**Pour une expression** (un opérande de règle, qui peut être composé), c'est
`strategies/domain/operand-scale.util.ts` qui tranche, à partir du même catalogue :
`overlay` pour un indicateur, `TransformMetadata.outputScale` pour une transformation.
Deux conventions y sont écrites :

- un prix plus une volatilité reste un prix (`SMA(20) + ATR(14)` est une bande) ;
- un prix divisé par un prix est un rapport sans unité.

Une constante est _neutre_ : elle n'a pas d'unité propre et hérite de l'échelle de ce que
sa condition lui compare. `2` face à un z-score va dans le pane du z-score ; `100000`
face à `close` va sur les bougies.

Ce que ce build ne reconnaît pas obtient **son propre pane**. Le choix est asymétrique et
délibéré : se tromper vers le pane coûte un peu de hauteur, se tromper vers l'échelle des
prix écrase les bougies.

Les expressions non-prix sont groupées par échelle, un pane par groupe — un z-score et un
percentile ne partagent jamais un axe.

---

# Valeurs indéterminées : un trou, pas un trait

Un indicateur classique ne produit rien tant qu'il n'est pas amorcé, puis produit toujours
un nombre. Une transformation glissante, elle, peut **redevenir `null` en plein milieu**
d'une série déjà amorcée : un z-score sur une fenêtre d'écart-type nul n'existe pas.

Filtrer ces points relierait les deux bords du trou par une droite, et cette droite se
lirait comme une valeur. `expression-series.util.ts` émet donc un point _whitespace_ (un
temps sans valeur) : le trait s'interrompt, et l'absence se voit.

Le compte affiché sur la puce ne retient que les trous survenus **après** le premier point
défini. L'amorçage — 199 points vides devant un `zscore` sur 200 bougies — est le
fonctionnement normal d'une fenêtre glissante ; le compter alarmait sur ce qui va bien et
noyait le seul cas qui mérite un regard.

Le rendu des indicateurs, lui, filtre encore les points non numériques. C'est sans
conséquence aujourd'hui (aucun indicateur mono ou multi-ligne ne produit `null` une fois
amorcé) mais le commentaire dans `indicator-overlay.service.ts` le signale : à revoir
explicitement le jour où un indicateur le ferait.

---

# Marqueurs de position

`buildStrategyMarkers` fusionne les positions de plusieurs stratégies en un seul jeu, parce
que lightweight-charts n'en accepte qu'un par série **et l'exige trié par temps
croissant** — deux stratégies entrelacées produisent mécaniquement des temps désordonnés.

**Ce sont les positions que la simulation a tenues, plus les signaux** (types partagés
0.38.0, `held-positions.util.ts`). Depuis que le bot rejoue la stratégie entière — latents,
stops, cibles —, la timeline des signaux ne dit plus ce qui s'est passé : une sortie par stop
n'a pas de signal, un signal de sortie retenu par `exitBehavior` n'est pas une sortie, et une
entrée par un latent n'en a pas non plus. Une flèche à l'entrée, une à **chaque** sortie (un
palier de cible, puis le reste) ; la bande de positions se lit sur les mêmes positions.
`signals` ne sert plus qu'au signalement d'une bougie encore en cours
(`forming-candle.util.ts`).

Un marqueur ne porte que deux informations, et les code deux fois plutôt qu'une :
la **couleur** identifie la stratégie ; la **position et la forme** disent entrée ou
sortie. La redondance est voulue.

Le côté long/short a quitté les marqueurs pour la bande de positions, qui le montre sur
toute la durée plutôt qu'au seul instant du signal. Une version précédente mettait le côté
sur la forme : une flèche haute au-dessus d'une bougie — sortie de short — se lisait de
travers.

Aucun libellé, délibérément. Une version antérieure écrivait « EMA/SMA cross EXIT LONG »
sur chaque marqueur ; sur un téléphone, deux stratégies et une trentaine de signaux
suffisaient à rendre le chart illisible.

---

# Le rapport de backtest

Sous le chart, le bouton « Backtest » ouvre un bloc compact par stratégie visible ; toucher
un bloc ouvre le rapport détaillé (`BacktestReportModalComponent`) : chiffres par côté, courbe
de performance, positions ouvertes, positions héritées, liste des trades.

**L'app ne calcule rien.** Le rapport est `AnalysisResponse.strategies[].report`, produit par
`buildBacktestReport` (trading-shared-types) **dans le bot**, sur la fenêtre demandée.
`watchlist/utils/backtest-display.util.ts` ne fait que choisir quoi montrer et arrondir pour
l'affichage — un chiffre recalculé ici pourrait diverger du bot en silence, un chiffre
arrondi ne le peut pas.

**La fenêtre demandée est calée sur la grille de l'intervalle** (`snapToCandleGrid`), et pas
pour faire joli. Elle se calculait en `Date.now() − n jours`, donc elle glissait à la
seconde : sa première bougie changeait à l'instant où l'horloge franchissait une ouverture,
et avec elle le **prix de référence de l'achat-conservation**, puisque le hold se mesure
depuis la clôture de cette bougie-là. Mesuré le 2026-10-14 sur BTC en 4 h, deux clôtures
consécutives s'écartent de **0,25 % en médiane et jusqu'à 1,25 %** — le `vs hold` sautait
donc d'un quart à la moitié de sa valeur sans qu'aucune bougie ne se soit fermée. Calé, le
saut arrive quand une bougie se ferme, en même temps qu'une nouvelle apparaît.

**La période mesurée peut être plus courte que demandé, et l'écran le dit** (types partagés 0.62.0, 2026-12-31).
Hyperliquid ne garde que les 5 000 dernières bougies d'un intervalle : 3M/15m en demande 8 640. Jusque-là le rapport
répétait la date demandée, et l'écran annonçait 90 jours pour 52 mesurés. Le bot avance maintenant le début à la première
bougie plus l'amorçage des règles, pour la stratégie et pour l'achat-conservation
(`nest-trading-bot/docs/trading/analysis-api.md`), et l'app le montre :

- un cadre `app-notice` jaune **au-dessus** des blocs du bandeau (`lateStartLines`) : « Measured over 51 d 20 h of the 90 d
  requested. », et jusqu'où remontent les bougies ; chaque stratégie est nommée quand plusieurs sont affichées, leur
  amorçage n'étant pas le même ;
- le même en tête du rapport, avec l'amorçage (`lateStartNote`), sous « Measured: Nov 9, 22:30 → Dec 31, 18:45 ». La ligne
  disait « Visible range » ; l'année s'y ajoute quand la période en couvre deux ;
- « Nothing could be measured » sur un marché trop récent : zéro trade n'y est pas un résultat.

La cause n'est pas affirmée : la limite des 5 000 bougies et un marché récent donnent la même série trop courte. ⚠️ Un bot
d'avant 0.62.0 n'envoie pas `lateStart` : l'écran ne peut alors rien signaler. Déployer le bot avant l'app.

⚠️ Ça ne fige pas les chiffres pour autant : la **dernière** bougie est en cours, sa clôture
bouge avec le prix, et l'écran le dit déjà. Seul le bord gauche est stabilisé. Et `1M` n'est
pas calé du tout — un mois n'a pas de durée fixe.

Ce que le rapport garantit, et que l'écran respecte :

- **la fenêtre affichée, rien d'autre** — un trade ouvert dans l'amorçage n'est pas
  compté ; une position ouverte avant la fenêtre et encore ouverte à son début est listée à
  part (« carried in ») et n'entre dans aucun chiffre ;
- **aucun arrondi au calcul** — rendement de chaque trade recalculé depuis les prix ;
- **taille constante, rendements additionnés** — ni levier, ni réinvestissement ;
- **courbe et drawdown à chaque bougie, pertes latentes comprises** — un trade descendu à
  −8 % puis refermé à +1 % a bien exposé à −8 % ;
- **un total, toujours** (types partagés 0.38.0) — la simulation tient une position à la
  fois, comme le bot, avec retournement : long et short ne se chevauchent plus, et le
  `total: null` qui le signalait a disparu avec le message « Long and short overlap ». La
  bande garde sa couleur ambre de chevauchement (`POSITION_COLORS.overlap`) comme garde : si
  elle réapparaît, la simulation a tenu deux côtés à la fois, et c'est un défaut à chercher ;
- **les anomalies de la simulation sont listées**, telles qu'elles se sont produites — une
  protection impossible à poser, un latent refusé en post-only, une ancre sans valeur —,
  jamais corrigées en silence ;
- **ce que la simulation a tranché seule est dit avant les chiffres** (`simulationNotes`) :
  combien de trades une convention a décidés (une bougie qui touchait le stop et la cible),
  combien de positions `exitBehavior` a retenues après un signal de sortie. Rien quand il n'y
  a rien à dire.

Les côtés affichés sont ceux sur lesquels le bloc **envoyé** peut tenir une position
(`blockSides` : signaux allumés, ou un latent actif) : « Short 0 trade » sur une stratégie
purement longue laisserait croire à un côté qui ne produit rien. Lus sur ce qui est parti, et
non sur la bibliothèque relue après coup — une paire du bot n'y est pas.

**Chaque sorte d'ordre que le bloc pose a sa ligne**, zéro compris (`blockOrderKinds`) :
`Limit entries`, `Stop-loss exits`, `Take-profit exits`. Un stop qui ne s'est jamais
déclenché est une information ; une sorte que le bloc ne pose pas n'a pas de ligne. Mesuré le
2026-11-26 sur une paire à stop et à cible sans latent : la question posée en bloc (« pose-t-il
des ordres ») affichait `Limit entries 0 0 0`, un zéro qui ne disait rien.

**Chaque trade dit comment il est entré et sorti — quand ça le distingue** (`positionHow`) :
`Signal entry · take-profit`, `Limit entry, 50% size · take-profit 50%, signal exit 50%`,
`… · by convention`. Le cas courant (signal, taille entière, sortie sur signal) n'a pas de
ligne : mesuré à 360 px le 2026-11-26, la colonne du trade fait **112 px**, et « Signal entry ·
signal exit » y prenait deux lignes sur **chaque** trade d'une stratégie à signaux seuls, pour
répéter la même chose. Pour un bloc qui pose des ordres, la liste dit ce que l'absence veut
dire (« A trade without a note entered and left on a signal. »).

## Backtester une paire du bot

Bot Strategies porte, dans les actions de chaque paire (glisser la ligne), un bouton
`stats-chart` : il ouvre le chart de la paire **à l'intervalle où le bot la fait passer**
(`?interval=4h&botPair=hyperliquid`), avec le backtest de ce que le bot exécute — latents et
protections compris, ce qu'un document de la bibliothèque ne porte pas.
`watchlist/utils/bot-pair-backtest.util.ts` en décide :

- **la paire se relit dans le compte** à l'ouverture du chart, jamais depuis le lien : ce qui
  est backtesté est ce que le bot exécute **maintenant** ;
- **chaque refus est dit** — au toucher dans Bot Strategies (un toast), sous la bande de puces
  dans le chart si la paire a changé entre-temps : paire introuvable, forme ancienne, stratégie
  codée en dur ou qui ne fait que protéger (`backtestabilityOf`), intervalle sans bougies
  (`candleIntervalOf`). Un chart ouvert sans backtest se lirait comme « aucun trade » ;
- **seulement à son intervalle** : sur un autre, la paire n'est pas envoyée et une note le dit
  (« Bot strategy runs on 4H candles on the bot. Switch to 4H to backtest it. »). La même
  stratégie sur d'autres bougies est une autre stratégie ;
- **rien n'est enregistré** : ce n'est pas une référence de la watchlist, sa puce disparaît
  avec la page, et ses opérandes ne sont pas proposés comme expressions ;
- **son nom est `Bot strategy`** : `strategy.name` est, pour une stratégie à règles, le nom
  du **type** (« Advanced Logical Rules », relevé sur le compte le 2026-11-26), le même sur
  toute paire, et il tronquait le titre de la modale à 360 px ;
- **sa couleur évite celles des stratégies attachées** (`strategyColorAvoiding`) : mesuré le
  2026-11-26, son id et celui de la Basic HMA 9X21 tombaient sur la même couleur, et la couleur
  est le seul identifiant des marqueurs. Les documents de la bibliothèque gardent
  `strategyColor`, qui ne doit pas changer d'un chart à l'autre.

Vérifié le 2026-11-26 dans le navigateur, à 360 px, en clair et en sombre, sur `xyz:BRENTOIL`
en 4 h, avec une paire de test désactivée (HMA 9/21, stop et cible à 1,5×ATR sur le long),
retirée ensuite : 5 trades dont une sortie par cible, `Time in position` 74 % contre 99 % pour
la même stratégie sans protection. Contraste du bouton : 17,36:1 en clair, 10,78:1 en sombre.

**Toucher un trade** referme la modale et recentre le chart principal dessus
(`tradeFocusRange` : la moitié de la durée du trade de chaque côté, au moins dix bougies),
là où ses bougies, ses marqueurs et sa bande de position se lisent ensemble. La plage peut
remonter dans l'amorçage pour une position héritée : ces bougies sont dessinées, seulement
hors de la fenêtre par défaut.

La courbe vit dans un petit chart à part (`EquityCurveComponent`), pas dans un pane du chart
principal, dont la hauteur est déjà rationnée. Son dernier point est signalé provisoire
quand il tombe sur la bougie en cours.

Elle montre **toute** la période, et c'est `minBarSpacing` qui le permet : par défaut, lightweight-charts ne descend pas
sous un demi-pixel par point, et `fitContent` ne montrait que la fin sans le dire — mesuré le 2026-12-31 à 360 px, 548
points sur 4 978, soit 6 jours sur 52, et ce chart ne se défile pas. Le chart principal a la même limite, mais il se
défile et ses dates se lisent.

**La référence à battre est tracée avec la stratégie** (types partagés 0.33.0) : une
quatrième courbe, grise et pointillée, l'achat-conservation sur la même fenêtre. « Ne rien
faire » est ce qu'une stratégie doit dépasser pour exister, et une courbe qui monte seule à
l'écran se lit comme un succès même quand le cours qu'elle suit a fait mieux. Elle vient de
`equity[].hold` : l'app ne la calcule pas, comme le reste.

Le tableau porte `Buy and hold` juste sous `Realized, net of fees` — **une seule valeur
étalée sur les colonnes**, parce que la référence n'a pas de côté. ⚠️ Et non une colonne de
plus : mesuré à 360 px, le tableau occupe 328 px avec trois colonnes de valeurs déjà à leur
largeur minimale ; une quatrième déborderait ou écraserait les libellés. Vérifié à 360 et
411 px, les onze lignes tiennent chacune sur une seule.

Deux lignes l'accompagnent : `Time in position` (l'union des deux côtés, héritées comprises)
et `Payoff ratio` (par côté, `—` quand un des deux manque). Le bandeau, lui, porte l'écart :
`-0.88% vs hold`, en **points** parce que les deux chiffres comparés sont déjà des
pourcentages.

**L'écart compte la position encore ouverte** (`holdGap`, 2026-12-31), parce que la référence est valorisée à la dernière
bougie. Il ne comptait que les trades fermés, et se trompait donc du résultat de cette position, dans un sens ou dans
l'autre. Mesuré ce jour-là, croisement HMA 9/21 :

| cas                  | trades fermés | position ouverte | achat-conservation | écart avant | écart |
| -------------------- | ------------: | ---------------: | -----------------: | ----------: | ----: |
| `BTC` 1W/1D          |          0,00 |            −2,88 |               0,47 |       −0,47 | −3,35 |
| `BTC` 3M/1D          |        −21,92 |            −2,88 |             −41,50 |       19,58 | 16,70 |
| `xyz:BRENTOIL` 3M/4H |          7,06 |             3,07 |             −12,08 |       19,13 | 22,20 |

Le rendement en tête reste celui des trades fermés, comme `Realized, net of fees` dans le tableau ; la position ouverte
s'écrit à côté (`+0.07% open`), et l'écart le dit (`vs hold, open included`) : les trois chiffres se recoupent. C'est aussi
le bout de la courbe du bot (`equity.at(-1)`), vérifié sur cinq cas. Freqtrade compte de même les « left open trades » dans
son total ; TradingView ne retranche la référence que du « Net PnL ». Les deux lus en brut le 2026-12-31.

**La ligne dit sur quoi elle porte** (`measuredSpan`) : `15m · Dec 24, 22:30 → Dec 31, 22:30 · 673 candles`. Une paire en
4H s'ouvre sur une semaine, soit 43 bougies, et rien ne le disait. L'intervalle est celui de la **requête** qui a produit
le rapport, pas celui du sélecteur, déjà passé au suivant pendant un chargement.

⚠️ **Le hold est brut de frais**, comme chez TradingView (« Buy & hold return ») et
Freqtrade (`market_change`). L'écart avantage la référence, donc désavantage la stratégie :
une asymétrie conservatrice, que la note des limites chiffre (`0.09%` d'aller-retour épargné
au palier de base) plutôt que de la taire.

✅ **Le palier appliqué est celui du marché, depuis le 2026-10-15.** Un marché HIP-3 — ceux
dont le nom porte un préfixe de dex, `xyz:BRENTOIL` — ne paie pas le palier du dex principal :
il paie le palier du compte multiplié par l'échelle de son déployeur, et par 0,1 de plus s'il
tourne en _growth mode_, **des deux côtés**. Mesuré sur 62 remplissages réels du dex `xyz`
(`nest-trading-bot/docs/hyperliquid/live-check.md`) : **0,0090 %** en taker et **0,0030 %**
en maker. `POST /analysis` lit désormais `deployerFeeScale` et `growthMode` dans la méta du
dex (point 11 de `nest-trading-bot/docs/known-gaps.md`), et le rapport porte le taux du marché :
mesuré, `xyz:BRENTOIL` rend `0,009 %` et `BTC` `0,045 %` en taker. L'app n'a rien changé — elle
lit le palier dans le rapport, c'était le but. Depuis les types partagés 0.38.0 c'est
`BacktestReport.fees`, **maker et taker** : un latent remplit en maker, un signal, un stop et
une cible en taker, et la note les nomme tous deux (« Net of 0.003% maker / 0.009% taker per
side », relevé sur `xyz:BRENTOIL` le 2026-11-26). Avant cette date le rapport
facturait 0,045 % partout : cinq fois trop sur un HIP-3 en growth mode, deux fois trop peu
sans.

⚠️ Si la méta du dex est indisponible, la route répond une erreur (502) plutôt que de replier
sur le taux du dex principal : le repli donnerait un net faux d'un facteur 2 à 5, annoncé
comme exact. L'écran de backtest d'un marché HIP-3 est donc indisponible tant que le gateway
ne sert pas la méta. Reste non modélisé : le ×0,9 du taker sur collatéral aligné, et le palier
du compte. La page des remplissages donne, elle, les chiffres mesurés et marque les lignes
concernées d'une puce `HIP-3`.

**Trois lectures d'un même creux**, dans le tableau, parce qu'un seul chiffre ne répond pas
à trois questions (types partagés 0.31.0) :

| ligne                    | ce qu'elle répond                                                |
| ------------------------ | ---------------------------------------------------------------- |
| `Max drawdown, net`      | le pire creux traversé, sur les clôtures                         |
| `Max drawdown, intrabar` | le même, au pire instant de chaque bougie — jamais moins profond |
| `Below its peak now`     | le recul où le compte est **encore**, à la dernière clôture      |

TradingView publie les deux premières côte à côte, Freqtrade la troisième (« Current
drawdown »). ⚠️ L'intra-bougie est une **borne inférieure** et la note des limites le dit :
son sommet est lu sur les clôtures, parce qu'apparier un plus haut et un plus bas dans une
même bougie supposerait un ordre que l'OHLC ne donne pas.

⚠️ Le « jamais moins profond » de la deuxième ligne a été **faux à l'écran** : les types
partagés 0.31.0 lisaient le sommet sur la courbe adverse, et une mèche sous la bougie du
sommet l'abaissait autant que le creux. Mesuré sur BTC le 2026-10-14, cette page affichait
`-2.41%` d'intra-bougie sous un `-2.86%` de close-to-close. Corrigé en 0.31.1 ; la leçon
tient en une ligne : une courbe partout plus basse ne donne pas un drawdown plus profond.

**Sous la courbe, le « quand »** : « When the max drawdown happened » date le sommet et le
creux de chaque colonne et donne la durée entre les deux (`drawdownWindow`,
`formatDuration`). La profondeur seule ne permet pas de décider — 12 % perdus en trois
heures et les mêmes 12 % perdus en trois mois ne disent pas la même chose d'une stratégie —
et c'est bien cette durée que Freqtrade (« Drawdown start / end / duration ») comme
TradingView (« max drawdown duration ») publient à côté du chiffre. Le bandeau compact, lui,
n'a la place que pour la durée : `DD -12.34% over 2 d 12 h`.

**Puis « Still under water »** (`underwaterWindow`) : depuis quel sommet, et depuis combien
de temps, pour les seules colonnes encore en dessous. Sans pourcentage — le tableau le porte
déjà, et le même chiffre à deux endroits fait chercher une différence qui n'existe pas.
Quand plus personne n'est sous l'eau, la section l'**écrit** au lieu de disparaître : une
section absente se lit comme une donnée manquante, alors que c'est une bonne nouvelle.

Deux formulations valent une explication :

- **« Range start »** au lieu d'une date — le sommet est planché au capital intact depuis
  les types partagés 0.30.0, donc `peakTime` vaut `null` quand la courbe n'est jamais
  remontée à ce capital. Ce n'est pas une absence de sommet : c'est un sommet qu'aucune
  bougie n'a touché, et l'écran y substitue le début de la fenêtre plutôt que de dater la
  baisse de 1970 ;
- **« within one candle »** au lieu d'une durée — sommet et creux au même instant. Le cas
  courant est une position ouverte sur la première bougie de la fenêtre, dont le frais
  d'entrée fait passer la courbe sous le capital intact avant tout autre point.

## Ce que le backtest ne dit pas

Le rapport vient de `POST /analysis`, qui fait tourner le **même** moteur que le bot en live
(`StrategyEngineService.execute`). Les signaux sont donc bien ceux que le bot produirait sur
ces bougies. La simulation s'écarte pourtant du live sur plusieurs points, écrits sous les
chiffres (`BACKTEST_LIMITS`) parce qu'ils se lisent sinon comme « ce que la stratégie
aurait rapporté » :

| Écart                                                            | D'où il vient                                                  |
| ---------------------------------------------------------------- | -------------------------------------------------------------- |
| trades au prix de clôture de la bougie du signal                 | le moteur ; le bot, lui, exécute **30 s après** cette clôture  |
| ni funding, ni slippage                                          | la simulation ; les **frais**, eux, sont comptés depuis 0.27.0 |
| TP/SL (`protective`), ordres latents, `exitBehavior` non simulés | `/analysis` ne reçoit que les règles                           |
| taille constante, rendements additionnés                         | le rapport ; ni levier ni réinvestissement                     |

**Les 30 secondes, chiffrées.** C'était la dernière étape ouverte de « rendre la simulation
digne de confiance », et elle se solde par une limite écrite plutôt que par un moteur
d'exécution. Mesuré le 2026-10-14 sur **162 signaux réels** d'un croisement HMA (BTC, ETH,
SOL, 15 min, 3 jours), en comptant l'écart dans le sens qui dessert le trade — un achat
souffre d'une hausse, une vente d'une baisse : **+1,53 point de base en moyenne** par
exécution, IC 95 % `[0,22 ; 3,00]`, t = 2,14, et **50,6 %** d'exécutions défavorables. Le
biais existe, et il est petit devant son bruit (écart-type 9,13) ; la médiane, elle, vaut
+0,39.

⚠️ La mesure porte sur **+60 s** — Hyperliquid ne sert rien sous la minute. Si la dérive
s'accumule linéairement, le chiffre à +30 s vaut plutôt **0,8 point de base** ; c'est une
inférence. Projeté sur 302 trades, 4 à 9 points de rendement, contre **27 points** pour les
frais déjà comptés.

Pourquoi ne pas corriger : il faudrait une seconde série de bougies d'une minute à chaque
backtest (24 requêtes pour 500 bougies de 4 h, contre la règle qui passe avant tout), pour
un biais dont le **signe dépend du type de stratégie** — un croisement de moyennes est du
momentum, le prix continue dans le sens du signal ; un retour à la moyenne irait plausiblement
dans l'autre sens. Et s'aligner sur l'ouverture de la bougie suivante, comme Freqtrade
(« Entries happen at open-price ») et TradingView, ne déplacerait les chiffres que de **0,12
point de base** : sur un marché continu, `open(T)` vaut `close(T−1 min)`, au tick près dans
33 à 42 % des cas. Méthode complète : `nest-trading-bot/docs/trading/execution-price-gap.md`.

Les deux écarts que corrigeait l'étape B — trades de l'amorçage comptés, long et short
additionnés alors que le bot ne peut pas tenir les deux — sont traités par le rapport
lui-même. Le prix d'exécution relève de l'étape 3 côté bot (voir le
[roadmap](../roadmap.md#rendre-la-simulation-digne-de-confiance)).

## Un signal sur la bougie en cours est provisoire

La dernière bougie reçue n'est généralement pas close : son `close` est le dernier prix
échangé. Une condition vraie à cet instant peut ne plus l'être dix minutes plus tard, et
le marqueur disparaître au rafraîchissement suivant — sans rien pour le distinguer d'un
signal acquis.

`forming-candle.util.ts` le détecte (une bougie ouverte à `t` est close dès que
`now ≥ t + intervalle`) et la page nomme, sous la bande de puces, les stratégies qui ont un
signal dessus. Le jugement est figé au retour de la réponse : si la bougie se ferme pendant
que la page reste ouverte, l'avertissement persiste jusqu'au rechargement suivant, ce qui
pèche du côté sûr.

⚠️ `now` est l'horloge de l'appareil. En avance, elle ferait juger close une bougie qui ne
l'est pas, et tairait l'avertissement. `AnalysisCandle` ne porte pas d'heure de clôture
servie par le bot qui permettrait de s'en passer.

Le défaut de fond est côté bot, qui décide lui aussi sur cette bougie — voir
[roadmap.md](../roadmap.md#le-bot-décide-sur-une-bougie-qui-nest-pas-close).

---

# Ce qui déclenche un appel réseau

Le patron est le même pour les indicateurs, les stratégies et les expressions :

> **la requête porte tout ce qui est attaché ; la visibilité ne filtre que l'affichage.**

Basculer une puce ne coûte donc aucun aller-retour — les séries sont en cache et
`apply*Visibility()` les redessine. Deux exceptions, toutes deux dans le même sens :

- cocher une expression **nouvelle** déclenche un fetch, puisqu'elle n'a jamais été
  demandée sur cette fenêtre ;
- rendre visible une stratégie **sans résultat en cache** aussi, pour la même raison.

**Le choix entre l'analyse et les bougies nues se lit sur la requête** (`askedOfBot`) : si elle
porte quelque chose, elle part au bot ; sinon, les bougies viennent d'Hyperliquid. Une condition
écrite à part la doublait jusqu'au 2026-12-31, et s'en était écartée deux fois : une paire du bot
ouverte seule n'était jamais backtestée, sans un mot, et un indicateur masqué pendant un
changement d'intervalle ne se traçait plus une fois réaffiché, sa puce pourtant allumée.

Une stratégie qui ne passe pas `isLocallyExecutable` est attachée mais **pas envoyée**
dans `strategies[]` : le serveur rejetterait la requête d'analyse entière, emportant
aussi les indicateurs.

Ses expressions, en revanche, partent quand même — déboguer une règle que la validation
refuse est précisément le moment où on en a besoin, et l'échec est le plus souvent
structurel (branche vide, côté absent) alors que les opérandes, eux, sont corrects.

## Une expression malformée emportait tout le reste

Le risque a été reproduit, mesuré, et corrigé. `POST /analysis` valide `expressions[]` en
bloc (`assertExpressionsAreValid`) et **rejette la requête entière** si un seul opérande
est incohérent. Une expression fautive faisait donc disparaître les indicateurs du chart,
qui n'y étaient pour rien — et le repli annonçait « the analysis service did not
respond », alors que le service avait répondu en nommant le coupable.

Deux garde-fous, parce qu'aucun des deux ne suffit seul.

**Ne pas envoyer ce qu'on sait malformé.** `isOperandLocallySound` applique la même
partition qu'ailleurs : une valeur _malformée_ (un `number` qui n'en est pas un, un offset
négatif) est un verdict dont ce build est certain, donc l'opérande n'est pas joint à la
requête. Une valeur _non reconnue_ ou dépendante du catalogue part quand même — se taire
là reviendrait à décider à la place du serveur.

L'expression n'est pas escamotée pour autant : elle reste listée, marquée, non cochable,
avec la raison écrite. Une courbe qui manque sans explication serait le défaut qu'on
cherche à éviter, pas sa correction.

**Dire la vérité quand le bot refuse.** Un `4xx` porte un rapport d'anomalies ; le repli
le cite désormais (« the bot refused the request: Unknown indicator … ») au lieu
d'accuser le réseau. La décision vit dans `overlay-failure.util.ts`, à part et testée : un
`5xx` ou une absence de réponse ne sont pas des refus, il n'y a rien à corriger dans la
requête.

C'est ce qui couvre les cas que la prévention laisse passer **volontairement**, et il y en
a deux — la même raison de part et d'autre. Un indicateur inconnu de ce build part dans
une expression, parce que le bot le connaît peut-être ; et une stratégie qui le contient
passe `isLocallyExecutable` pour la même raison, donc part aussi dans `strategies[]` où
`assertStrategiesAreUnambiguous` la refusera. Dans les deux cas le client a eu raison de
ne pas trancher, et le message dit ce qui s'est passé.

## Trois intervalles que le backtest ne sait pas lire

**8H, 12H et 3D sont de vraies bougies d'Hyperliquid** — mesuré le 2026-10-14 sur le
gateway : 8 h exactement, grille alignée sur 00:00 / 08:00 / 16:00 UTC pour la première, 3
jours exactement pour la dernière. Mais `ChartInterval`, le jeu de codes que `POST /analysis`
accepte, n'en porte aucune : c'est une liste de fournisseur de chart, qui contient au
passage cinq codes qu'Hyperliquid ne sert pas (`'2'`, `'10'`, `'45'`, `'180'`, `'3M'`).

⚠️ `toChartInterval` rabattait ces trois-là sur `'60'` — **une heure** — avec un
`console.warn` pour seule trace. Mesuré dans le navigateur : sélectionner 8H affichait 253
bougies d'une heure **et le backtest d'une heure avec**, sous une étiquette 8H. Le pire des
cas sur un écran qui sert à décider, et il dépendait de ce qui était attaché : sans
stratégie ni indicateur, le même bouton affichait les vraies bougies 8h, puisque ce
chemin-là (`fetchViaCandles`) ne passe pas par l'analyse.

Depuis, `chartIntervalFor` rend `null` au lieu d'un intervalle inventé, et la page
court-circuite l'analyse : vraies bougies, aucune surcouche, et le toast le dit — « Chart
loaded without indicators — the bot cannot analyse 8H candles. » Le cache des résultats est
vidé au passage, donc aucun bilan d'un autre intervalle ne survit sous ces bougies.

Lever la limite demanderait d'étendre `ChartInterval` (`'480' | '720' | '3D'`) dans les types
partagés, le mapper du bot et cette table. Ça ne donnerait que le **backtest** : le bot
n'automatise que `'15' | '60' | '240' | '1D'` (`PASS_SCHEDULES`), et la configuration des
paires ne propose que ces quatre-là, lus du catalogue serveur.

## Un refus est un état, pas un événement

Il reste vrai tant que la configuration ne change pas, alors qu'un toast est fait pour un
événement. Sans précaution, chaque rechargement — un changement d'intervalle, un retour au
premier plan — en empilait un de plus : trois toasts de 6 s présentés à la suite se lisent
comme un seul qui ne part jamais, et finissent par masquer l'app. Ils survivaient même à la
navigation, un message sur le chart de BTC restant affiché par-dessus la watchlist.

Le motif n'est donc annoncé qu'**une fois par occurrence** : un motif identique ne se
réannonce pas, un succès réarme l'annonce, un seul toast existe à la fois, et il est
refermé en quittant la page. Mesuré : un toast de 0 à 6 s, trois rechargements sans
nouvelle annonce, puis une annonce de nouveau après un chargement réussi.

## Sans bougie, le chart se vide

Quand ni le bot ni Hyperliquid ne rendent de bougies, rien de la fenêtre précédente ne reste
(`failChart`) : bougies, prix, indicateurs, signaux, backtest. Un cadre `app-notice` prend la
place du chart et donne la raison (`chart-failure.util.ts`) :

- **la lecture a échoué** : en rouge, avec la raison des pages de liste (`loadFailureReason`) et
  un bouton Retry ;
- **Hyperliquid a répondu, et il n'a rien** sur cette période : en gris, sans Retry. Ce n'est pas
  une panne.

Vu le 2026-12-25 avant cette règle : les bougies et le backtest du 2H restaient sous un sélecteur
en 30m, et l'erreur s'écrivait sous le chart, hors de l'écran.

Trois conséquences dans le code :

- **le numéro du chargement se lit avant tout le reste** : la réponse vide d'un intervalle quitté
  posait une erreur sur le chart qui l'avait remplacée ;
- **la plage demandée s'oublie avec les bougies** : sans elles, `setVisibleRange` lève « Value is
  null », et le redimensionnement suivant la redemandait ;
- **« Chart loaded without indicators » ne s'annonce que si des bougies sont à l'écran**, et sur
  l'intervalle qu'on regarde.

⚠️ Un tirer-pour-rafraîchir raté vide aussi le chart, alors qu'une page de liste garde son contenu
et dit de quand il date. Retry le ramène depuis les caches quand ils sont encore valables.

---

# Fraîcheur : ce qui sert le cache, ce qui le passe

Ce chart est l'écran le plus visité de l'app : la plupart de ses chargements se servent des
caches, au prix de données un peu anciennes. Deux moments seulement exigent l'état réel, et
ce sont ceux-là qui passent les caches. Établi le 2026-11-15.

| Moment                                         | Bougies               | Ordres et fills du compte                                 |
| ---------------------------------------------- | --------------------- | --------------------------------------------------------- |
| ouverture, changement d'intervalle ou de plage | caches                | lus à la construction du cache, puis ≤ 1/min              |
| retour sur la page (pile Ionic), premier plan  | non relues / caches   | relus après une minute, ou si le dex ou la période change |
| **écriture au compte** depuis l'app            | non relues            | **relus tout de suite**                                   |
| **bouton rafraîchir, tirer-pour-rafraîchir**   | **relues sans cache** | **relus tout de suite**                                   |

**Les cartes de la watchlist** suivent la même règle, sur leurs bougies seules : lues à la création, au retour au
premier plan et quand leur intervalle change, depuis le cache ; relues sans cache quand on **tire la liste**. Une
lecture par carte (22 de poids au plus) : le délai entre deux relectures forcées s'allonge donc avec la liste, 10 s
jusqu'à quatre cartes, 22 s pour dix, pour ne jamais prendre plus de la moitié de la limite de l'IP
(`watchlistRefreshCooldownMs`). Un geste fait trop tôt le dit : « Prices were just requested. Pull again in 6 s. »
Jusqu'au 2026-12-22, tirer la liste ne relisait que le compte, et les prix restaient, sans un mot.

**Les caches.** Deux caches de bougies, à la même règle — un quart d'intervalle, 15 s au
moins (15 min en 1H, 6 h en 1D) : celui du mobile (`HyperliquidCandleService`, chart sans
surcouche) et celui du bot (`HyperliquidApiService.getCandleSnapshot`, derrière
`POST /analysis`). Les ordres et fills vivent dans `HyperliquidCacheService`, relus au plus
une fois par minute sur les chemins ordinaires.

**Une écriture relit sans attendre.** `HyperliquidGatewayService` signale chaque `place`,
`modify` et `cancel` à `AccountActivityService`, **quelle qu'en soit l'issue** : un modify
refusé peut avoir annulé l'ordre d'origine (mesuré, `nest-trading-bot/docs/hyperliquid/live-check.md`),
une réponse perdue laisse l'état inconnu. Le cache des ordres, s'il existe, relit les trois
sources. Le signal passe par un service à part parce que le cache lit dès sa construction :
l'injecter dans le gateway aurait coûté trois lectures à chaque formulaire d'ordre.

**Le rafraîchissement forcé l'est vraiment.** Avant le 2026-11-15, le bouton rappelait le
chargement ordinaire : caches servis, ordres jamais relus. Il passe désormais les deux caches
de bougies et relit le compte. Côté bot, la demande est un champ du corps,
`AnalysisRequest.fresh` (types partagés 0.35.0). Le bot **revalide** (relit, puis range sous
la même clé) au lieu de contourner : un aller-retour d'intervalle juste après ne ramène pas
les bougies d'avant. Mesuré dans le navigateur le jour même : un appui sur rafraîchir =
1 `candleSnapshot` (ou 1 `/analysis` avec `fresh`) + 3 lectures du compte ; le journal du bot
montre la relecture des bougies sur une clé encore en cache.

Pourquoi un champ et pas l'en-tête `Cache-Control: no-cache`, essayé le même jour puis
abandonné avant d'être publié : un bot qui ne connaît pas l'en-tête l'**ignore** et sert son
cache sans rien dire, alors qu'un champ inconnu est **refusé** (`forbidNonWhitelisted`). Le
champ échoue bruyamment, l'en-tête en silence. Le bot rend la valeur brute du corps à
`@IsBoolean` (`@Transform`) : la conversion implicite de sa `ValidationPipe` faisait passer
`fresh: 'yes'` (mesuré, 201), et `'false'` aurait valu `true`.

**L'âge des bougies se voit.** Sur la ligne du prix, à droite, une horloge et « 21:45:12 » :
l'heure de lecture des bougies affichées, ou « 14 Nov 23:10 » si ce n'est pas aujourd'hui (le
cache 1D vit jusqu'à 6 h). Un libellé caché, « Candles read at », la nomme pour un lecteur
d'écran ; l'icône est muette.
Une heure plutôt qu'un âge, qui vieillirait à l'écran. Sur le chemin `/analysis`, elle vient
de `AnalysisResponse.candlesAgeMs` — l'âge mesuré par le bot sur **sa** propre horloge,
ramené sur celle du téléphone (`reçu à − âge`) sans jamais comparer les deux. Sur le chemin
des bougies nues, c'est l'heure de réception rangée avec le cache du mobile. Voir
`candle-age.util.ts`.

**Et ce qu'elle a de suspect se dit**, en rouge sous les puces :

- un rafraîchissement forcé servi avec des bougies de plus de 10 s
  (`FRESH_READ_MAX_AGE_MS`) — « Refresh asked for new candles, but the bot sent older ones ».
  Mesuré : une relecture suivie d'effet rend `candlesAgeMs: 0` avec une EMA 9 ; le cache du bot,
  lui, rendait 100 721 ms à une ouverture ordinaire. Le seuil sépare largement les deux ;
- un bot qui ne rend pas `candlesAgeMs` (antérieur à 0.35.0) — pas d'heure affichée, et un
  message qui le dit, plutôt qu'une heure devinée.

Les deux messages ont été provoqués dans le navigateur en réécrivant la réponse du bot.
Contrastes mesurés : l'heure et son icône à 6,00:1 en sombre et 6,37:1 en clair, le message à
6,11:1 et 6,20:1.

**Toujours une ligne.** Une première version laissait l'heure (« as of 21:45:12 ») passer sous
le prix quand la place manquait : à 360 px en 1W (« −14.27 % (−10833.00) »), l'en-tête prenait
18 px de plus. L'horloge et l'heure seule tiennent en 63 px, et l'en-tête garde ses 56 px. Si un
prix à six chiffres et une variation à cinq ne laissent plus la place, c'est la **variation
absolue** qui s'abrège, avec des points de suspension visibles : le prix, le pourcentage et
l'heure restent entiers. Éprouvé à 360 px en imposant « 104250.00 » et « +123.45 % (+57616.50) »
avec une heure datée : une ligne, l'absolu tronqué, rien ne déborde.

**Dix secondes entre deux forçages** (`mayForceRefresh`). Avec surcouches, forcer fait lire
les bougies par le gateway, dont l'IP est celle du bot de trading. Dans ce délai, le cache sert
des données de moins de 10 s — celles qu'on vient de recevoir. Un forçage qui suit un échec
passe toujours.

**Une lecture du compte en échec se dit** sous les puces (« Could not load order lines… »).
`resource.value()` lève sur une erreur : le chart restait sans lignes, ce qui se lisait
« aucun ordre ». Contraste du message mesuré à 6,11:1 en sombre et 6,20:1 en clair, 360 px
sans débordement.

**Le compte fait partie de la clé** des lectures : en changeant de compte puis en rouvrant un
chart dans la minute, le chart du compte B portait les ordres et fills du compte A.

**Une paire spot se cherche sous le nom de l'exchange.** Mesuré le 2026-12-22 sur des comptes publics :
`frontendOpenOrders`, `historicalOrders` et `userFills` rendent `@107`, jamais `HYPE/USDC` (`PURR/USDC` est la
seule paire qui garde son nom). Le cache comparait les deux noms tels quels, et le chart d'une paire spot ouvert
depuis la watchlist n'avait ni ordre ni exécution, sans le dire. Il lit désormais le nom de protocole
(`HyperliquidMarketService.findProtocolName`, sans requête pour un perp) et compare par **égalité exacte**. Un nom
illisible, ou une paire que `spotMeta` ne liste pas, se dit au même endroit : « Could not load the name
Hyperliquid gives this pair… ». Le bouton des ordres ouverts passe ce même nom à la liste, qui s'ouvrait vide sous
`HYPE/USDC` ; s'il ne peut pas être lu, elle s'ouvre sans filtre.

**Le cache ne sélectionne qu'une paire, la pile Ionic garde plusieurs charts.** `ngOnInit` ne rejoue pas quand on
retrouve un chart resté dans la pile, par un retour ou en y repassant par une liste. Constaté dans l'app le
2026-12-22 : le chart `xyz:BRENTOIL` retrouvé après celui de `BTC` avait perdu ses 9 exécutions, et son badge
comptait les ordres de `BTC`. La page redemande donc sa paire à chaque entrée (`ionViewWillEnter`), avec son dex et
sa période d'exécutions, et ne dessine un snapshot que s'il porte **sa** paire. Un retour ne relit que ce qui
change : rien entre deux paires du même dex et de même période, les ordres ouverts seuls si le dex change, les
exécutions seules si la période change ; les trois passé la minute. Une paire que le cache refuse (un outcome) se
dit : « Your orders and fills on this pair are not shown… ».

**La relecture n'arrive pas trop tôt** : `historicalOrders` reflète déjà l'action quand
`/exchange` a répondu. Éprouvé en réel le 2026-11-15 — un ordre limite posé, modifié puis
annulé depuis Open Orders, la ligne du chart à jour à chaque retour, sans rafraîchir. ⚠️ Un
constat à l'écran sur une séquence, sans délai mesuré : voir
[roadmap.md](../roadmap.md#à-éprouver-en-réel--ce-quaucun-double-ne-peut-établir), point 16.

⚠️ Les lignes d'ordres viennent de `historicalOrders`, le badge de `frontendOpenOrders`. Si
l'historique est plafonné (2000 ordres selon la doc, **pas relu en brut**), un vieil ordre
encore ouvert pourrait être compté dans le badge sans être dessiné.

# Quitter un chart : les surcouches d'abord, le chart ensuite

`chart.remove()` annule le dessin prévu, mais n'empêche pas d'en planifier un autre. Sur un chart **avec axes**, tout
appel ultérieur (`detach`, `setData`, `setMarkers`, `fitContent`, `applyOptions`) dessine sur un canvas libéré, et
lightweight-charts 5.2.0 lève « Object is disposed » à l'image suivante, sans rien de l'app dans la pile. Mesuré dans le
navigateur le 2026-12-22, appel par appel ; un chart **sans axes** (cartes de la watchlist, `mini-chart`) n'y est pas sujet.

`ngOnDestroy` appelait `strategySignals.reset()`, qui détache les marqueurs, après `remove()`. L'erreur ne sortait que si
aucun dessin n'était en attente à cet instant : un retour simple passait, un chart caché dans la pile puis retiré par le
menu échouait. L'ordre est donc : surcouches, puis `remove()`. Et la page quittée change de `loadToken` : une réponse en
route ne repeint plus rien, et un échec du bot ne redemande plus de bougies à Hyperliquid.

# Le canvas séparé

Les ordres et les exécutions de l'utilisateur ne sont pas des séries : ils sont dessinés
à la main sur un `<canvas>` posé au-dessus du chart, en convertissant les coordonnées avec
`timeScale().timeToCoordinate()` et `series.priceToCoordinate()`.

La conséquence pratique est qu'il faut **le redessiner soi-même** à chaque changement de
plage visible (`subscribeVisibleLogicalRangeChange`), contrairement à une série que la
librairie repositionne seule. `scheduleOverlayDraw()` passe par `requestAnimationFrame`
pour ne pas redessiner plusieurs fois dans la même frame.

## Le trailing stop natif : son départ, son niveau, et l'escalier reconstitué entre les deux

Un trailing stop natif d'Hyperliquid (`orderType` `"Trailing Stop Market"`) déplace son stop à chaque
nouveau meilleur prix, sur le même oid. Le chart le dessinait comme un stop ordinaire, depuis
`historicalOrders` : **au niveau actuel, prolongé jusqu'à l'heure de pose**, ce qui racontait un stop
resté là depuis le début. Et en attente d'activation, son `triggerPx` vaut `"0.0"` : `if (!price)` le
sautait, sans rien dire.

Depuis le 2026-11-17 (`drawTrailingStops`) :

- l'historique ne dessine aucun trailing en **trait plat** : son niveau a bougé depuis la pose. Un trailing
  **terminé** s'y reconstitue en escalier depuis le 2026-11-22 (voir plus bas) ;
- un trailing **ouvert** est lu dans `frontendOpenOrders`, par `trailingStopView`
  (`open-orders/trailing-stop-view.util.ts`, la même lecture que la liste et le détail). En suivi, il
  se dessine en **escalier** depuis sa pose (voir plus bas) ; sans escalier, en **court segment au bord
  droit**. Dans les deux cas, avec son étiquette : `1630.35` en suivi — le prix seul, comme un TP ou un
  SL —, `≥ 2355` en attente, au prix d'activation et en gris ;
- il prend la couleur de son **côté**, comme tout ordre du chart (voir « Les couleurs suivent le côté »
  plus bas) ;
- un état illisible n'a pas de prix sûr : le chart l'écrit en haut à gauche
  (« N trailing stop(s) unreadable: see open orders ») au lieu de le taire.

Hors de l'échelle, son étiquette se colle au bord franchi avec une flèche (`pinToPane`, 2026-11-17) :
un trailing en attente à 1250 sous une échelle de 1700 à 2200 était dessiné hors du canvas, jamais vu.
L'activation d'un trailing en attente est souvent loin du marché : c'est le cas courant, pas l'exception.

### Son départ (2026-11-19)

Un **rond creux** à l'heure de la pose, au stop de la pose — ou au prix d'activation, en gris, pour un
trailing posé en attente. Creux, pour ne pas se lire comme un remplissage. **Sans texte** depuis le
2026-11-20 : `TS start` (déjà sans prix depuis le 19) a été retiré par l'utilisateur, l'escalier qui en
part suffisant à dire ce qu'il est.

**Aucune lecture en plus** : l'enregistrement `open` de `historicalOrders`, que le chart charge déjà, fige
l'état de la pose (S6, `nest-trading-bot/docs/hyperliquid/live-check.md`) — `trailingStart`, qui en rend
aussi le watermark (`best`), le point de départ de l'escalier.

Une première version (2026-11-19) y ajoutait une alerte « moved since … ? » tirée des bougies : retirée,
jugée de peu de valeur par l'utilisateur.

⚠️ Un départ absent ne se signale pas : une pose sortie de l'historique (il ne garde que les ordres
récents) ou antérieure aux bougies chargées n'a simplement pas de rond. Et une capture prise juste après
un changement de thème émulé l'a montré sans rond ni texte, revenus au premier déplacement du chart, sans
lecture réseau entre les deux : non expliqué.

### Son escalier, bougie par bougie (2026-11-20)

L'API ne garde pas le chemin d'un trailing : seulement sa pose et son état présent. Entre les deux, le
chart le **reconstitue** depuis les bougies qu'il a déjà (`open-orders/trailing-stop-staircase.util.ts`,
`trailingStaircaseOf`) — aucune lecture en plus, et une marche par bougie, synchro aux bougies comme les
lignes des stops ordinaires.

La règle de l'exchange, lue en brut dans la FAQ officielle (`support/faq/trailing-stops.md`) : le
watermark est le plus haut (vente) ou le plus bas (achat) du **prix mark** depuis l'activation, le stop en
découle, et il ne bouge que sur un nouveau watermark — **sans attendre la clôture d'une bougie**.

- une bougie où le stop n'a pas bougé de façon sûre : un **pointillé**, comme un stop ordinaire ;
- une bougie où il a bougé : une **bande** entre le stop à son ouverture et le stop à sa clôture. L'heure
  du mouvement dans la bougie n'est pas connue ; une marche nette l'affirmerait. Remplie à 35 %, avec un
  **contour plein** : le remplissage seul tombait à 1,60:1 sur le fond clair et 1,55:1 sur le sombre, sous
  le seuil de 3:1 d'un graphique ; le rouge plein tient 3,81:1 et 4,4:1 (calculés le 2026-11-20) ;
- les deux bouts sont **exacts** (la pose, et le `best` listé), le milieu approché ;
- son **étiquette** au bout : le prix seul, comme un TP ou un SL. Retirée le 2026-11-20 à la demande de
  l'utilisateur, rétablie le 2026-11-22 sans le `TS` devant, pour harmoniser les trois. Sans escalier
  (pose hors des bougies chargées ou absente de l'historique, pose en attente, bougies en retard de plus
  d'un intervalle), un court segment la porte ; hors de l'échelle, elle se colle au bord avec sa flèche ;
- coupé au **pane** : le canvas de surcouche couvre aussi l'axe des dates, et un niveau hors de l'échelle
  y peignait l'escalier, sous les dates (vu sur capture en bougies 1D, corrigé le même jour).

Éprouvé sur des états **mesurés** (spec, bougies réelles recopiées dans
`trailing-stop-staircase.fixtures.ts`) :

| Contrôle                               | Mesuré par l'exchange       | Reconstitué                               |
| -------------------------------------- | --------------------------- | ----------------------------------------- |
| S6 (BTC, achat 0,3 %), stop de la pose | 65165.9                     | 65165.9                                   |
| S6, 14:07:43 / 14:13:46 / 14:26:38     | 65143.8 / 65113.8 / 65087.7 | dans la bande / à 1 $ / à 1 $ de la bande |
| S6, stop appliqué au déclenchement     | 64983.4                     | 64983.4                                   |
| `xyz:BRENTOIL` (vente 5 %), stop listé | 85.8781                     | 85.8781                                   |

Ce que la validation a appris, et que le code porte :

- les bougies sont des prix d'**échange**, pas du mark (aucune bougie de mark dans la doc de l'endpoint
  info) : une mèche de S6 a dépassé le mark de 21,8 $ (0,034 %), une de BRENTOIL de 0,002. Le watermark
  reconstitué est donc **borné par le watermark présent** ; un écart en milieu de course n'est pas
  corrigé, c'est l'approximation de ce dessin ;
- la bougie de la pose contient des prix **d'avant** la pose (BRENTOIL : 90,126 dans la bougie de 23:05Z,
  pose à 90,075 à 23:09:14) : son extrême n'est qu'une borne haute, d'où une bande qui dure jusqu'à ce
  qu'une bougie suivante la dépasse — trois heures et demie sur cet exemple en 5m ;
- l'exchange arrondit le stop d'un trailing au plus proche sur la grille de **décimales seule**
  (`6 − szDecimals`, sans les cinq chiffres significatifs des ordres), une égalité **vers le haut**
  (85,57125 écrit 85.5713). Le chart, lui, n'arrondit pas : il n'a pas la méta du marché, et un pas de
  prix y fait moins d'un pixel ;
- une bougie en **1D** donne une bande par jour : honnête, mais grossière. La finesse vient de l'intervalle
  affiché, pas d'une lecture de plus.

⚠️ Non vérifié : l'arrondi d'une égalité sur un trailing d'**achat** (une seule égalité mesurée, sur une
vente) ; et le rendu sur le **téléphone** — vérifié dans le navigateur, à 360 px, dans les deux thèmes.

### Les trailings terminés (2026-11-22)

Un trailing **déclenché**, **annulé**, ou **remplacé** (un Replace annule l'ancien puis pose le nouveau)
se dessine comme un TP ou un SL terminé : trait plus fin, à 60 %, sans étiquette — avec son rond de
départ et son escalier (`endedTrailingStaircase`). Jusque-là, l'historique écartait tous les trailings :
un trailing remplacé disparaissait du chart.

- le départ : l'enregistrement `open` de `historicalOrders` ;
- la fin : le premier enregistrement terminal. **Annulé**, il garde son dernier état lisible, donc son
  watermark (T2, 2026-11-16). **Déclenché**, son texte devient `"Triggered"` mais son `triggerPx` est le stop
  appliqué : le watermark s'en déduit (`bestFromStop`), à un demi-pas de prix près — et ce demi-pas ne le
  fait jamais précéder celui de la pose (testé : 90,0711 × 0,95 écrit 85.5675 redonne 90,07105) ;
- pas d'escalier, donc **rien de dessiné**, pour une pose en attente, un état de fin illisible, ou une pose
  antérieure aux bougies chargées : un trait plat depuis le bord gauche raconterait un stop resté au même
  niveau. C'est une différence avec un TP ou un SL terminé, dont le trait part du bord gauche quand sa
  pose est plus ancienne que la fenêtre.

⚠️ Estompé à 60 % comme les autres ordres terminés, son trait passe sous le seuil de 3:1 (rouge : 2,27:1
sur le fond clair). C'est voulu pour tout ce qui est terminé — de l'historique, pas un niveau actif —, mais
c'est un choix, pas une mesure de lisibilité.

## Les couleurs suivent le côté (2026-11-22)

Tout ordre du chart prend la couleur de son **côté** : un achat en vert, une vente en rouge — limite, TP,
SL et trailing confondus. Les déclencheurs sont en pointillé, les limites en trait plein ; un trailing en
attente reste gris.

C'est la règle des badges LONG / SHORT, et celle du chart d'Hyperliquid, **mesurée par l'utilisateur** le
2026-11-22 : trois trailings « Close Long » d'un long `xyz:BRENTOIL` en rouge pointillé, le TP et le SL
« Close Short » d'un short `xyz:ANT` en vert pointillé, ceux « Close Long » d'un long `xyz:SPCX` en rouge
pointillé.

Jusque-là, le TP était toujours vert et le SL toujours rouge, et un trailing reduce-only prenait la couleur
d'un stop. C'est plus proche de TradingView, dont la plateforme de trading donne au TP et au SL leurs
propres styles (`takeProfit`, `stopLoss`, à côté de `buy` et `sell` — doc « Trading overrides », lue en
brut le 2026-11-22, sans valeurs par défaut). Mais l'écran auquel l'utilisateur compare celui-ci est celui
d'Hyperliquid. Le prix de cette règle : le TP et le SL d'une même position ont la même couleur, et se
distinguent par leur place par rapport au prix. Hyperliquid écrit en plus « TP Price > 130.59 » dans une
étiquette déplaçable ; sur un téléphone, l'utilisateur préfère le prix seul en bout de ligne.

## Un ordre s'accroche à la bougie qui le contient (2026-11-22)

Le début et la fin d'un trait d'ordre se posaient sur la bougie la **plus proche** de l'instant
(`Math.round`). Un ordre posé dans la seconde moitié de la bougie en cours visait donc la suivante, qui
n'existe pas encore : sans abscisse, le trait partait du **bord gauche**, comme un ordre présent depuis le
début de la fenêtre. Vu le 2026-11-22 sur `xyz:ANT` en 5m : un TP et un SL posés à 15:18 et 15:19 UTC,
dernière bougie de 15:15, dessinés depuis la veille — jusqu'à l'arrivée de la bougie suivante, qui les
remettait à leur place. La même règle visait une bougie future pour la **fin** d'un ordre terminé dans les
dernières minutes, dont le segment n'était alors pas dessiné du tout (déduit du code, pas vu).

Depuis, `candleSlot` (`watchlist/utils/candle-slot.util.ts`) prend la bougie qui **contient** l'instant ;
plus récent que la dernière bougie chargée (les bougies restent en cache un quart de leur intervalle), le
bord **droit** ; antérieur à la première, le bord gauche. Dans un trou de la série (un marché HIP-3 sans
échange pendant une bougie n'en a pas), la dernière bougie avant le trou.

Vérifié en reproduisant l'incident en 30m (dernière bougie 15:00, il est 15:26, ordres de 15:18) : les
pixels verts du TP et du SL commencent à x = 305, l'abscisse de la bougie de 15:00 (304,5), et aucun plus à
gauche. Le test qui le garde tombe si l'on rétablit l'arrondi.

Le rond de départ d'un trailing et les flèches des fills prenaient déjà la bougie qui contient l'instant
(`Math.floor`) ; ils n'ont pas de repli vers le bord droit, et un instant plus récent que la série chargée
les laisse simplement non dessinés.
