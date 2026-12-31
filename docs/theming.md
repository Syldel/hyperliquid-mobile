# Thème

## Deux couleurs, et tout le reste s'en déduit

`src/theme/variables.scss` part de quatre valeurs — un fond et un texte, en clair
et en sombre :

```scss
$light-background: #feffff;
$light-text: #1d1d1d;
$dark-background: #1d1d1d;
$dark-text: #feffff;
```

Les **dix-neuf paliers** qu'Ionic interpole entre le fond et le texte
(`--ion-background-color-step-50` … `-950`, et leurs symétriques
`--ion-text-color-step-*`) ne sont plus écrits à la main : `stepped-colors` les
calcule, par pas de 5 %. Un palier est un point sur le segment qui va du fond au
texte, rien d'autre.

Trente-huit valeurs hexadécimales étaient auparavant collées dans `:root`. Elles
étaient justes, mais plus rien ne disait de quoi elles descendaient — et elles
n'existaient **que pour le thème clair**.

> Vérifié le 2026-09-29 en comparant les CSS compilés avant et après : les
> trente-huit paliers clairs sortent avec exactement les mêmes canaux. Seule la
> notation change (`rgb(243, 244, 244)` là où on lisait `#f3f4f4`) : depuis
> Sass 1.79, une couleur calculée n'est plus réémise en hexadécimal.

## La règle : le sombre vit à un seul endroit

**Deux chemins** mènent au thème sombre, et c'est la source de tous les ennuis
qu'a connus ce fichier :

| Chemin        | Quand                                         | Sélecteur                             |
| ------------- | --------------------------------------------- | ------------------------------------- |
| classe        | l'utilisateur a choisi « dark » explicitement | `.dark-theme`                         |
| requête média | mode `auto` — **le défaut**                   | `@media (prefers-color-scheme: dark)` |

`ThemeService.applyTheme` n'ajoute `dark-theme` ni `light-theme` **que** pour un
choix explicite (`currentTheme !== 'auto'`). Un utilisateur qui n'a jamais
touché au réglage passe donc par la requête média, pas par la classe.

Les deux branches appliquent maintenant le **même mixin**, `dark-mode-vars`.
C'est la règle : tout ce qui distingue le sombre du clair y vit, et nulle part
ailleurs. Vérifié le 2026-09-29 sur le CSS compilé — **100 déclarations de
chaque côté, identiques**.

Ce qu'il ne faut plus refaire : `@extend` une palette externe dans une seule des
deux branches. C'était le cas — `.dark-theme` recevait
`@ionic/core/css/palettes/dark.class.css` (paliers et couleurs sémantiques
comprises), la requête média ne recevait que quatre variables. Le sombre était
donc **appliqué à moitié** pour qui ne l'avait pas choisi à la main.

La palette Ionic n'est plus importée : ce qu'elle apportait d'utile est recopié
dans `dark-mode-vars`, avec sa source et sa version en commentaire.

### Une règle qui ne vaut qu'en sombre

Elle ne s'écrit pas à la main dans l'une des deux branches — c'est la faute
d'origine. Le mixin `when-dark` les produit toutes les deux depuis un seul
appel :

```scss
@include when-dark {
  ion-chip.ion-color {
    color: var(--ion-color-base);
  }
}
```

Vérifié le 2026-09-29 : les deux chemins rendent les mêmes douze valeurs de
contraste, et le clair reste identique à ce qu'il était.

## Ce que le défaut coûtait

Mesuré le 2026-09-29 dans le navigateur, mode `md`, sombre système, sur la modale
de protection et le sélecteur d'exchange. Seuil WCAG AA pour du petit texte :
**4,5:1**.

| Endroit                                            |     Avant |     Après |
| -------------------------------------------------- | --------: | --------: |
| Fond de `.summary-section` (texte blanc sur carte) |  **1,10** |     14,72 |
| `.chip-short` — le slug de la stratégie            |  **1,47** |      5,32 |
| Action-sheet « choisir un exchange »               |  **1,60** |     12,39 |
| `.strategy-chip`, `.interval-chip`                 |  **2,09** |      5,32 |
| `.atr-dir` — « ↓ below the anchor »                |  **2,54** |      5,25 |
| Bandeau « enabled, but the bot is not running »    | 2,17–2,64 | 3,42–4,29 |

Et deux défauts qui ne se voyaient qu'en **clair** :

| Endroit                                        | Avant                              | Après                             |
| ---------------------------------------------- | ---------------------------------- | --------------------------------- |
| Bordure de `.summary-section` et `.entry-card` | `0px none` — invisible             | `0.67px solid rgb(232, 232, 232)` |
| Fond du rule-tree                              | `rgb(28, 28, 28)` sur page blanche | `rgb(232, 232, 232)`              |

