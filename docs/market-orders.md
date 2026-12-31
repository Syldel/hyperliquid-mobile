# Ordre au marché et fermeture de position

Ajoutés le 2026-11-12. Avant, le mobile n'avait ni ordre au marché ni fermeture : `isPriceInvalid`
interdisait de croiser le carnet, et l'utilisateur a dû ouvrir une position BTC sur l'interface
d'Hyperliquid pendant une mesure en réel. Le code vit dans
`src/app/features/secure/open-orders/market-order/`.

## Ce qui part, et pourquoi sous cette forme

**Un seul IOC, au prix plafond `mid × (1 ± glissement maximal)`**, arrondi sur la grille des perps (`roundPrice`).
C'est la forme du SDK Python officiel (`exchange.py`, `market_open` / `market_close`, lu en brut
le 2026-11-12) : `_slippage_price` sur `all_mids`, puis `{"limit": {"tif": "Ioc"}}`.

| Décision                                        | Pourquoi                                                                                                                                                                      |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST hyperliquid/order`, pas `/orders/instant` | `/orders/instant` relance un IOC sans contrepartie jusqu'à six fois, 7,5 s d'écart, à un nouveau prix chaque fois : un comportement de bot. Un bouton envoie un ordre.        |
| le **mid** comme référence                      | celui du SDK. Pris dans `l2Book` et non dans `allMids`, pour que mid, spread et parcours du carnet viennent de la même photographie.                                          |
| glissement par défaut **1 %**, réglable         | 0,2 % (le gateway) laisse un BTC agité sans exécution ; 5 % (le SDK) accepte trop. Bornes 0,05 – 10 % : 10 % est la tolérance d'Hyperliquid pour ses propres TP/SL au marché. |
| confirmation **toujours**, sans option          | décidé avec l'utilisateur. Elle montre le prix plafond qui partira, exactement.                                                                                               |
| perps seulement                                 | un spot n'a ni mark ni oracle.                                                                                                                                                |
| jamais de relance                               | un réseau coupé ou un 5xx est un **état inconnu** : la position est relue une fois, montrée, et rien n'est renvoyé.                                                           |

⚠️ **« Jamais de relance » vaut pour notre code, pas pour le navigateur** : une connexion coupée avant la réponse fait
renvoyer le `POST` par Chromium, sans que l'app le sache. Depuis le 2026-12-08, chaque envoi porte un numéro, et le gateway
n'exécute pas le second exemplaire : [roadmap.md](roadmap.md#le-navigateur-peut-envoyer-un-ordre-deux-fois--corrigé-2026-12-08).

Le réglage du glissement est mémorisé sous `app_hl_market_max_slippage_pct`, partagé par le
formulaire et la fermeture.

## La confirmation

Elle lit `l2Book` (poids 2) et `metaAndAssetCtxs` du dex (poids 20) **une fois** à l'ouverture,
et le taux taker du compte (`userFees`) une fois par session.

**Elle ne presse pas** (revu le 2026-11-12, avec l'utilisateur). La première version faisait
défiler l'âge de la lecture (« Market read 7 s ago »), le passait en rouge à 10 s et désactivait
Confirm : un compte qui court pousse à valider sans lire. Un compte à rebours a été écarté pour la
même raison, en pire.

- L'heure de la lecture s'affiche, fixe : « Prices as of 14:32:05 ». Passé 10 s, une ligne grise
  ajoute « Re-read when you confirm ».
- **Confirm reste actif.** Sur une lecture de plus de 10 s, il **relit** le marché, une fois. L'ordre
  ne part sans nouveau geste que si ce qu'on a lu tient : le prix plafond n'a pas bougé de plus de
  **0,1 %** et le verdict n'a pas empiré (`market-recheck.util.ts`). Sinon rien ne part, la feuille
  dit ce qui a changé (« worst price 2040.3 → 2045.1; risk OK → Caution »), les chiffres concernés
  sont soulignés, et il faut confirmer de nouveau.
- Confirm reste inactif **1 s** après chaque changement des chiffres, et les boutons sont dans un
  pied fixe : rien ne bouge sous un doigt déjà en route.

⚠️ Les seuils de 0,1 % et 1 s sont des choix, pas des mesures. La relecture au moment de confirmer
est couverte par `market-order-confirm.component.spec.ts`, **pas éprouvée dans le navigateur** :
dans le vrai formulaire, Confirm envoie l'ordre. L'affichage (heure, ligne grise, avis « changed »
posé à la main, pied fixe) l'est, à 360 px dans les deux thèmes, le 2026-11-12.

Elle affiche le mid, le prix plafond, le prix moyen estimé (parcours du carnet pour cette
taille), la valeur, les frais taker, et en ouverture le funding et le prix de liquidation estimé.

Sous le résumé (« Long 0.0060 ETH · market (IOC) »), elle dit **ce que l'ordre fait à la position
ouverte**, avec la phrase du garde-fou G2 (voir plus bas) : « Reduces your short 0.0343 to
0.0283 » en gris, « Closes your short… AND opens a long… » en avertissement. Le bouton dit
« Long » ; un achat contre un short n'en ouvre pas un. La position vient d'une relecture faite à
l'ouverture de la confirmation, pas de celle du choix de la paire ; si elle échoue, rien n'est dit.
Mesuré dans le navigateur le 2026-11-12 sur un short ETH réel.

### Le verdict de risque d'exécution

**Le pire critère décide**, il n'y a pas de somme pondérée : un bon volume ne masque pas un
carnet vide. Une donnée absente est « unknown » et compte comme une prudence. Le verdict
n'empêche rien : un « High » est un message rouge (décidé le 2026-11-12).

| Critère                      | Prudence |   Élevé |
| ---------------------------- | -------: | ------: |
| impact estimé (moyen vs mid) |    0,1 % |   0,5 % |
| part remplissable            |        — | < 100 % |
| spread                       |    0,1 % |   0,5 % |
| mid vs mark                  |    0,2 % |     1 % |
| mark vs oracle               |    0,5 % |     2 % |
| part du volume sur 24 h      |      1 % |     5 % |

⚠️ Ces seuils sont des points de départ : ni la doc d'Hyperliquid ni le SDK n'en donnent. Au-delà
des 20 niveaux visibles du carnet, la profondeur est « unknown », jamais « vide ».

La volatilité n'y est pas : elle juge un stop, pas une exécution d'une seconde (retirée le
2026-11-12).

### Le prix de liquidation estimé

La formule de `trading/liquidations.md`, en **marge isolée seulement**, sans position déjà
ouverte sur la paire, dans le premier palier de marge. Sinon « not estimated », avec la raison.
La marge isolée est `taille × prix d'entrée / levier` **moins les frais taker** : mesuré le
2026-11-13 sur un long ETH isolé 3x, où cette marge redonne le `liquidationPx` d'Hyperliquid à
10⁻¹⁰ près (roadmap, point 15). L'app la calculait sur le mark et sans frais : 0,9 $ d'écart sur
ETH, 0,07 %.

