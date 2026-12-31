# Conventions

## Purpose

Les usages de ce dépôt qui ne se devinent pas, et les pièges d'outillage qui coûtent une
demi-heure quand on ne les connaît pas. Les règles impératives tiennent dans
[../CLAUDE.md](../CLAUDE.md) ; ce document explique le pourquoi.

---

# Exigence de robustesse

Cette application servira d'**outil de trading, avec de l'argent réel**. C'est la
contrainte qui arbitre tous les choix de ce dépôt, et elle mérite d'être dite avant les
conventions d'écriture : un bug silencieux n'y coûte pas un affichage de travers, il coûte
une position prise sur une donnée fausse — ou pas prise du tout, sans que rien ne le
signale.

La philosophie est donc **robustesse et fiabilité d'abord**, au prix assumé d'un peu de
confort : peu de place à l'approximation, aucune à l'incertitude qui dort.

## Aucune défaillance muette

Ce qui ne peut pas être fait doit se voir. Les exemples du dépôt valent mieux qu'une
règle abstraite :

- l'analyse échoue : le chart retombe sur des bougies nues **et le dit** (un toast). Avant,
  les indicateurs disparaissaient sans un mot, et une panne de service se lisait comme
  « cet indicateur ne donne rien » — le pire diagnostic possible sur un outil de trading ;
- une expression n'a pas de valeur à un instant : le trait **s'interrompt**. Filtrer le
  point relierait les deux bords par une droite qui se lirait comme une valeur ;
- une série d'indicateur ne se retrouve pas dans la réponse : elle est **abandonnée**, pas
  attribuée à l'indicateur voisin (elle l'était, par index, en silence) ;
- un nœud que ce build ne sait pas interpréter s'affiche `Unsupported` en lecture seule,
  jamais effacé ni deviné.

## Toujours pouvoir reconstituer ce qui s'est passé

Un comportement doit être explicable après coup : d'où vient cette valeur, qui en fait
autorité, quelle version a écrit ce document. D'où `schemaVersion` sur un
`StrategyDocument`, le handshake de version avec le bot, les chemins d'anomalie qui
désignent un nœud précis, et le compte de points indéterminés affiché sur une courbe.

C'est aussi la raison d'être des commentaires : ils enregistrent l'incident, pas
l'intention.

## Anticiper les divergences plutôt que les subir