La méthode pour les colonnes « avant » : les valeurs de l'ancien thème sont
reposées **en style en ligne** sur `documentElement` et sur les éléments visés,
puis retirées. Une injection par feuille de style ne suffit pas — elle perd les
combats de spécificité contre `:root:not(.dark-theme):not(.light-theme)` et
rend des chiffres faux. Recoupement : la reconstitution retrouve à l'identique
les 1,10 et 2,09 relevés en début de séance, avant toute modification.

## Les pièges de couleur, et ce qu'ils ont coûté

### Le `shade` d'Ionic va dans le mauvais sens en thème sombre

Ionic peint le texte d'une `ion-chip` colorée avec `--ion-color-shade`. Assombrir
**éloigne** du fond quand le fond est clair, et l'en **rapproche** quand il est
sombre : le défaut travaille donc contre la lisibilité dans un thème sombre.

Mesuré le 2026-09-29 sur les six couleurs × les deux remplissages, avec de
vraies `ion-chip` hydratées (contraste avec `--ion-color-shade` → avec
`--ion-color-base`) :

| Puce             | Sombre          | Clair         |
| ---------------- | --------------- | ------------- |
| `medium` plein   | 4,22 → **5,32** | 6,76 → 5,70   |
| `medium` outline | 4,76 → 6,00     | 7,56 → 6,37   |
| `primary` plein  | 4,68 → 5,99     | 14,27 → 13,55 |
| `danger` plein   | 3,50 → 4,39     | 6,50 → 5,35   |
| `danger` outline | 3,80 → **4,78** | 7,53 → 6,20   |
| `success` plein  | 5,79 → 7,51     | 2,38 → 1,83   |
| `warning` plein  | 7,26 → 9,49     | 2,00 → 1,53   |
| `tertiary` plein | 4,68 → 5,98     | 2,97 → 2,32   |

La base gagne **partout** en sombre (+0,89 à +2,66 ; en gras, les deux qui
repassent au-dessus de 4,5:1) et perd **partout** en clair (−0,47 à −1,33).
Aucune combinaison ne franchit le seuil vers le bas en clair, mais dégrader un
thème sain pour en réparer un autre n'a pas de sens : la règle est posée dans
`src/styles.scss`, **en sombre seulement**, via `when-dark`.

Le même travers touchait la ligne d'explication d'un bandeau d'alerte, écrite en
`--ion-color-danger-shade` : 6,26:1 en clair, mais 4,16:1 en sombre. Ces bandeaux
sont passés à `app-notice` le 2026-12-31, où tout le texte a la couleur du ton et
où seule la graisse distingue le titre.

Un `shade` n'est pas condamné pour autant : celui de `warning` (`#e0b52b`) tient
6,56:1 en sombre. C'est la marge de la couleur qui décide, pas le principe.

### Deux gris d'Ionic à 1 % du seuil

Le `p` secondaire d'une `ion-label` — « Ratio: 20% · Interval: 60 » sous chaque
paire — prend `--ion-text-color-step-400`, et le placeholder d'une `ion-select`
prend `currentColor` à 60 %. Sur fond clair les deux tombent sur le **même**
`#777777` : 4,47:1 et 4,45:1, pour 4,5 exigés.

Les deux corrections valent dans les **deux** thèmes, donc rien à cantonner au
sombre — l'échelle `--ion-text-color-step-*` s'éloigne du fond quand le palier
baisse, et remonter l'opacité d'un placeholder l'éloigne du fond dans les deux
sens :

|                                    | avant |    après |
| ---------------------------------- | ----: | -------: |
| `p` d'`ion-label`, clair           |  4,47 | **5,24** |
| `p` d'`ion-label`, sombre          |  6,83 |     7,75 |
| placeholder d'`ion-select`, clair  |  4,45 | **5,24** |
| placeholder d'`ion-select`, sombre |  6,80 |     7,75 |

Le placeholder passe par `--ion-placeholder-opacity`, la variable de thème
qu'Ionic expose pour ça, portée de 0,6 à 0,65 — au-delà il se confond avec une
valeur réellement choisie.

⚠️ Le `p`, lui, n'a pas de crochet de thème : il faut **sortir un sélecteur plus
spécifique** que le `.sc-ion-label-md-s p` d'Ionic. `ion-label p` perd le calcul,
`.item ion-label p` le gagne — vérifié, avec `ion-item ion-label p` et
`:where(ion-item) ion-label p` qui perdent aussi. Si une version d'Ionic renomme
cette classe interne, la règle cesse simplement de s'appliquer.