## Les protections d'un ordre au marché

**Posées après l'exécution**, dimensionnées sur la taille **remplie** et ancrées sur le prix
**moyen obtenu** : comme Freqtrade (« placed on the exchange immediately after buy order fills »,
`stoploss.md`) et comme le bot (`hl-protection.service.ts`). Le groupe `normalTpsl` est écarté :
d'après la doc, ses enfants ne sont posés que si le parent est **entièrement** rempli, donc un
IOC rempli en partie laisserait la part remplie nue.

Si une protection échoue, le formulaire **ne se ferme pas** : « Position open — not protected »,
et un bouton « Retry protection » qui ne repose que celles qui manquent, une fois par appui.

**Un ordre limite suit la même règle depuis le 2026-12-31** (`sendOrder`, `placeProtections`) :

- l'encadré dit « Order placed — not protected » tant que l'ordre attend au carnet, « Position open »
  s'il s'est rempli aussitôt, et « Take Profit missing » quand aucun stop ne manque. Avant, le formulaire se fermait sur un stop refusé, et seul un toast le
  disait ;
- **un ordre accepté verrouille l'envoi**, quel que soit le type choisi ensuite : le bouton dit
  « Placing protective orders… », puis laisse la place à « Order already sent. Close this form to
  place another one. ». Il redevenait actif pendant que les protections partaient, et un second appui
  passait un second ordre ;
- **seules les protections affichées partent**, avec le sens, la taille et le prix de l'ordre envoyé.
  « Trigger » et « Reduce only » les masquent sans les effacer : elles partaient quand même avec lui ;