Quand deux sources peuvent diverger, le code doit dire **laquelle fait autorité**. Le
catalogue vient du bot, jamais du paquet compilé
([ecosystem.md](ecosystem.md#le-catalogue-vient-du-serveur)). Le verdict de validité vient
du serveur, jamais de la validation locale. Un client ne tranche pas ce qu'il ne peut pas
savoir — et quand il diffère son jugement, il le dit au lieu de faire comme si tout allait
bien.

## Une incertitude se résout ou s'écrit

Ce qu'on n'a pas pu vérifier ne se laisse pas dormir : ça s'écrit, en toutes lettres, là
où quelqu'un le lira au bon moment. Les `⚠️` de ces docs sont exactement ça — un risque
identifié, non reproduit, avec l'endroit où chercher s'il se manifeste.

En cas de doute, préférer l'option qui échoue **bruyamment et tôt** à celle qui continue
en apparence.

## Casser plutôt que compromettre

L'exigence ci-dessus vise le jour où l'application passera de vrais ordres. **Ce jour n'est
pas encore venu** : un seul utilisateur (le développeur), aucune stratégie activée sur le
bot, aucun argent réel en jeu. C'est la raison pour laquelle le projet accepte — et
recherche — les changements cassants, dans les trois dépôts : si casser rend le système plus
robuste, plus fiable ou plus évolutif, c'est la philosophie du projet. D'où l'ouverture aux
propositions, et l'effort de qualité maximal dès maintenant : ce qui n'est pas corrigé tant
que c'est gratuit le sera plus tard avec de l'argent réel.

Concrètement :

- un modèle, un format de stockage ou un contrat d'API qui gêne une meilleure conception se
  change, plutôt que de s'empiler sous des adaptateurs de compatibilité ;
- entre deux options, la plus robuste l'emporte sur celle qui préserve l'existant — la
  préservation n'est pas un argument en soi ;
- un changement qui touche plusieurs dépôts se coordonne (nouveau tag de
  `trading-shared-types`, puis bot, puis app) plutôt que de s'éviter.

Ce que « casser » n'autorise **pas** :

- **casser en silence.** Un ancien format abandonné se migre explicitement ou se refuse avec
  un message ; une stratégie ou une configuration de l'utilisateur ne disparaît pas sans
  que ce soit dit. C'est la règle [aucune défaillance muette](#aucune-défaillance-muette)
  appliquée au changement lui-même ;
- **confondre compatibilité et robustesse.** Plusieurs mécanismes de ce dépôt ressemblent
  à de la compatibilité mais protègent contre une divergence réelle, et restent donc
  valables quel que soit le stade : le catalogue lu depuis le bot plutôt que depuis le paquet
  compilé (une app installée peut retarder sur le bot déployé), la conservation verbatim
  d'un nœud de règle inconnu (ne jamais perdre ce qu'on ne sait pas lire). Un mécanisme de
  pure reprise de données, comme `migrateLegacyWatchlistStrategies`, peut en revanche être
  retiré le jour où il ne sert plus — par décision, pas par oubli.

Côté bot, la même règle est écrite dans son `CLAUDE.md` (« Project stage »), avec une
exception qui vaut aussi ici dès qu'une fonctionnalité y touche : la sécurité des ordres, la
protection des positions et les secrets ne se cassent pas.

---

# Écriture

**Le code s'écrit en anglais. Seuls les commentaires sont en français.**

La frontière passe entre ce qui _s'exécute ou se lit comme du code_ et ce qui
_l'explique_. Est du code, donc en anglais :

- identifiants — variables, fonctions, classes, champs, fichiers, dossiers ;
- **libellés de test** : `describe`, `it`, `test`. Ce sont les noms de la suite, ils se
  lisent dans une sortie de CI ;
- messages de journal, d'erreur et d'exception, libellés d'interface ;
- messages de commit, titres et descriptions de PR.

Est de l'explication, donc en français : les commentaires, les blocs d'en-tête de module,
et les `docs/`.

Le piège est dans les libellés de test, parce qu'ils ressemblent à des phrases. Relevé le
2026-09-29 : 43 specs sur 46 étaient en anglais, trois avaient dérivé — dont une écrite le
jour même. Un `it()` en français se voit mal à la relecture et pas du tout au compilateur.

Un commentaire explique _pourquoi_, jamais _quoi_ — de préférence l'incident ou la
contrainte qui a dicté le choix. Les commentaires de ce dépôt servent beaucoup à ça :
`ionic-stubs.ts` cite le numéro d'issue Ionic qui les rend nécessaires,
`strategy-issues.util.ts` expose le raisonnement complet avant la première ligne de code.
Un commentaire qui paraphrase le code est du bruit ; un commentaire qui dit « ceci a été
essayé autrement et voici ce qui s'est cassé » vaut une heure à quelqu'un.

Les gros modules de domaine ouvrent sur un bloc d'en-tête encadré
(`==== 🧭 STRATEGY PATH ====`). Suivre le format quand on en ajoute un.

---

# Angular

Composants **standalone**, signaux partout : `signal`, `computed`, `input()`. Le choix de
primitive devant une fonctionnalité nouvelle, l'état exact du dépôt et ce qui y reste
d'ancien : [angular.md](angular.md).

`ChangeDetectionStrategy.OnPush` est posé sur **tous** les composants applicatifs depuis le
passage à Angular 22 (2026-12-25), où c'est aussi le défaut ; le lint refuse `Eager`.

En `OnPush`, un enfant ne se redessine pas quand son parent modifie **sur place** un objet qu'il
lui a passé (un `FormArray`) : la référence de l'entrée n'a pas changé. Un formulaire réactif y
échappe pour `touched`, `status` et `pristine`, qui sont des signaux internes d'Angular lus par
chaque `formControlName` (lu dans `@angular/forms` 22.3.4). La **valeur** d'un contrôle, elle, n'en
est pas un : la règle du `markForCheck()` ci-dessous reste entière.

Les modales Ionic reçoivent leurs entrées via `componentProps: { x: () => valeur }`.
Ionic affecte les `componentProps` directement sur l'instance ; une fonction est donc ce
qu'un `input()` signal peut consommer de façon interchangeable.

## Cette app est **zoneless** : rien ne se repeint tout seul

`zone.js` n'est pas une dépendance du projet — pas même transitive. C'est le défaut
depuis Angular 21, et ça change la règle la plus fondamentale de l'affichage : **une valeur
modifiée hors d'un signal ou d'une liaison d'évènement ne provoque aucune détection de
changement.** Le DOM garde l'ancienne valeur jusqu'à ce qu'autre chose réveille Angular.

Ce qui notifie, et qu'on utilise donc sans y penser :

- l'écriture d'un **signal** (`signal.set`, `update`) ;
- une **liaison d'évènement** du gabarit (`(ionInput)`, `(ionChange)`, `(click)`) ;
- un `AsyncPipe`, un `toSignal`.

Ce qui ne notifie **pas** :

- l'écriture dans un **contrôle de formulaire réactif** (`control.setValue`) ;
- la reprise après un `await`, y compris `modal.onDidDismiss()` ;
- `NgZone.run()`, qui n'a plus rien à faire tourner.

Mesuré le 2026-09-29 : au retour de la modale d'ancre, `control.setValue()` écrivait bien
la nouvelle ancre — la lire dans le composant le montrait — et l'écran continuait
d'afficher l'ancienne. Les autres champs du même formulaire n'avaient jamais posé le
problème parce qu'ils sont modifiés **par** une liaison d'évènement, qui notifie au
passage. Le premier correctif, un `NgZone.run()`, n'a rien changé : c'était une réponse
d'avant le zoneless.

**La règle :** une valeur issue d'un formulaire réactif et affichée par le gabarit se
termine par un `ChangeDetectorRef.markForCheck()` explicite dès qu'elle ne vient pas d'un
évènement du gabarit. Et quand le choix se présente, préférer un **signal** — qui n'a pas
besoin qu'on y pense.

## Une entrée de modale se lit, elle ne se suit pas

L'interchangeabilité ci-dessus vaut pour la **lecture**, pas pour la réactivité. Ionic
n'alimente pas l'`input()` : il **écrase la propriété** par la closure. Ce qui portait le
nom d'un signal est devenu une fonction ordinaire, et un `computed` qui la lit n'en dépend
donc pas — il ne se recalculera que si l'un de ses _autres_ producteurs change, et rendra
sa valeur mémorisée sinon.

Constaté en pilotant `TradingPairModalComponent` depuis la console pour vérifier un état
d'affichage : remplacer `editExchangeKey` par une autre closure ne bougeait rien, le
`computed` rendait imperturbablement la valeur calculée au tour d'avant. Le composant, lui,
est correct — la valeur d'une entrée de modale ne change pas de sa vie, et les `computed`
concernés dépendent aussi du catalogue, dont l'arrivée est précisément ce qui doit les
réveiller.

La règle en découle : dans une modale, **un `computed` ne doit jamais avoir une entrée pour
seule dépendance changeante**. S'il faut réagir à une entrée, il faut un vrai signal — donc
ne pas passer par `componentProps`. Et pour piloter une modale depuis une console, forcer
l'invalidation par un signal réel plutôt que de croire une valeur inchangée.

## Un effet dérive, il n'hydrate pas

Règle apprise en cassant quelque chose. Le pré-remplissage d'un formulaire en mode édition
vivait dans un `effect` ; cet effet se ré-exécutait à chaque fermeture d'une modale ouverte
par-dessus, **remettant tout le formulaire aux valeurs enregistrées** et effaçant ce que
l'utilisateur venait de saisir. Le défaut est resté invisible des mois parce que la seule
sous-modale existante réécrivait son champ après coup.

Hydrater depuis une entrée est un geste **ponctuel** : il se fait dans `ngOnInit`. Un
`effect` ne sert qu'à maintenir une chose en cohérence avec une autre, indéfiniment.

## Où va la logique

Dans `domain/`, en fonctions pures et testées. Les composants orchestrent : ils appellent,
ils affichent, ils ne calculent pas.

Le découpage se voit dans les tests : ils portent sur du domaine, des utilitaires et des
services — jamais sur du rendu Ionic.

## Une couleur ne se choisit pas dans un composant

Tout part de `src/theme/variables.scss`, qui dérive l'échelle entière de quatre couleurs.
Une règle de composant consomme des variables, elle n'invente pas de teinte et ne termine
jamais une chaîne `var()` sur une couleur en dur — c'est ainsi qu'un fond de rule-tree est
resté noir sur page blanche pendant des mois.

Et **le sombre vit à un seul endroit** : `dark-mode-vars`, appliqué aux deux chemins qui y
mènent (la classe `.dark-theme`, et la requête média pour le mode `auto`, qui est le
défaut). Quand ces deux branches ont divergé, le sombre s'est appliqué à moitié. Une règle
qui ne vaut qu'en sombre passe par le mixin `when-dark`, jamais par une branche écrite à
la main.

Le détail, les mesures de contraste et ce qui reste ouvert : [theming.md](theming.md).

## Le contraste se mesure, et dans les deux thèmes

Toute modification qui touche une couleur, un fond, une `opacity` ou une taille de texte
se vérifie **en clair et en sombre** avant d'être proposée. Le navigateur émule les deux
schémas de couleurs : la vérification ne se délègue pas à l'utilisateur, et une capture
d'écran ne la remplace pas.

Seuils WCAG AA : **4,5:1** pour du texte courant, **3:1** au-delà de 24 px (ou 18,7 px en
gras). Les contrôles **désactivés** en sont exemptés (critère 1.4.3), mais l'exemption ne les
rend pas clairs : voir [Un contrôle indisponible dit pourquoi](#un-contrôle-indisponible-dit-pourquoi).

Vérifier les deux thèmes n'est pas une formalité : **une correction qui répare l'un peut
dégrader l'autre.** Mesuré le 2026-09-29 — peindre le texte des puces avec la couleur de
base au lieu de son `shade` gagne partout en sombre (+0,89 à +2,66) et perd partout en
clair (−0,47 à −1,33). C'est ce qui a fait naître `when-dark` plutôt qu'une règle globale.

Quatre pièges qui font rendre un faux chiffre, tous rencontrés ici :

- `getComputedStyle(el).color` **ne reflète pas l'`opacity`** — un texte annoncé à 5,39:1
  en valait 2,87 à l'écran ;
- `opacity` compose **tout le sous-arbre, fond compris**, par-dessus ce qui est hors du
  groupe. Un élément qui porte les deux voit son contraste se dégrader bien plus lentement
  qu'un texte seul : l'`opacity` d'`ion-badge`, accusée à 3,84:1, en vaut 4,56 ;
- un élément **replié** — un titre dans un menu fermé — mesure 0 × 0 et se compare au fond
  de la page au lieu du sien ;
- le texte d'un bouton Ionic vit dans le **shadow DOM** (`.button-native`) ; lire l'hôte
  donne une couleur qui n'est pas celle qui est peinte.

Et mesurer **dans le mode où le défaut se trouve** : un correctif de thème clair essayé en
sombre a failli dégrader le sombre de 6,80 à 3,66 sans qu'on le voie.

La sonde, la méthode et les chiffres de référence : [theming.md](theming.md#mesurer-soi-même).

## La largeur se vérifie, et sur des largeurs réelles

Cette app est **un outil de téléphone**. Un élément ajouté, élargi ou écarté se
contrôle donc à **360 px de large** avant d'être proposé — et non à la largeur du
volet du navigateur, qui en fait 1215 et ne refuse jamais rien.

| largeur CSS | ce qu'elle représente                                                                  |
| ----------- | -------------------------------------------------------------------------------------- |
| **360 px**  | le plancher de vérification — largeur dominante sur Android, milieu et entrée de gamme |
| 375 px      | iPhone SE et mini                                                                      |
| 390 px      | les iPhone récents                                                                     |
| **411 px**  | l'appareil de l'utilisateur, un Xperia 1 III                                           |
| 430 px      | les grands formats, iPhone Pro Max                                                     |

⚠️ **Ces largeurs ne viennent pas d'un relevé.** Les pages qui annoncent une
répartition 2026 (TestMu, Altamira, Kobiton, BrowserStack) ne publient aucune
méthodologie, et le dernier classement de viewports avec des nombres réels date
de **2017** (DeviceAtlas, `360×640` en tête devant `375×667`). Ce qui tient : la
bande 360–430 px couvre l'essentiel du trafic mobile, 360 est la largeur Android
dominante, 375 la largeur iPhone historique. En dessous de 360, **rien n'est
vérifié ici** — le 320 px du premier SE est supposé disparu, ce qui est une
hypothèse et non une mesure.

⚠️ Le 411 px de l'Xperia 1 III est lui aussi une **déduction** : le panneau fait
1644×3840, mais le téléphone rend l'interface en 1096×2560 au quotidien, et les
deux divisés par leur densité donnent 411×960. À confirmer sur l'appareil avec
`window.innerWidth` plutôt qu'à me croire.

### Avec un nom de paire long, toujours

Une largeur se vérifie avec le **contenu le plus large que l'écran recevra**, et le
nom de paire en est la première source : `ETH` tient en trois caractères,
`xyz:BRENTOIL` (un perp HIP-3 du dex `xyz`) en douze. Toute mesure dans le navigateur
après un changement qui touche une ligne, une cellule ou un en-tête portant un nom
de paire se fait donc **aussi avec `xyz:BRENTOIL`** — une vraie position ou un vrai
ordre si le compte en a, sinon une valeur injectée dans la page, et le rapport dit
laquelle.

Pourquoi c'est une règle : sur le téléphone, le 2026-11-18, Trade History coupait
le `SHORT` de `OPEN SHORT` à droite et renvoyait l'étiquette `HIP-3` à la ligne ;
la carte d'une position séparait ses ronds SL et TP sur deux lignes (corrigé le
2026-11-17). Aucun des trois ne se voyait avec `ETH`.

La densité de pixels, elle, ne change rien à la mise en page : tout se raisonne
en pixels CSS. La hauteur compte moins — on fait défiler — sauf dans une modale,
dont l'en-tête et le pied sont fixes.

**Ce qui se mesure**, parce que « ça a l'air de tenir » n'est pas une
vérification :

- `document.documentElement.scrollWidth` contre `innerWidth` — une seule ligne
  trop large fait défiler **toute la page** de côté ;
- `scrollWidth > clientWidth` sur l'élément lui-même, qui attrape un texte rogné
  là où la page, elle, ne bouge pas ;
- sa largeur rendue, à comparer à ce qui reste autour.

Trois relevés du 2026-10-14 qui disent pourquoi la marge est mince à 360 px :

- le tableau du rapport de backtest occupe **328 px sur 360**, avec trois
  colonnes déjà à leur largeur minimale. La quatrième colonne envisagée pour
  l'achat-conservation aurait débordé ; la valeur a été étalée sur toute la
  largeur à la place ;
- les badges de protection font **132 px**, donc deux par ligne. `no distance`
  tenait, une mention plus longue n'aurait pas tenu ;
- une marge de **12 px** entre un contenu et son interrupteur a coûté **une ligne
  de plus** au plus long des deux encadrés (101 → 117 px de haut). Un écart n'est
  jamais gratuit à cette largeur.

Le navigateur émule la largeur, donc la vérification ne se délègue pas plus que
celle du contraste. ⚠️ Le préréglage `mobile` émule **aussi un appareil tactile**
(agent utilisateur Android, cinq points de contact) : un code qui teste le
tactile au chargement demande un rechargement après le changement, sans quoi la
page reste dans l'état où elle a été construite.

## Un écran se comprend sans qu'on l'explique

Six règles. Cinq ont été écrites le 2026-12-30 après trois défauts trouvés le même jour : un avertissement
qui clignotait sous le contraste lisible, une page de treize écrans, et un bouton désactivé
pris pour une couleur mal choisie. Les standards cités ont été lus en brut ce jour-là ; ils
orientent, ils ne décident pas.

### Un message important se voit, et il reste

- **À côté de ce qu'il concerne**, et repris en haut quand l'écran est long, avec un lien
  vers l'endroit. Le design system de GOV.UK demande les deux
  ([Error summary](https://design-system.service.gov.uk/components/error-summary/)). Le
  Nielsen Norman Group dit pourquoi un résumé seul ne suffit pas : il fait chercher le
  champ, puis corriger de mémoire, le message n'étant plus à l'écran
  ([Errors in forms](https://www.nngroup.com/articles/errors-forms-design-guidelines/)).
- **À l'écran quand il apparaît**, à 360 × 780 et sans défiler ; sinon, l'écran y mène. Se
  mesure avec `getBoundingClientRect()`, en-tête et pied fixes déduits.
- **Lisible** : en entier, au contraste d'un texte courant, sans clignoter, et jamais par la
  couleur seule (WCAG 1.4.1). « 110% ⚠ exceeds 100% » descendait sous 2,7:1 en clignotant.
- **Utile** : ce qui s'est passé, et quoi faire.
- **Présent tant que ce n'est pas réglé.** Un toast ne porte que ce qu'on peut manquer sans
  risque, un ordre posé ou un enregistrement réussi. Un ordre refusé, une protection qui
  manque ou un enregistrement perdu restent sur la page. Même limite chez le W3C : un
  message qui disparaît seul convient si l'information se retrouve ailleurs
  ([WCAG 2.2.1](https://www.w3.org/WAI/WCAG22/Understanding/timing-adjustable.html)).
- **Sans affirmer ce qu'on ignore.** Seul un refus (4xx) prouve que rien n'a été écrit. Après une coupure, un délai
  dépassé ou une erreur 5xx, l'écriture a pu passer : dire « No confirmation that… » et comment le savoir, jamais « Not
  saved » (`bot-strategies/domain/save-failure.util.ts`).

### Un message important a une seule forme

`app-notice` (`shared/components/notice/`) : un cadre, une icône, une phrase, et trois tons. Décidé le
2026-12-31, quand l'app disait la même chose d'une dizaine de façons — texte rouge seul, texte jaune,
cadre avec ou sans icône, barre à gauche — et que « Enter a size. », écrit seul au-dessus d'un bouton
terni, ne se lisait pas comme un problème.

| ton              | ce qu'il dit                                                                  | l'envoi                              |
| ---------------- | ----------------------------------------------------------------------------- | ------------------------------------ |
| `info`, gris     | rien de faux : une saisie manque, une lecture est en cours, ce qui va arriver | bloqué s'il manque quelque chose     |
| `warning`, jaune | un risque à connaître                                                         | **toujours possible**                |
| `danger`, rouge  | une valeur fausse, une lecture ou un envoi qui a échoué                       | bloqué tant que la valeur est fausse |

- **Le jaune ne bloque jamais.** Un message qui bloque en jaune, sous un avertissement jaune qui ne
  bloque pas, ne se distingue plus de lui.
- **Un champ encore vide n'est pas une faute** : gris, pas rouge. Le Nielsen Norman Group déconseille de
  montrer une erreur avant la fin de la saisie
  ([Errors in forms](https://www.nngroup.com/articles/errors-forms-design-guidelines/), règle 7).
- **L'icône vient du ton**, elle ne se choisit pas : une couleur seule ne suffit pas (WCAG 1.4.1).
- **Au-dessus du bouton qu'il concerne** : Carbon le place en bas du formulaire, juste avant les boutons
  ([Notification](https://carbondesignsystem.com/components/notification/usage/)), en plus de l'état
  d'erreur du champ.
- **Une chose qui attend** prend `busy` : l'indicateur remplace l'icône.
- **Un message n'est pas un bouton.** Le geste qui règle le problème est un `ion-button` dans le cadre.
  Sur Bot Strategies, tout l'encadré rouge se touchait, et rien ne le disait.

Restent du simple texte, parce que tout encadrer ferait perdre son sens au cadre :

- l'indication sous un champ (`current-price-hint`, « Between 0 and the position size ») ;
- la raison portée par une ligne de liste (`protective-refusal`) ;
- **ce que l'ordre va faire**, tant que c'est ordinaire : « Closes your long 0.30. », le stop de départ d'un
  trailing. La même phrase prend le cadre jaune quand elle devient un risque : « Flips your short… », un
  stop plus loin du prix que l'ancien.

Le verdict « Execution risk » de la confirmation garde sa forme : c'est une note, avec ses critères dessous.

⚠️ Les formulaires d'ordre, les paires du bot et les messages du chart sont passés à `app-notice`. Les écrans
qui gardent leur ancienne forme sont listés dans
[roadmap.md](roadmap.md#les-écrans-qui-nont-pas-encore-app-notice-2026-12-31). Ne pas y ajouter une forme de
plus : prendre le composant.

### Un contrôle indisponible dit pourquoi

« + TP » était désactivé, donc à moitié transparent : son vert terni a été lu comme un
mauvais choix de couleur, et rien ne disait que les TP prenaient déjà 100 %.

| pourquoi il est indisponible     | ce que l'écran montre                                                                             |
| -------------------------------- | ------------------------------------------------------------------------------------------------- |
| il n'y a plus rien à ajouter     | un texte gris à la place du bouton : « TP 100% » (`strategy-side`)                                |
| il manque une saisie ou un choix | ce qui manque, écrit à côté (`blocked-reason.util.ts`) ; ou un bouton actif qui le dit au toucher |
| la donnée ne le permet pas       | la raison sur la ligne : « delisted » (`market-picker-modal`)                                     |
| une réponse est attendue         | le bouton désactivé, avec un indicateur, le temps de la réponse                                   |

**Un bouton qui engage de l'argent reste bloqué tant que l'ordre est faux.** C'est la raison
qui doit s'écrire, pas le blocage qui doit sauter.

GOV.UK conseille d'éviter les boutons désactivés, peu contrastés et déroutants
([Button](https://design-system.service.gov.uk/components/button/)). Le Nielsen Norman Group
les accepte, désaturés mais lisibles
([Button states](https://www.nngroup.com/articles/button-states-communicate-interaction/)).
Ici, la couleur d'un bouton a un sens (long, short, TP, SL) : ternie, elle garde ce sens et
paraît seulement ratée. D'où le gris.

### Une page longue se mesure en écrans de téléphone

Hauteur du contenu divisée par la hauteur visible, à 360 × 780, avec la donnée la plus
chargée que l'écran recevra. **Au-delà de trois écrans, proposer un découpage avant de
coder.** Ce seuil est le nôtre, aucun standard ne le donne.

1. **Enlever d'abord** ce qui se répète ou ne sert pas.
2. **Des sujets longs, ou liés entre eux** : une vue d'ensemble, et une fiche par sujet. C'est
   ce qui a ramené l'éditeur de stratégie de treize écrans à deux
   ([overview.md](strategies/overview.md#une-vue-densemble-et-une-fiche-par-chose-à-éditer)).
3. **Des sections courtes et indépendantes** : repliables, leurs titres tous visibles. Le
   Nielsen Norman Group les recommande sur mobile, et prévient qu'un contenu long y
   désoriente
   ([Accordions on Mobile](https://www.nngroup.com/articles/mobile-accordions/), 2015). Le GDS
   britannique les a abandonnées pour ses formulaires, notamment parce qu'une réponse peut y
   faire apparaître ou disparaître une section
   ([No more accordions](https://userresearch.blog.gov.uk/2015/08/13/no-more-accordions-how-to-choose-a-form-structure/),
   2015).

Quel que soit le découpage, une anomalie se voit d'en haut et mène à l'endroit où elle se
corrige : une section repliée ou une fiche fermée ne la cache pas. Et le bouton retour du
téléphone remonte d'un cran, il ne quitte pas l'écran.

### Chaque état se montre avant d'être livré

Vide, plein, en erreur, en attente, éteint : une proposition les liste et les montre, une
vérification passe par chacun, et le compte rendu nomme ceux qui n'ont pas été vus. L'état
« plein » de « + TP » n'avait été ni montré ni annoncé ; c'est l'utilisateur qui l'a trouvé.

### Un bouton se dessine à 40 px et se touche à 48

Les 48 × 48 dp d'Android sont ceux de la **zone touchée**, qui peut dépasser le dessin
([Touch target size](https://support.google.com/accessibility/android/answer/7101858?hl=en)). Le
bouton de Google, lui, se dessine à 40 dp, 32 pour le petit (`ButtonSmallTokens.kt` et
`ButtonXSmallTokens.kt`, Material 3 pour Compose), et sa zone s'étend seule. La WCAG demande 24 px
au moins (2.5.8), 44 à son niveau le plus strict (2.5.5).

| bouton                                                            | dessin  | zone touchée |
| ----------------------------------------------------------------- | ------- | ------------ |
| courant, et celui d'un `app-notice`                               | 40 px   | 48 px        |
| en bas d'une feuille d'ordre : celui qui envoie, et « Cancel »    | 48 px   | 48 px        |
| choix en rangée (25 / 50 %, 24h), actions d'une carte : `compact` | 32 px   | 48 px        |
| puce (`ion-chip`), intervalle du chart                            | 32 px   | 48 px        |
| texte d'un en-tête (« Save », « Cancel »), sans cadre visible     | 32 px   | 48 px        |
| natif posé sur une carte (la croix et le crayon de la watchlist)  | le sien | 48 px        |

- **Rien à demander pour un `ion-button` ou une `ion-chip`** : `src/styles.scss` leur donne ces tailles. Seules les
  exceptions se déclarent. `size="small"` ne change plus que le texte et les marges.
- `compact` se réserve aux choix en rangée, aux actions d'une carte ouverte et au geste secondaire d'une ligne serrée,
  jamais à ce qui envoie un ordre : un bouton qui ouvre une feuille à confirmer peut l'être.
- Un `<button>` natif prend la classe `touch-target`, avec `touch-target--icon` s'il est étroit et sans voisin, ou fait
  48 px lui-même. Une icône ou un texte ne se rend pas cliquable : c'est un `ion-button`.
- Les boutons d'une fenêtre de confirmation et la croix d'un toast sont ceux d'Ionic : `src/styles.scss` les met à 48 px.
- **La zone déborde du dessin, donc il lui faut la place** : 4 px au-dessus et en dessous d'un bouton de 40, 8 pour un de 32.
  Une liste collée dessous la recouvre, un parent en `overflow: hidden` la coupe. Ça se mesure à 360 px.
- En largeur, 40 px suffisent : dans une rangée serrée, une zone plus large prendrait celle du voisin. L'exception est le
  crayon et la croix **dans** une puce, 24 et 31 px de large sur 32 de haut (la WCAG en demande 24).
- `src/app/shared/testing/touch-target.spec.ts` garde la règle et porte la liste des exceptions. Il lit les gabarits et les
  styles, il ne mesure rien : une zone recouverte lui échappe.
- Dessinés à 48 px le 2026-12-31, les boutons ont paru trop grands le jour même : la règle parlait déjà de la
  zone touchée, le code avait agrandi le dessin.

Où en sont les écrans :
[roadmap.md](roadmap.md#les-écrans-face-aux-règles-décran--cinq-écarts-corrigés-2026-12-31).

## Un badge monoligne se centre sur ses capitales, et se mesure

Le texte d'un `ion-badge` se lisait **1,4 px trop haut** — sur `BUY` / `SELL` de
Trade History comme sur le compteur d'ordres de l'en-tête du détail. Mesuré le
2026-10-15 : 3,67 px d'espace au-dessus de l'encre, 6,53 px en dessous, dans un
badge de 18 px. Rien ne le signalait, et l'œil ne le désigne pas : il voit une
pastille « un peu bancale ». Ionic centre la **boîte de ligne** (`padding: 3px 4px
4px`), et dans Roboto l'encre des capitales n'y est pas centrée.

La règle, pour tout élément à **une seule ligne** de texte dans une boîte à fond
(badge, puce, compteur, étiquette de côté) :

- **`text-box: trim-both cap alphabetic`** sur le conteneur de blocs qui porte le
  texte, et un padding **symétrique**. La boîte de ligne est rognée aux
  capitales et à la ligne de base : le padding devient la seule marge. Global
  pour `ion-badge` dans `src/styles.scss` — ne pas le refaire par composant.
- **Le texte nu d'un enfant flex n'est pas un conteneur de blocs** : `text-box`
  ne s'y applique pas. Un badge centré par flex (le compteur rond) enveloppe son
  texte dans un `span` en `display: block`, c'est lui qui porte la règle.
- **Un rond tant qu'un chiffre y tient, une pastille au-delà** : hauteur fixe,
  `min-width` égal à la hauteur, `border-radius` de la **moitié** de la hauteur.
  `border-radius: 50%` déformerait la pastille en ellipse à deux chiffres.
- **Un repli, parce que le WebView n'est pas Chrome** : `text-box` demande
  Chrome 133 ou Safari 18.2. Sous `@supports not`, le padding compense la boîte
  de ligne non rognée (`5px - 0.1145em` / `5px - 0.1745em`, réglé sur Roboto).
  C'est une approximation **par police** : sur Arial il laisse le texte ~0,7 px
  trop haut, et seul `text-box` garantit l'alignement.
- **Un glyphe dans un badge** (l'escalier du trailing, l'alerte d'une paire que le bot
  n'exécute pas ; ▲, ▼, ■ des badges de côté jusqu'au 2026-11-20) se pose **hors du
  flux du texte** : la classe `badge--glyph` sur le badge élargit son padding
  gauche, `.badge-glyph` y place un SVG ou une `ion-icon` de 7 px (`--badge-glyph-size` : 9 pour l'escalier, 12 pour l'alerte) en absolu, centré sur la boîte
  (`styles.scss`). La ligne du badge ne contient ainsi que son texte, et le texte
  se centre par la seule règle commune. Deux essais l'ont dicté, le 2026-11-18 :
  le badge en `flex` (le rognage ne s'applique plus, 21,2 px au lieu de 18,02),
  puis le SVG **en ligne**, relevé d'une fraction d'em — centré à 0,00 px dans le
  navigateur de développement, texte 1 à 2 px trop bas sur le téléphone. Une `ion-icon` laissée
  en ligne se pose de même au mauvais endroit : 1,62 px trop haut sur l'alerte, relevé le
  2026-12-28.

**Se vérifie par mesure, pas à l'œil** : un demi-pixel ne se voit pas sur une
capture, et c'est ce demi-pixel qui fait un badge bancal. Poser une sonde
`inline-block` de hauteur nulle sur la ligne de base du badge donne la position
de la baseline ; `measureText().actualBoundingBoxAscent` donne la hauteur de
l'encre. L'écart entre l'espace du haut et celui du bas doit tomber sous 0,1 px
(mesuré après correctif : 0,02 px sur `BUY`, `SELL` ; 0,12 px sur le compteur à
1, 2 et 3 chiffres). Le **repli se mesure aussi**, en forçant `text-box: normal`
et son padding sur un badge.

**Roboto est installé sur le PC de développement depuis le 2026-11-20** (les TTF
statiques de Google Fonts, pour tous les utilisateurs), et le navigateur de l'app le
rend : un texte témoin mesure 789,77 px en `Roboto, monospace` comme en
`Roboto, serif` (le repli n'est plus pris), contre 822,13 px en Arial. Piège : fermer
la fenêtre de l'app ne la quitte pas, et un navigateur ne voit que les polices
installées avant son démarrage. Le vérifier ainsi avant une mesure fine, sur une autre
machine aussi (le MacBook).

**Mesuré sur le téléphone le 2026-11-20** (Xperia 1 III, Android 13, l'APK Capacitor :
**WebView** Android 157, `wv` dans la signature, pas Chrome ; densité 2,625), par
`chrome://inspect` en USB :

- la WebView **ne trouve pas « Roboto » par son nom** : `Roboto, monospace` mesure
  844,94 px comme `monospace` seul, `Roboto, serif` 850,75. La pile de l'app
  (`Roboto, "Helvetica Neue", sans-serif`) y descend donc jusqu'à **`sans-serif`** ;
- `sans-serif` y est **Roboto** : DevTools, « Rendered Fonts » sur un badge SHORT,
  `Roboto-Regular`, fichier local ;
- **mêmes proportions que le Roboto du PC** : 789,77 px en `sans-serif` (789,77 sur le
  PC), 795,92 en graisse 500 (795,93 sur le PC). La pile entière de l'app : 789,77.

Le texte se mesure donc sur le PC avec les métriques du téléphone. Restent la densité
(environ 1 contre 2,625) et le rendu des glyphes, d'où la capture du téléphone pour un
alignement au pixel. ⚠️ Le test `Roboto, monospace` contre `Roboto, serif` ne vaut que
sur le PC : sur le téléphone, il dirait « pas de Roboto » alors que Roboto est dessiné.

Avant cette date, la page y était rendue en Arial, la police de repli. La première mesure du repli, notée « sur
Roboto », avait été faite sur Arial : sur Roboto, ce repli laissait le texte
0,69 px trop bas (0,29 sur la puce HIP-3). Pour mesurer sur Roboto, le charger dans la page
(une feuille Google Fonts injectée, le temps de la mesure) et poser
`font-family: Roboto` sur les badges — inutile depuis l'installation, sauf sur une
machine qui ne l'a pas. `document.fonts.check` répond `true` même pour une police
absente, il ne prouve rien ; comparer la largeur d'un texte en `Roboto, monospace` et
en `Roboto, serif` le dit (égales : Roboto est pris). Chiffres du 2026-11-18, repli livré :
0,09 px à 11,2 px, 0,18 px sur HIP-3 (9,9 px) ; le reste vient de l'arrondi de
la ligne de base aux pixels de l'écran.

⚠️ Cette mesure est celle d'une **police**, d'un **navigateur** et d'un **écran** :
elle n'a pas été refaite sur un appareil réel (iOS, Android), où la police
système peut différer.

### L'écran de référence est un vrai téléphone, pas le navigateur de développement

L'app se lit sur un **téléphone Android** — aujourd'hui un Xperia 1 III (Android 13,
Chrome 157, écran à forte densité), la police du système étant **Roboto**. Le
navigateur de développement n'en est qu'une approximation : la police est la même
depuis le 2026-11-20 (Roboto installé sur le PC, proportions identiques à celles du
téléphone, mesurées ; Arial avant cette date), mais la densité de pixels et l'arrondi
des positions diffèrent. Un écart
d'un pixel y est invisible et devient visible sur l'appareil — vu le 2026-11-18, un
badge centré à 0,00 px dans le navigateur, trop bas de 1 à 2 px sur le téléphone.

D'où, pour tout ce qui place du texte au pixel près (badge, puce, compteur, glyphe
à côté d'un texte) :

- **la police décide de la position** : hauteur des capitales, ascendante,
  ligne de base varient d'une police à l'autre, et un réglage exprimé en `em` ou en
  pixels sur une police est faux sur une autre. Mesurer sur **Roboto chargé**, jamais
  sur la police par défaut du PC ;
- **préférer une construction qui ne dépend d'aucune métrique de police** à un
  réglage fin : `text-box` plutôt qu'un padding calculé, un glyphe centré sur la
  boîte plutôt que relevé sur la ligne de base ;
- **ne pas déclarer juste ce qui n'a été vu que dans le navigateur** : la
  vérification finale d'un alignement fin est une capture native du téléphone (PNG
  pleine résolution), mesurée au pixel. Tant qu'elle manque, le dire.

---

# Tests

`npx ng test --watch=false` — Vitest via `@angular/build:unit-test`.

## À quoi ils servent ici

Les tests sont la **spécification exécutable** de ce dépôt. Trois rôles, dans cet ordre
d'importance :

1. **Dire ce qui est attendu.** Un spec se lit avant l'implémentation : c'est le chemin le
   plus court vers le contrat d'une fonction, et le seul qui ne mente pas — un commentaire
   peut vieillir, un test vert ne peut pas.
2. **Empêcher un retour en arrière.** Un défaut corrigé et non verrouillé revient.
3. **Permettre de se corriger seul.** Un échec doit nommer l'invariant violé, pas
   seulement signaler que « quelque chose » ne va plus.

Pour un agent qui découvre ce code, le troisième rôle dépend entièrement du premier : un
test qui décrit une intention apprend quelque chose, un test qui recopie l'implémentation
n'apprend rien et fige le bug avec.

## Écrire un test qui apprend quelque chose

Ce qui rend un spec utile à quelqu'un — humain ou agent — qui arrive sans le contexte :

- **Nommer la règle, pas la mécanique.** `it('never reports the conditions array as the offending line')`
  est une phrase de spécification ; `it('works')` n'en est pas une. Le nom seul doit
  suffire à comprendre ce qui est promis.
- **Un invariant par test.** Un échec désigne alors exactement la règle enfreinte. Un test
  qui vérifie dix choses dit seulement qu'une des dix a lâché.
- **Commenter l'attendu quand il surprend.** Les specs d'ici rappellent l'incident —
  « `conditions` est un tableau : le retenir signalerait la liste entière ». Cette phrase
  empêche qu'on « simplifie » plus tard une assertion qui avait une raison d'être.
- **Couvrir les bords qui définissent le contrat** : absent, vide, inconnu, plus récent
  que ce build. C'est là que vit l'intention, et c'est ce qu'on ne devine pas en lisant
  l'implémentation.
- **Des fixtures réalistes.** Un `StrategyRules` vraisemblable enseigne la forme de la
  donnée en même temps qu'il teste ; un `{ a: 1 }` n'enseigne rien.
- **Exprimer l'intention, pas le moyen.** Si refactorer sans changer le comportement casse
  le test, il testait l'implémentation.

Et la règle de méthode, sur un outil qui engagera de l'argent : **un test de régression
s'éprouve sur le code cassé.** Retirer la correction, vérifier que le test tombe — et
qu'il tombe pour la bonne raison, sans emporter les autres. Un test qui passe dans les
deux cas ne protège de rien et donne une fausse assurance, ce qui est pire que pas de test
du tout.

### Une mutation qui ne compile pas n'est pas une lacune

Deux issues se ressemblent et ne veulent pas dire la même chose :

- **la mutation compile et ne casse rien** → lacune. Soit un test manque, soit le code
  muté ne sert à rien et doit partir. C'est ce qui a fait retirer le garde `!dex` de
  `dexLabel` et ajouter le test du dex principal dans `pair-market-status.util` ;
- **la mutation ne compile pas** → le compilateur couvre déjà le cas, et plus solidement
  qu'un test : il le vérifie à chaque build, pas seulement quand la suite tourne.

Le cas typique est une **union discriminée**. Dans `readAvailableCapital`, supprimer la
sortie anticipée sur `no-balance-entry` rend `balance.total` inaccessible — ce membre ne
porte pas ce champ, et TypeScript refuse. La branche est donc indéboulonnable.

Ce qu'il faut faire alors, et qui vaut mieux que de forcer la mutation avec un `as any` —
lequel mesurerait la couverture d'une forme de code qui ne partirait jamais en production :

1. **muter le sens plutôt que la structure** : garder la branche, lui faire rendre le
   mauvais statut ou le mauvais actif. Ça compile, et ça doit faire rougir ;
2. **l'écrire** là où quelqu'un le lira. Un refactoring qui assouplirait l'union — rendre
   un champ optionnel sur tous les membres, par exemple — retirerait ce garde en silence,
   et aucun test ne s'en apercevrait.

## Où porte l'effort

**Le domaine d'abord, les services ensuite** — mais ce n'est pas un classement
d'importance, c'est une conséquence de conception.

Le domaine est fait de fonctions pures : pas de double, pas d'ordonnancement, une entrée
et une sortie. C'est là que le rapport entre ce qu'un test coûte et ce qu'il garantit est
le meilleur, et c'est là que se trouvent les règles métier qu'un agent doit comprendre —
ce qu'est une stratégie valide, où pointe une anomalie, sur quelle échelle se lit un
opérande. Un spec de domaine est une définition ; un spec de service est une mise en
situation.

D'où la règle de construction : **quand une décision est difficile à tester, c'est qu'elle
est au mauvais endroit.** La sortir en fonction pure et la tester là. C'est exactement ce
qui s'est passé pour les panneaux du chart — `position-segments`, `expression-series` et
`strategy-markers` ont été extraits des services qui les utilisaient, et ces services sont
devenus des enveloppes d'appels à lightweight-charts, que le navigateur vérifie mieux
qu'un double.

Les services ne disparaissent pas pour autant : ils parlent à l'extérieur, portent l'état,
orchestrent — et ce sont eux dont une panne muette se paie. C'est la dette actuelle. Le
domaine est très bien couvert (arbre de règles, chemins, anomalies, échelles, séries) ; la
couche service beaucoup moins.

Testés : `auth.service`, `bot.service`, `strategy-library.service`, `user.service`,
`chart-analysis.service`, `available-capital.service`, `config.service`, `storage.service`,
`secure.storage.service`, `watchlist.service`, et le `strategy-builder.store`. Les deux derniers sont de minces
enveloppes HTTP : leur spec épingle le **contrat de l'appel** (verbe, URL lue à l'appel,
corps transmis tel quel, jeton demandé ou non, erreur non avalée), et chaque test a été
éprouvé en cassant le code (huit mutations, huit tuées, le 2026-10-15). Ce qu'ils ne
couvrent pas : ce que l'écran fait de la réponse, qui vit dans les pages.

`available-capital.service` est d'une autre nature : il porte de la **logique** (TTL, requête
en vol partagée, échec non figé, `invalidate`). Sa spec fixe les trois règles — ne pas
bombarder, ne pas figer une panne, ne pas faire passer l'ignorance pour un zéro — et a été
éprouvée par douze mutations, toutes tuées (le 2026-10-15). Deux d'entre elles ont dû être
rejouées : une ne compilait pas, une ne changeait rien au comportement.

Pas encore couverts, par ordre de ce que leur défaillance coûterait :

| Service         | Ce qu'une panne muette y coûterait  |
| --------------- | ----------------------------------- |
| `hyperliquid-*` | données de marché et statut d'ordre |

✅ **Quatre défauts relevés en écrivant ces specs, corrigés le 2026-10-15** — chacun a son test,
et chaque correctif a été éprouvé en le cassant (dix-sept mutations, toutes tuées, dont une
rejouée parce qu'elle ne compilait pas) :

- `StorageService` écrit **tout en JSON, chaînes comprises**. Une chaîne qui ressemblait à du
  JSON revenait transformée (`'123'` rendait le nombre `123`). La lecture reste tolérante : une
  ancienne chaîne brute (`dark`, `0x…`) revient telle quelle, donc aucune migration. ⚠️ Seule une
  ancienne chaîne brute qui _ressemblait_ à du JSON resterait mal lue ; aucune n'existe.
- `set(k, undefined)` (ou une fonction) **lève** `TypeError` en nommant la clé, au lieu d'écrire
  la chaîne `"undefined"`. Pour effacer : `null`, ou `remove`. Même règle côté
  `SecureStorageService`, où une erreur de programmation ne se déguise pas en `false`.
- `SecureStorageService.get` distingue **absent** (`null`) de **illisible** (lève
  `SecureStorageReadError`). L'existence se demande à `keys()` et non au texte du rejet de
  `get`, qui se reformule d'une version du plugin à l'autre — un message inconnu aurait été pris
  pour une absence, le défaut même qu'on corrige.
- `ConfigService.loadConfig` complète **champ par champ** depuis le défaut du build, avec un
  `console.warn` qui nomme les champs, conserve les champs qu'il ne connaît pas (une config
  écrite par un build plus récent n'est pas amputée) et **refuse** une valeur qui n'est pas une
  chaîne ou un objet — la config courante reste en place.

Et la conséquence côté session : `AuthService` ne **réécrit** plus jetons ni wallets tant que la
restauration a échoué (`restoreFailed()`, `assertSessionRestored`). Un trousseau verrouillé
laissait les signaux vides, et la connexion suivante remplaçait la table des jetons stockée par
un seul élément, effaçant ceux des autres wallets une fois le trousseau redevenu lisible. Une
restauration ratée est retentée une fois avant de refuser ; `login` et `removeUserWallet`
lèvent alors un message qui dit quoi faire.

⚠️ Non vérifié : le chemin d'**écriture** du nouveau format dans le navigateur (aucun réglage de
l'utilisateur n'a été réécrit pour le mesurer) ; il l'est par les specs, dont le double du plugin
est copié de son implémentation web. Et sur un appareil réel, `keys()` du plugin natif n'a pas
été exercé. Reste aussi sans interface : `restoreFailed()` n'est montré nulle part, l'utilisateur
ne voit l'échec qu'au moment de se connecter.

Les services de pane et d'overlay (`expressions-pane`, `strategy-positions-pane`,
`indicator-overlay`) sont le cas traité plus haut : leur logique testable est déjà sortie,
ce qui reste est de l'appel de librairie — c'est là que la vérification dans un navigateur
reste le bon outil.

## Les stubs Ionic

Importer quoi que ce soit de `@ionic/angular` charge **tout** son bundle, y compris une
ligne d'import ESM cassée sous Vitest
([ionic-framework#30982](https://github.com/ionic-team/ionic-framework/issues/30982)), au
moment même où le fichier du composant testé est chargé — avant que `TestBed` n'entre en
jeu. Ni `CUSTOM_ELEMENTS_SCHEMA` ni `TestBed.overrideComponent` ne peuvent intercepter ça
après coup.

`src/app/shared/testing/ionic-stubs.ts` fournit des remplaçants minimalistes, branchés par
un **alias `resolve`** dans `vitest.config.ts`. Un spec n'a rien à déclarer.

Deux détails qui ont coûté cher :

- **Un alias, pas un `vi.mock`.** Le `vi.mock` d'un fichier de setup passait par un
  registre propre à chaque worker Vitest, qui échouait à résoudre le chemin **au-delà de
  15 fichiers de spec en mode watch** (`Cannot read properties of undefined (reading
'trim')`), chaque fichier supplémentaire faisant tomber un spec de plus — sans rapport
  avec le contenu du spec accusé. Un alias est résolu au chargement du module.
- **Des expressions ancrées, pas des chaînes.** Vite fait de la correspondance par
  sous-chaîne : `find: '@ionic/angular'` capturerait aussi `@ionic/angular/standalone`.

Un symbole Ionic manquant dans un nouveau spec s'ajoute à `ionic-stubs.ts` — c'est la
règle que le fichier documente lui-même.

## Le garde-fou de catalogue

`src/app/shared/testing/no-catalog-imports.spec.ts` parcourt tout `src/app` et refuse
qu'un catalogue du paquet partagé soit importé comme valeur. Il porte la liste exacte des
symboles interdits et les exceptions nominatives. Le raisonnement est dans
[ecosystem.md](ecosystem.md#le-catalogue-vient-du-serveur).

---

# Formatage

## Fins de ligne

**LF partout**, y compris dans la copie de travail Windows. La règle est portée par
`.gitattributes` (`* text=auto eol=lf`), versionné, et non par `core.autocrlf` : une
config de machine n'existe ni sur l'autre poste ni sur une CI, et ne survit pas à un
clone neuf.

Avant ça, git sortait les fichiers en CRLF sur Windows pendant que Prettier les
réécrivait en LF (`prettier.config.js` : `endOfLine: 'lf'`). Les deux se repassaient les
mêmes fichiers, avec trois symptômes qui n'avaient pas l'air liés :

- `prettier --check` déclarait mal formatés des fichiers intacts ;
- `npm run format` remplissait le diff de fichiers qu'on n'avait pas touchés ;
- `scripts/android/*.sh` se retrouvaient avec un CR derrière le shebang — celui-là ne
  se voyait que sur la machine qui les exécute, donc jamais depuis Windows.

Si un diff de fins de ligne réapparaît, la cause est locale avant d'être ailleurs :

```bash
git config core.autocrlf     # doit valoir false dans ce dépôt
git ls-files --eol <chemin>  # i/ = index, w/ = copie de travail ; les deux en lf
```

⚠️ La même règle vaut pour `trading-shared-types` et le dépôt du bot, qui n'ont pas
encore de `.gitattributes` : le problème vient du poste Windows, pas de ce dépôt-ci.

## Un `npm install` ne suffit pas : `ng serve` resert l'ancienne version

Mettre à jour une dépendance **pendant** qu'un serveur de développement tourne ne
change rien à ce qu'il sert. Angular pré-bundle les dépendances au démarrage (cache
`.angular/`), et `npm install` n'invalide pas ce cache : le processus continue de
servir la version d'avant.

**Rencontré trois fois en deux jours**, les 2026-10-11 et 2026-10-12, sur
`trading-shared-types` 0.28.0 puis `hl-shared-types` 0.0.25 et 0.0.26. Les symptômes ne
désignent pas la cause :

- `tsc`, `ng build` et les tests passent — ils lisent `node_modules`, pas le cache ;
- l'écran, lui, se comporte comme avant, ou **pire** : un bloc entier peut disparaître
  du DOM sans erreur visible, parce que la compilation du composant a échoué côté
  serveur et que le navigateur garde l'ancien module ;
- `VersionMismatchBannerComponent` l'a signalé une fois — « local 0.27.0, server
  0.28.0 » — alors que `node_modules` portait bien la 0.28.0. Le bandeau disait vrai :
  c'est le **bundle** qui était vieux, pas le paquet.

Le remède est le même à chaque fois :

```bash
# après tout npm install d'une dépendance, redémarrer le serveur
npm start
```

⚠️ La même chose vaut pour le bot et le gateway en mode `watch` : ils recompilent le
TypeScript à chaque écriture, mais ne relisent pas `node_modules`. Une tournée de tag
qui traverse les dépôts se termine donc par un redémarrage de chaque processus, pas
seulement par des `npm install`.

## Prettier

`npm run format` réécrit tout `src/` — sans bruit depuis la normalisation ci-dessus.
Formater **fichier par fichier** reste possible :

```bash
npx prettier --write <chemin> [<chemin>…]
```

**Les six dépôts, au 2026-10-16.** Chacun a sa config Prettier, des fins de ligne LF imposées
par `.gitattributes`, et deux familles de largeur :

| Largeur | Dépôts                                                            |
| ------- | ----------------------------------------------------------------- |
| 100     | `hyperliquid-mobile`, `hl-shared-types`, `trading-shared-types`   |
| 80      | `nest-trading-bot`, `nest-hyperliquid-gateway`, `nest-mongo-user` |

Les bibliothèques de types suivent le mobile, qui les consomme ; les services Nest gardent 80,
parce que passer à 100 y réécrirait 102 fichiers sur 137 (bot) et 41 sur 59 (gateway), sans
rien gagner. Hors du mobile, le format se contrôle **par ESLint** (`prettier/prettier` en
erreur) : `npm run lint` pour le gateway et `hl-shared-types`, `lint:check` pour le bot
(`lint` porte `--fix`).

Deux règles à ne pas rouvrir :

- **Aucune surcharge `endOfLine: 'auto'` dans ESLint.** Elle contredit `.prettierrc` (`lf`) et
  laisse passer un CRLF. Retirée du bot, du gateway et de `nest-mongo-user` ; un fichier CRLF
  y est maintenant refusé (`Delete ␍`), mesuré.
- **`noSemi` n'existe pas** : c'est `semi`. Prettier l'ignore avec un avertissement à chaque
  passage ; il était dans le gateway et `nest-mongo-user`.

Deux exceptions qui n'en sont plus :

- `trading-shared-types` n'avait **ni config ni dépendance** Prettier : le lancer appliquait ses
  défauts (guillemets doubles) à 36 fichiers sur 43. Il a maintenant la config de
  `hl-shared-types`, un `format` / `format:check`, et la règle dans ESLint ; la passe de
  reformatage est isolée dans son propre commit, listé dans `.git-blame-ignore-revs`.
- `nest-trading-bot/docs/` était hors format (18 fichiers) et évité par prudence. Formaté le
  2026-10-16, et vérifié : une fois ôtée la ponctuation purement structurelle, le texte de
  chacun des 18 fichiers est identique à l'ancien. ⚠️ Une seule altération réelle est apparue,
  dans `known-gaps.md` : une phrase dont une ligne commençait par `+ 25 (momentum)` se lisait
  comme un élément de liste. Prettier l'avait rendu explicite ; la phrase a été réécrite pour
  qu'aucune ligne ne commence par `+`, `-` ou `*`. **Un signe d'opération en tête de ligne,
  dans une phrase enroulée à la main, est un élément de liste en Markdown.**

---

# Git

**Ne jamais committer, tagger ou pousser sans demande explicite.** Proposer un message
conventionnel et laisser l'utilisateur l'exécuter est le mode de fonctionnement établi,
dans les trois dépôts.

Les messages sont en anglais, au format conventionnel, et le corps dit **pourquoi**. Un
changement qui mêle un correctif indépendant et une fonctionnalité se découpe en deux
commits ; quand les deux touchent le même fichier, préparer l'index pour le premier et
laisser l'arbre de travail complet fonctionne bien — le commit prend ce qui est indexé,
le suivant prend le reste.

**Ne jamais éditer `package.json("version")` à la main**, ici ou dans les dépôts liés :
l'utilisateur lance `npm version` lui-même. La dépendance aux types partagés est épinglée
par tag git ; la faire évoluer est une décision.

**Vérifier l'état réel avant de ré-implémenter.** Lire le fichier et `git log` avant de
refaire une étape supposée manquante.

---

# Vérifier dans un navigateur

L'app tourne sur `http://localhost:4200`. Les URL des services sont saisies dans
l'application et stockées sous `app_hl_config` ; tant que cette clé est absente, le build
de développement pré-remplit le formulaire depuis `environment.defaultConfig`
(voir [ecosystem.md](ecosystem.md#configuration-à-lexécution)).

Deux pièges :

- une **navigation directe** vers une URL `/secure/...` renvoie à l'écran de connexion,
  le garde s'exécutant avant la restauration de session. Passer par l'interface ;
- une modale Ionic **fermée traîne un instant dans le DOM** : `querySelectorAll('ion-modal')`
  peut renvoyer celle qui vient de se fermer. Cibler par titre ou par composant.

Et un rappel de méthode, que le 2026-10-14 a **borné** :

- pour ce que le DOM porte — un libellé, une puce, un bloc présent ou absent — quand une
  capture contredit le DOM, c'est la capture qui ment. Interroger l'état réel
  (`read_page`, une requête DOM) plutôt que conclure d'une image ;
- pour ce qu'un **canvas peint** — le chart de la watchlist et sa surcouche d'ordres — ni
  le DOM ni l'API du chart ne disent ce qui est à l'écran, et la capture devient la seule
  preuve. Un marqueur au bon temps, sur la bonne série, à une coordonnée dans la fenêtre
  peut n'être jamais dessiné ; ce défaut-là a survécu à quatre tours de correctifs tous
  vérifiés sur des coordonnées calculées. Les sondes qui mentent et ce qui compte comme
  preuve : [chart-overlays.md](watchlist/chart-overlays.md#ce-qui-est-peint-nest-pas-ce-qui-est-posé).