**Un troisième, le message d'une `ion-alert`** (2026-11-26). Ionic le peint en
`--ion-text-color-step-450` (`alert.md.css`) : **3,80:1** en clair sur le fond de
l'alerte, 5,92:1 en sombre. Il passait inaperçu tant que les alertes de l'app ne
portaient qu'une ligne de rappel ; la confirmation avant d'ouvrir une position
sur une paire du bot en fait un paragraphe à lire. Même cran que le `p` ci-dessus,
`step-350`, mesuré sur une vraie `ion-alert` à 360 px avec le message le plus long :

|                          | avant |    après |
| ------------------------ | ----: | -------: |
| message d'alerte, clair  |  3,80 | **5,24** |
| message d'alerte, sombre |  5,92 |     7,75 |

Même piège de spécificité : Ionic écrit `.alert-message.sc-ion-alert-md`, et
`ion-alert .alert-wrapper .alert-message` le bat.

**Un quatrième, l'`ion-note` sans `color`** (2026-12-05). Ionic la peint depuis `--color`, qui
vaut `--ion-color-step-600` à défaut `--ion-text-color-step-400` (`note.md.css`, Ionic 8.8.2) :
le même `#777777`, trouvé sur le résumé des branches de Strategies à 360 px. Deux composants
l'avaient corrigé chacun chez soi (`strategy-builder-modal`, `legacy-migration-modal`) ; une
quarantaine de notes, réparties sur une vingtaine d'écrans, non. La règle est donc **globale**,
dans `styles.scss`, au même cran :

|                                        | avant |    après |
| -------------------------------------- | ----: | -------: |
| `ion-note` sur le fond de page, clair  |  4,47 | **5,24** |
| `ion-note` sur le fond de page, sombre |  6,83 |     7,75 |

Pas de piège de spécificité cette fois : `--color` est la variable que le composant expose, et
posée sur l'élément elle bat son `:host`. Vérifié par des notes témoins : une note sans `color`
prend `step-350`, une note `color="medium"` ou `color="danger"` garde la sienne
(`:host(.ion-color)`). Le correctif local du builder est retiré, celui de `legacy-migration-modal`
gardé : il choisit `medium`, pas le gris de la note.

⚠️ Mesuré sur le fond de page seulement. Une note posée sur un fond relevé suit la règle de la
section suivante — le cran qui passe sur la page ne passe pas forcément sur une carte — mais elle y
gagne dans tous les cas : `step-350` est plus près du texte que `step-400` dans les deux thèmes.

**Un cinquième, l'onglet non choisi d'un `ion-segment`** (2026-12-06). Mesuré sur la page Strategies, à
360 px : 4,49:1 en clair, 6,79:1 en sombre. Au cran `step-350`, 5,24 et 7,75. ⚠️ Corrigé **sur cette page
seulement** (`strategies.page.scss`). Les cinq autres sélecteurs n'ont pas été mesurés et gardent sans doute
le gris d'Ionic : Perp Summary, la connexion, l'ordre de protection, le choix d'indicateur, le choix de marché.
La jonction des charts en a eu un, corrigé puis remplacé le même jour (2026-12-21) par des boutons radio : en
mode Material, un `ion-segment` se dessine en barre d'onglets et se lit comme une navigation, pas comme un
choix.

### Un gris secondaire se choisit **par fond**, pas une fois pour toutes

Le bandeau de résumé du backtest (`.backtest-block`) pose son texte secondaire
sur `--ion-background-color-step-100`, et non sur le fond de page. Sur ce fond
relevé, `--ion-color-medium` tombait à **4,43:1** en sombre — mesuré le
2026-10-11, pour 4,5 exigés sur du 12 px. Le même `medium` tient pourtant 5,21:1
en clair : c'est le fond qui a bougé, pas la couleur.

Le piège est que l'échelle `--ion-text-color-step-*` ne va pas dans le même sens
dans les deux thèmes par rapport à **ce** fond. Mesuré, palier par palier :

| palier sur `.backtest-block` | sombre | clair |
| ---------------------------- | -----: | ----: |
| `--ion-color-medium`         |   4,43 |  5,21 |
| `step-300`                   |   6,47 |  5,05 |
| `step-350`                   |   5,73 |  4,29 |
| `step-400`                   |   5,04 |  3,65 |

`step-400`, qui est le palier retenu ailleurs dans ce document, **échouerait ici
en clair**. `step-300` est le plus discret qui passe des deux côtés : c'est lui
qui a été posé. La leçon porte plus loin que ce bloc — un palier qui marche sur
le fond de page ne se recopie pas tel quel sur une carte.