- une fois l'ordre parti, on n'ajoute ni ne retire plus de protection : « Retry protection » renvoie
  les mêmes. Pour un autre prix, fermer et poser un ordre « Trigger » ;
- **sans réponse à l'ordre lui-même** (réseau, 5xx), le formulaire dit qu'il est peut-être passé et de
  regarder les ordres ouverts. Il ne bloque pas : rien n'est peut-être parti.

Open Orders relit sa liste dès qu'un envoi a eu lieu, même si le formulaire est quitté par le bouton
retour d'Android. ⚠️ Un vrai refus d'Hyperliquid sur une protection d'ordre limite n'a jamais été vu :
le comportement est éprouvé avec des réponses simulées.

### Aucune protection avec « Reduce only »

Décidé le 2026-12-31, au marché comme en limite, « Close limit » compris. Une protection couvre un
risque qu'on ouvre, et un ordre reduce-only n'en ouvre aucun : il réduit ou ferme une position qui a
déjà les siennes. L'app en tirerait même le mauvais sens : fermer un long est une vente, dont elle
protégerait le « short » par un stop d'achat. Un ordre limite les envoyait ; au marché, elles étaient
montrées puis ignorées sans rien dire.

[Bybit](https://bybit-exchange.github.io/docs/v5/order/create-order) l'interdit aussi : « When
reduceOnly is true, take profit/stop loss cannot be set ». La doc d'Hyperliquid n'en dit rien.

La section reste à sa place avec une phrase, « None with Reduce only: … », plutôt que de disparaître :
les protections déjà saisies reviennent quand on coupe « Reduce only ».

⚠️ **Un cas voisin reste ouvert** : un ordre **sans** « Reduce only » qui réduit une position ouverte,
avec un stop attaché. Ce stop prend le sens de l'ordre, pas de ce qui reste de la position, et ne la
protège donc pas. Le formulaire dit déjà « Reduces your long… » (`positionEffect`), pas ce qui arrive au
stop. Lu dans le code, jamais essayé.

## Pourquoi un ordre est bloqué

`blockedReason` (`open-form/blocked-reason.util.ts`) rend `null` ou une raison, et **c'est elle qui
désactive le bouton** : il ne peut plus être bloqué sans raison écrite. La phrase est juste au-dessus du
bouton d'envoi, une à la fois, dans l'ordre de l'écran. `submit()` pose la même question et refuse avec
la même phrase.

La raison porte aussi son ton : gris s'il manque une saisie (« To place this order: enter a size. ») ou
qu'une lecture est en cours, rouge si une valeur est fausse. La règle vaut pour toute l'app :
[conventions.md](conventions.md#un-message-important-a-une-seule-forme).

Une nouvelle condition de blocage s'ajoute **là**, pas dans `isFormInvalid`.

**Les trois feuilles voisines font de même** (2026-12-31) : la fermeture, le trailing stop et l'ajout d'une
protection ont chacune un `blocked` qui rend la raison et désactive le bouton. Avant, un champ **vide**
le ternissait sans un mot ; le trailing et la protection s'ouvraient donc ainsi. Deux choix à connaître :

- quand la cause a déjà son message ailleurs dans la feuille, la raison y renvoie au lieu de le répéter
  (« Correct the size: see the message under it. ») ;
- une protection ouverte sur un ordre au prix « 0 » demande d'abord ce prix : rien ne se corrige dans la
  feuille. Sans prix ou sans taille, le formulaire n'affiche pas « Add ».

Une **taille vide** passait : `NaN <= 0` est faux, le bouton restait actif et l'ordre partait avec la
taille « NaN », que seul le gateway aurait refusée (vérifié sur sa fonction le 2026-12-31, aucun ordre
envoyé).

## Les garde-fous du formulaire

Des ordres valides pour Hyperliquid, mais probablement pas voulus (`open-form/order-guards.util.ts`).
**Des avertissements, jamais des blocages** (décidé le 2026-11-12) : le serveur reste juge, et un
cas inhabituel doit rester possible. Ce qui est certainement faux (un limite du mauvais côté, un
ordre sous 10 $) est bloqué ailleurs.

|     | Cas                                                                                                                     | Ce qui est dit                                                                                                                    |
| --- | ----------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| G1  | un **Close Limit qui croise le marché** : `isPriceInvalid` ignore les reduce-only, il s'exécute donc aussitôt, en taker | « fills now, as a taker, down to X. Use Close › Market for that »                                                                 |
| G2  | un ordre **de sens opposé à la position**, sans reduce-only                                                             | en gris s'il la réduit ou la ferme ; en avertissement s'il la **retourne** (« Closes your short 0.0343 AND opens a long 0.0157 ») |
| G3  | une **marge supérieure au capital disponible**, en comptant la marge que libère la position fermée au passage           | « Needs ≈ X $ of margin at 3x, Y $ available »                                                                                    |
| G4  | un **glissement maximal au-delà de 3 %** (formulaire et feuille de fermeture)                                           | « accepts a price up to X % away from the mid »                                                                                   |

La position vient d'une lecture de `clearinghouseState` (poids 2) à chaque changement de paire,
**quel que soit le type d'ordre**. La lecture de position existante ne se faisait que pour un
déclencheur : mesuré le 2026-11-12 sur un short ETH de 0,0343, un achat qui le réduisait passait
pour une ouverture, G2 se taisait et G3 annonçait une marge qu'il ne demandait pas.

⚠️ G3 est une approximation : frais exclus, capital affiché `total − used` du gateway et non
l'`availableToTrade` d'Hyperliquid, réservation de marge d'un ordre limite en attente non mesurée.
Le seuil de G4 (3 %) est un choix. Contrastes mesurés à 360 px : 5,43:1 (jaune) et 6,37:1 (gris) en
clair, 8,68:1 et 6,0:1 en sombre.

## Le minimum de 10 $

Hyperliquid refuse un ordre de moins de 10 $ (« Order must have minimum value of $10 »,
`minTradeNtlRejected`). Une seule constante, `MIN_ORDER_VALUE_USD` (`core/utils/order-minimum.utils.ts`).

| Où                   | Ce que l'app fait                                                                                                                                                | Mesuré                                                                                                                                                      |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| formulaire           | bloque sous 10 $ ; un limite se juge à son prix, un ordre au marché au mid, un déclencheur — au marché comme limite — à son **déclencheur** (`notionalPrice`)    | un stop de 9,01 $ à sa borne et 10,01 $ à son déclencheur s'est déclenché et exécuté                                                                        |
| formulaire           | laisse passer un ordre reduce-only, limite ou au marché, qui ferme **exactement toute la position** (`isBelowOrderMinimum`) : c'est `Close › Limit` à 100 %      | un limite ALO de 9,28 $ accepté au carnet, puis rempli en maker 5,6 s plus tard                                                                             |
| feuille de fermeture | bloque une fermeture **partielle** sous 10 $ (`partialCloseRefusal`)                                                                                             | refusée à 2,2 $ et à 9,29 $, même reduce-only                                                                                                               |
| feuille de fermeture | laisse passer une fermeture **à 100 %**, quelle que soit sa valeur                                                                                               | acceptée à 0,71 $ (IOC)                                                                                                                                     |
| protections          | bloque une protection sous 10 $ **à son déclenchement**, à l'ajout, dans la liste du formulaire, et à l'envoi sur la taille remplie (`protectiveMinimumRefusal`) | un stop de 9,86 $ au déclencheur accepté à la pose, refusé au déclenchement ; un stop limite de 10,18 $ au déclencheur et 9,67 $ à son prix limite, exécuté |

Un **déclencheur** (TP/SL) reste bloqué sous 10 $ à son déclencheur, et ce blocage est
**indispensable** — mesuré le 2026-11-13 : un Stop Market reduce-only de 9,86 $ à son déclencheur
est **accepté à la pose**, puis, au déclenchement, `triggered` et **`minTradeNtlRejected` à la même
milliseconde**, sans rien exécuter. Un stop sous 10 $ disparaît donc au moment où il devait
protéger, et la position reste ouverte sans lui.

Les protections posées **avec** une ouverture (Stop Loss / Take Profit du formulaire) passent par
le même contrôle depuis le 2026-11-13 : un SL sur une position proche de 10 $ peut valoir moins de
10 $ à son déclencheur. La fenêtre d'ajout le refuse, la liste du formulaire le marque en rouge et
bloque l'envoi, et l'envoi refait le contrôle sur ce qui a été rempli : après un remplissage
partiel, une protection devenue trop petite ne part pas, et la position s'affiche « not
protected » avec la raison. ⚠️ L'exemption se fonde sur la position lue au choix de la
paire ; si elle a changé depuis, l'ordre n'est plus une fermeture totale et Hyperliquid le refuse,
un refus visible.

## La fermeture depuis la carte d'une position

Une carte ouverte tient en 178 px : les détails, puis `Close` · Market · Limit et, à part, Trail, sur une seule ligne
(choisi le 2027-01-01 contre 248 px sur deux lignes de boutons). Les boutons restent visibles tant qu'ils sont trois : un
menu « ••• » ajoutait une touche pour fermer. Au-delà (poser un TP/SL, régler le levier), la piste est une fiche en bas
d'écran, avec les détails et les actions, à la place de la carte qui s'ouvre.

`Close › Market` : 25 / 50 / 75 / 100 % ou une taille libre, IOC reduce-only du côté opposé, même
confirmation. Les TP/SL de la paire sont **listés, jamais modifiés** (décidé le 2026-11-12), avec
ce que la fermeture leur fait. `Close › Limit` ouvre le formulaire d'ordre prérempli (sens de
clôture, taille de la position, reduce-only), bouton « Close long » / « Close short ».

## Mesuré en réel, et ce qui reste ouvert

Mesuré le 2026-11-12 par l'utilisateur (l'agent ne passe jamais d'ordre) :

- l'achat au marché, et les protections posées 0,89 s après l'exécution sur le prix moyen obtenu ;
- l'annulation des stops de taille fixe à la milliseconde d'une fermeture totale, trois fois (BTC
  long deux fois, ETH short une fois, par `Close › Market` à 100 %), et celle d'un TP/SL « de
  position » de la même façon (le 2026-11-13) ;
- le refus d'une fermeture partielle reduce-only **à 2,2 $ et à 9,29 $** (« Order must have minimum
  value of $10 »), et l'acceptation d'une fermeture **à 100 %** d'une position sous 10 $, par
  un IOC (0,71 $) comme par un limite qui attend au carnet (9,28 $, rempli en maker) ;