### Une `opacity` ne remplace pas un rôle

Atténuer avec `opacity` un texte qui porte **déjà** une couleur secondaire
multiplie deux atténuations. `--ion-color-medium` à 60 % sur une carte sombre
tombait à 2,83:1. La taille et le poids hiérarchisent ; l'opacité, sur du texte,
ne fait que le rendre illisible.

Les contrôles **désactivés** font exception : Ionic les passe à `opacity: .5` et
la WCAG (1.4.3) exempte explicitement les composants inactifs. Exempté ne veut pas
dire clair : « + TP » désactivé, à 2,94:1 en sombre et 2,18:1 en clair, passait pour
un vert mal choisi. Depuis le 2026-12-30, un cadre gris qui dit la part prise le
remplace (`strategy-side`), à 5,25:1 et 5,79:1.

### Une chaîne `var()` doit finir sur une variable définie

```scss
/* ✗ */
border: 1px solid var(--ion-border-color, var(--ion-color-step-100));
/* ✗ */
background: var(--ion-color-step-100, #1c1c1c);
/* ✓ */
border: 1px solid var(--ion-border-color, var(--ion-background-color-step-100));
```

`--ion-color-step-*` est l'**ancienne** échelle unifiée d'Ionic, remplacée par le
couple `--ion-background-color-step-*` / `--ion-text-color-step-*`. Ce thème ne
la définit pas, et Ionic lui-même ne l'écrit que comme point de surcharge — ses
propres feuilles s'écrivent `var(--ion-color-step-N, var(--ion-…-step-N))`. La
garder en tête de chaîne est donc juste ; s'arrêter là ne l'est pas.

Les deux conséquences observées : une bordure qui disparaissait en clair (la
déclaration devenait invalide, `0px none`), et un fond de rule-tree figé à
`#1c1c1c` dans **les deux** thèmes — noir sur page blanche en clair, et à une
unité du fond en sombre.

### Un fond teinté de la couleur de son propre texte

Un même idiome, longtemps recopié d'écran en écran. Depuis le 2026-12-31, un message prend
`app-notice`, qui le porte une fois pour toutes ; il n'en reste de copie que dans
`strategy-builder-modal` et `user-fills` :

```scss
border: 1px solid var(--ion-color-danger);
background: rgba(var(--ion-color-danger-rgb), 0.1);
color: var(--ion-color-danger);
```

Le fond monte alors **vers** le texte, et le contraste se referme d'autant.
Ionic fait pareil sur ses puces colorées (`rgba(base, .08)`). Ce n'est pas une
erreur en soi — c'est une teinte discrète qui rattache le bloc à son sens — mais
elle mange une réserve de contraste que le rouge sombre d'Ionic n'avait pas.

Trois pistes mesurées le 2026-09-29, en sombre :

|                     | actuel | sans la teinte | `#f35e69` | **`#ff6b75`** |
| ------------------- | -----: | -------------: | --------: | ------------: |
| titre du bandeau    |   4,29 |           4,78 |      4,69 |      **5,31** |
| ligne « pourquoi »  |   3,42 |           3,80 |      3,36 |      **5,31** |
| `.type-chip` danger |   3,84 |           3,84 |      4,21 |      **4,77** |
| `.alloc-label` SL   |   4,18 |           4,18 |      4,64 |      **5,34** |

Retirer la teinte ne suffit pas : ça ne touche ni `.alloc-label`, qui n'en a
pas, ni la puce — Ionic écrit son fond **en dur**, `--background` ne le reprend
pas. C'est donc la couleur qui monte, dans `dark-mode-vars` seulement :
`--ion-color-danger: #ff6b75`. Valeur dérivée, pas une valeur d'Ionic — le
premier cran qui fait passer les quatre cas. Le noir de `contrast` y gagne
aussi, 5,95 → 7,61:1, et aucune feuille n'écrit de blanc sur un fond `danger`.

Balayage complet après coup : **7 échecs → 2**, les deux restants étant les
non-défauts connus (`.save-btn`, artefact de sonde ; `.add-btn`, désactivé).
Aucun nouvel échec, aucun aggravé. Vérifié aussi sur `user-fills` (bandeau de
perte, 4,29 → 5,31) et `trading-pair-modal` (bandeau, 3,42/4,29 → 5,31 ; plus
aucun échec dans la modale). La variante `--warning` du même bandeau garde son
`warning-shade` : `#e0b52b` tient 6,56:1, le jaune est assez clair pour que la
mauvaise direction ne coûte rien.