- l'acceptation **à la pose** d'un Stop Market qui vaut 9,65 $ à sa borne, puis le
  **déclenchement et l'exécution** d'un autre qui vaut 9,01 $ à sa borne et 10,01 $ à son
  déclencheur ;
- l'acceptation **à la pose** d'un Stop Market qui vaut 9,86 $ **à son déclencheur**, puis son
  **refus au déclenchement** (`minTradeNtlRejected`), sans exécution (le 2026-11-13) ;
- le **déclenchement et l'exécution** d'un Stop Limit qui vaut 10,18 $ à son déclencheur et 9,67 $
  à son prix limite (le 2026-11-13) : un stop limite se juge lui aussi à son déclencheur ;
- le prélèvement des frais taker sur la **marge isolée**, et le calcul de cette marge au prix
  d'entrée (le 2026-11-13).

Voir [roadmap.md](roadmap.md#à-éprouver-en-réel--ce-quaucun-double-ne-peut-établir), points 7 à 15.

⚠️ Reste ouvert :

- la forme d'un IOC rempli en partie (point 6) ;
- un stop exécuté sous 10 $ de valeur après un gap, alors qu'il valait 10 $ ou plus à son
  déclencheur (point 9) ;

## Sur une paire du bot

Un ordre posé à la main sur un marché que le bot gère peut être annulé ou remplacé à son passage
suivant : ses ordres n'ont pas de `cloid`, il ne distingue pas les siens. Le formulaire le dit
sous les garde-fous, avec l'heure du prochain passage, sans rien bloquer (2026-11-23). Ce qui est
annoncé, cas par cas, et d'où vient chaque phrase :
[strategies/strategy-model.md](strategies/strategy-model.md#ce-que--désactivé--veut-dire), « Les ordres
manuels sur une paire du bot ».

Depuis le 2026-11-26, une paire activée appartient au bot : un ordre au marché qui peut y ouvrir une
position demande une confirmation **avant** celle de l'ordre, qui dit ce que le bot fera de la
position. Un ordre `reduceOnly`, ou qui ne fait que réduire ou fermer la position relue à l'envoi, n'en
demande pas : c'est le geste d'urgence. Voir
[strategies/strategy-model.md](strategies/strategy-model.md#le-bot-est-prioritaire-sur-le-manuel).