**Un message teinté sur une ligne teintée** (2026-12-31). La page Bot Strategies pose un message rouge
sur la ligne, déjà rosée à 6 %, d'une paire que le bot n'exécute pas : les deux teintes s'ajoutent. Mesuré
à 360 px : texte **4,64:1** en clair et **5,19:1** en sombre, bordure 5,55 et 6,03. Le clair passe de
justesse : ne pas foncer l'une des deux teintes sans remesurer.

⚠️ `ion-label` impose sa couleur à ses paragraphes. Dans une ligne de liste, le texte du message restait
gris, à **3,93:1** en clair, alors que ses règles disaient rouge. `app-notice` le reprend
(`.notice-content p`). Un composant posé dans un `ion-label` se mesure là, pas seulement sur une page.

### Le vert de succès, descendu pour le thème clair

Le vert d'Ionic `#2dd55b` est calibré pour un fond sombre : il y tient 8,65:1,
et il tombe à **1,68:1** sur blanc. Ce document l'a longtemps laissé ainsi en
notant « changer une couleur de marque est une décision, pas un correctif » — la
watchlist était vide, le vert ne portait rien de mesurable.

Elle ne l'est plus. Mesuré le 2026-10-11 (stratégie « Basic SMA 20 » sur BTC, un
an en 1 D), le vert portait **le rendement du backtest** : le chiffre pour lequel
l'écran existe.

| texte en vert, thème clair                          | avant | après |
| --------------------------------------------------- | ----: | ----: |
| `Realized, net of fees` dans la modale (13 px)      |  1,94 |  6,26 |
| le rendement du bandeau de résumé (12 px, sur gris) |  1,59 |  5,12 |
| `PnL All` de `user-fills` (fond teinté à 10 %)      |     — |  5,41 |
| badge `TP` plein de `bot-strategies` (texte blanc)  |     — |  6,27 |

Ce qui a rendu la correction possible sans toucher au sombre, c'est que `danger`
avait déjà ouvert la voie : il est surchargé **par thème** (`#c5000f` en clair,
`#ff6b75` en sombre). `success` ne l'était dans aucun des deux — il tombait donc
sur le défaut d'Ionic partout. Posé `#166f2e` dans `:root`, et le `#2dd55b`
d'Ionic **réécrit** dans `dark-mode-vars` : sans cette réécriture, le sombre
héritait du vert foncé et retombait à 2,69:1. Déplacer un défaut n'est pas le
corriger.

Deux choses que cette correction apprend, et qui ne se devinent pas :

- **le vert se mesure sur trois fonds, pas un.** Le fond de page, le palier
  `step-100` d'une carte, et le fond teinté à 10 % de l'idiome ci-dessus. Le
  vert le plus clair qui passe le fond de page échoue sur les deux autres ;
- **`contrast` doit suivre.** À `#166f2e`, le noir ne tient plus que 3,35:1 —
  et `ion-badge color="success"` l'écrit en plein. Passé au blanc, 6,27:1.
  Vérifié sur les badges `TP` de `bot-strategies`, qui sont pleins.

Et une **troisième** leçon, trouvée en voulant vérifier les surfaces laissées de
côté : le `.tp-label` de `protective-modal` ne vit **pas** sur le fond de page.
Ses cartes (`.entry-card`) posent `--ion-background-color-step-50`, soit
`#f3f4f4` en clair. Le vert y donne **5,69:1** après correction — et **1,77:1**
avant, contre 1,68 sur le fond de page : la modale était donc concernée elle
aussi. Écrire « 6,26:1 par le même calcul » aurait été faux sur le fond, juste
sur la conclusion. Le rouge voisin (`.sl-label`) y tient 5,64:1.

⚠️ Reste **non observé dans le navigateur** : `order-form` (`.diff--success`),
dont la feuille ne déclare aucun fond — donc impossible de dire lequel il hérite
sans le rendre. La page `open-orders/detail` affiche « No data found » tant
qu'aucun ordre n'existe, et fabriquer un ordre pour mesurer une couleur n'est
pas une option. La modale `protective-modal` elle-même n'a pas été ouverte non
plus : elle ne s'atteint que par les options glissantes d'une paire, dont l'une
est **Supprimer**. Les chiffres ci-dessus viennent donc des jetons et du fond
lus dans la feuille, pas du DOM rendu.

La modale `protective-modal` n'existe plus depuis le 2026-11-27, ni ses cartes et leur `.tp-label` depuis le
2026-12-30 : un ordre est une ligne de la vue d'ensemble du builder (`strategy-side`), sur le même fond `step-50`.
Mesurés ce jour-là dans le builder à 360 px, vue d'ensemble et fiches, textes seuls : 4,94:1 au plus bas en clair
(l'avertissement jaune d'une somme de plus de 100 %), 5,25:1 en sombre (les textes gris).

### Le jaune a deux rôles, et un seul était cassé

Même journée, même écran, le dernier échec du rapport de backtest en clair : la
note « The last point sits on a candle that had not closed yet », à **2,08:1**.
Un avertissement dont le métier est d'être remarqué.

Mais le jaune ne se traite pas comme le vert, parce que l'app lui donne **deux
rôles** :

| variable                    | rôle dans l'app                                      |
| --------------------------- | ---------------------------------------------------- |
| `--ion-color-warning`       | un aplat ou une bordure — pastille, bandeau, contour |
| `--ion-color-warning-shade` | du **texte**                                         |

Le `shade` d'Ionic n'est qu'à 12 % sous sa base : il reste un jaune. Et un jaune
ne peut pas atteindre 4,5:1 sur du blanc **en restant jaune** — il faut descendre
dans l'ambre foncé. C'est exactement ce que fait Primer (GitHub) avec son
`attention-fg` `#9a6700` : l'aplat reste jaune, seul le texte descend. Mesuré
ici, `#9a6700` donnerait 4,86:1 sur le fond de page et 4,57:1 sur le fond teinté
à 12 % de `trading-pair-modal`. `#856500` tient la même teinte (45,6°) avec une
marge réelle : **5,43:1** et 5,11:1.

Donc : `--ion-color-warning-shade: #856500` dans `:root`, et la base, `contrast`
et `tint` laissées aux valeurs d'Ionic — écrites quand même, pour qu'une mise à
jour d'Ionic ne ramène pas le `shade` clair en silence. Le sombre déclarait déjà
son bloc `warning` complet, il n'avait donc rien à rattraper.

Mesuré après : le rapport de backtest passe de **1 échec à 0** en clair (50
éléments), et le sombre reste à 0 (la note y tient 8,68:1, inchangée).

⚠️ Ce que cela **ne** corrige pas : tout ce qui arrive par `color="warning"`,
qui prend la base et non le `shade` — voir « Ce qui reste ».

Les messages jaunes de `trading-pair-modal` tombent sur le fond de page, et non
sur une carte grise : **5,11:1**, mesuré le 2026-12-31. Sur une carte en `step-50`,
le calcul donne 4,68:1.

### Un contour jaune n'a pas besoin du contraste d'un texte

Le contour jaune d'`app-notice` vient du bandeau de conflit d'un chart (`chart-conflict-banner`). Ce
bandeau a d'abord pris la base, qui disparaît sur le blanc, puis le `shade`, qui est fait pour du texte :
à 1 px, il se lit **brun** et non jaune (retour de l'utilisateur, 2026-12-22). Un contour doit tenir 3:1
(WCAG 1.4.11), pas 4,5:1 ; il a donc sa variable, `--app-warning-border`. Comparé à l'écran, sur le
bandeau, contre le fond de page clair :

| contour en clair           | contraste | se lit           |
| -------------------------- | --------: | ---------------- |
| `#ffc409`, la base         |      1,59 | jaune, trop pâle |
| **`#b88a00`, retenu**      |  **3,14** | **jaune doré**   |
| `#9a6700`, celui de Primer |      4,86 | brun             |
| `#856500`, le `shade`      |      5,43 | brun olive       |

`#b88a00` garde la teinte de la base (45°). La marge est mince : il ne vaut que sur le fond de page, un
fond teinté le ferait passer sous 3:1. En sombre, la variable reste le `shade` (`#e0b52b`, 8,68:1).

### Un orange à part, pour un symbole et non pour du texte

Le rond SL d'une position (`coverage-pie`, 2026-11-17) passe du rouge au vert par
l'**orange** d'une couverture partielle. Ni `warning` (un jaune, loin de 3:1 sur
le blanc) ni `warning-shade` (`#856500`, un ambre brun, qui ne se lit plus comme
l'étape entre rouge et vert) ne convenaient. D'où `--app-coverage-partial` :
`#c45500` en clair, `#ff9f43` en sombre.

Un symbole graphique doit tenir **3:1** (WCAG 1.4.11), pas 4,5:1. Mesuré dans le
navigateur sur les cartes : **4,51:1** en clair sur `#feffff`, **8,26:1** en
sombre sur `#1d1d1d`. Il sert aussi à l'icône ⓘ quand une note change la lecture.
Les autres tons du rond reprennent `danger`, `success` et `medium`, tous au-dessus
de 6:1 dans les deux thèmes.

### Un glyphe fixe sur un fond qui s'inverse

La croix qui retire une carte de la watchlist (`watchlist-card`, `.remove-btn`) était **blanche** sur
`--ion-color-medium`. Or `medium` est un gris de texte : foncé en clair, clair en sombre. Le blanc
tenait donc en clair (6,39:1) et tombait à **2,81:1** en sombre, sous les 3:1 d'un graphique —
signalé à l'œil par l'utilisateur le 2026-12-21, puis mesuré.

Un disque qui porte un glyphe prend son fond **et** son glyphe dans deux échelles qui s'inversent
ensemble : le fond dans `--ion-background-color-step-*`, le glyphe dans `--ion-text-color`. Le fond
passe par une variable du thème, `--app-card-remove-background` : palier 250 en sombre, 150 en clair.

| croix sur son disque | palier | croix | disque sur la carte |
| -------------------- | -----: | ----: | ------------------: |
| sombre               |    250 |  7,35 |                1,87 |
| clair                |    150 | 12,39 |                1,36 |

Le clair a d'abord pris le même palier 250 (9,95:1, disque à 1,69:1). Mesuré, c'était l'équivalent le
plus proche du sombre ; mais un disque gris sur le blanc d'une carte pèse plus à l'œil qu'un gris foncé
sur une carte sombre, et l'utilisateur l'a trouvé trop foncé (2026-12-22). Le disque se détache peu de
la carte ; c'est le glyphe qui identifie le contrôle, et l'ombre portée dessine le bord.

Même défaut sur l'intervalle choisi au-dessus du chart (`.iv-btn--active`) : un `white` en dur sur `primary`, 15,87:1
en clair et **2,48:1** en sombre, signalé à l'œil par l'utilisateur le 2026-12-23. Un texte posé sur une couleur
d'Ionic prend le `-contrast` de cette couleur, qui s'inverse avec elle : 8,47:1 en sombre, le clair inchangé.

Et sur les pastilles de côté du rapport de backtest et de l'explication d'un trade : un blanc en dur sur le vert et le
rouge des bougies, 1,97:1 et 3,81:1. Elles prennent `app-side-badge`, la pastille d'Open Orders et de Trade History,
dont le texte suit le thème (décidé par l'utilisateur le 2026-12-23).

### Une carte se détache en étant plus claire que sa page

En clair, les cartes de la watchlist étaient du blanc de la page : seule leur ombre les dessinait (relevé par
l'utilisateur le 2026-12-23). En sombre, la carte est un cran **plus claire** que la page. En clair elle est déjà au
plus clair, donc c'est la page qui descend, au palier 50 (`--app-cards-page-background`).

| fond de page → carte          | contraste | prix sur la carte |
| ----------------------------- | --------: | ----------------: |
| sombre, `#1d1d1d` → `#2d2d2d` |      1,22 |             13,75 |
| clair avant, tout en blanc    |      1,00 |             16,83 |
| clair, palier 50 → blanc      |      1,10 |             16,83 |

Teinter la carte sur une page blanche a été essayé et écarté : le même écart, mais la carte semble enfoncée et tout ce
qu'elle porte perd en contraste. Une autre page de cartes prend ce fond en posant `--page-background` sur son
`app-refreshable-layout`.

### La variation du cours suit le thème, les bougies non

Le pourcentage des cartes de la watchlist et de l'en-tête du chart portait en dur le vert et le rouge des bougies
(`#2dd36f`, `#eb445a`). Une bougie est un dessin, un pourcentage est un texte : il lui faut 4,5:1. Il prend
`success` et `danger` depuis le 2026-12-23, mesuré à l'écran à 360 px :

| texte                     | clair avant | clair | sombre avant | sombre |
| ------------------------- | ----------: | ----: | -----------: | -----: |
| badge de la carte, hausse |        1,76 |  5,41 |         5,22 |   7,21 |
| badge de la carte, baisse |        3,13 |  5,15 |         3,12 |   5,31 |
| en-tête du chart, hausse  |        1,97 |  6,26 |         8,56 |   8,65 |
| en-tête du chart, baisse  |        3,81 |  6,20 |         4,42 |   6,11 |

La teinte du badge se pose sur le **fond de page** et non sur la carte : sur la carte sombre, plus claire que la page,
`danger` sur sa propre teinte tombait à 4,34. La variation absolue du chart, `(+176.3)`, a perdu son `opacity: 0.7`,
qui l'aurait laissée à 3,32 (hausse) et 4,15 (baisse) en clair, 3,63 (baisse) en sombre ; sa taille et sa graisse
suffisent à la mettre en retrait.

## Ce qui reste

- **`danger` plein reste à 4,39:1 en sombre** sur une puce — la seule des douze
  combinaisons à rester sous le seuil.
- **Le jaune d'Ionic quand il arrive par `color="warning"`**, et non par une
  feuille de l'app : un `ion-text`, un `ion-note` ou un `ion-icon` ainsi marqué
  prend la **base** (`#ffc409`), pas le `shade` corrigé ci-dessous : **1,59:1**
  sur le fond de page. Relevé le 2026-12-31 : trois en texte
  (`anchor-editor-modal` en `ion-note`, `market-picker-modal` et
  `indicator-picker` en `ion-text`), trois en icône (`watchlist-detail`,
  `market-picker-modal`, `indicator-picker` — seuil 3:1, échec quand même), et
  des badges **pleins** (`Reduce only`, `newer version`), qui eux ne posent pas de
  problème : le texte y est noir sur le jaune, 13,15:1.

  Les corriger voudrait dire descendre `--ion-color-warning` elle-même, ce qui
  repeindrait aussi les aplats — pastille d'une paire, bandeau de version — et
  forcerait leur `contrast` au blanc. Autrement dit : **le jaune cesserait d'être
  jaune**. C'est une décision d'identité visuelle, pas un correctif de contraste,
  et elle n'a pas été prise.

- Les `opacity` restantes n'ont pas pu être mesurées, faute de données :
  `.expression-placement` (11 px à 0,6) et `.expression-gaps` (0,75) vivent
  dans la watchlist, vide ; `.unsupported`
  (0,7) et `.dimmed` (0,5) dans le constructeur de règles, sans stratégie
  enregistrée. Ces deux dernières signalent un **état**, comme un contrôle
  désactivé — à trancher plutôt qu'à corriger d'office.
- Deux feuilles dépassent le budget de 4 kB d'Angular
  (`protective-modal.component.scss`, `watchlist-detail.page.scss`). Le
  dépassement **préexistait** — 4581 et 4922 octets compilés compressés à
  `076768f` — et n'a pas été traité ici. `protective-modal` est retirée depuis
  l'étape 4d ; la liste à jour des dépassements est dans `CLAUDE.md`.

## Mesurer soi-même

Le contraste ne s'apprécie pas à l'œil : il se calcule. Dans la console du
navigateur, une sonde qui compose le fond réel (en remontant les parents
transparents) et tient compte des `opacity` empilées suffit — c'est ce qui a
produit tous les chiffres de cette page. Quatre erreurs à éviter, toutes commises
ici avant d'être corrigées :

- **oublier l'`opacity`** : `getComputedStyle(el).color` ne la reflète pas. Un
  texte annoncé à 5,39:1 en valait 2,87 à l'écran. **Celle d'une animation compte aussi**, à son
  plus bas : « 110% ⚠ exceeds 100% » clignotait jusqu'à 0,45 et passait de 5,64:1 à moins de 2,7:1
  en clair (2026-12-30, clignotement retiré) ;
- **l'oublier sur un badge qui dit un état.** `ion-badge` est atténué à 0,75 partout. Sur la carte
  d'une paire du bot, le vert plein tombait ainsi en clair à **3,69:1** (2026-12-28). `opacity: 1`
  le rend à 6,27 en clair et 10,78 en sombre, le rouge à 6,21 et 7,61, et le contour gris d'un état
  éteint tient 5,56:1 au pire, sur le fond teinté d'une paire refusée ;
- **ne la faire porter qu'au texte.** `opacity` compose **tout le sous-arbre**,
  fond compris, par-dessus ce qui se trouve _hors_ du groupe. Un élément qui a à
  la fois une opacité et son propre fond voit les deux pâlir ensemble, et leur
  contraste mutuel se dégrade bien plus lentement. C'est ce qui a fait accuser à
  tort l'`opacity: 0.75` d'`ion-badge` : annoncée à 3,84:1, elle en vaut 4,56 ;
- **croire un élément replié** : un titre dans un menu fermé mesure 0 × 0 et se
  compare alors au fond de la page, pas au sien. Vérifier `getBoundingClientRect`
  avant de conclure — un « 1,25:1 » s'est révélé être du noir sur `#4db5a5`,
  c'est-à-dire 8,47:1.

Même remarque pour le texte d'un bouton Ionic : il vit dans le shadow DOM
(`.button-native`), et lire l'hôte donne une couleur qui n'est pas celle qui est
peinte.
