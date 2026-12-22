# La watchlist sur le compte

## Purpose

La watchlist et la configuration de chaque chart ne vivent aujourd'hui que sur l'appareil
(`watchlist_items`, Preferences, rangé par wallet). Ce document fixe comment elles rejoignent le
compte (`nest-mongo-user`), comme la bibliothèque de stratégies avant elles.

**Décidé le 2026-12-15 ; l'étape 1 est faite le même jour**
([L'étape 1 telle qu'elle est faite](#létape-1-telle-quelle-est-faite-2026-12-15)) : rien ne
part encore vers le compte. Les règles de synchronisation des stratégies, dont
celles-ci partent, sont dans
[strategy-model.md](../strategies/strategy-model.md#la-synchronisation-telle-que-5c1-la-faite) ;
ce document ne dit que ce qui diffère, et pourquoi.

---

# Ce qui part sur le compte, et ce qui n'y part pas

| Rangé avec le chart                                                     | Pourquoi                                                            |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------- |
| la paire, la date d'ajout                                               | l'identité du chart (voir plus bas)                                 |
| l'intervalle, **y compris celui choisi dans le chart**                  | fait le 2026-12-15 (étape 1) ; avant, `onIntervalChange` le perdait |
| les indicateurs : paramètres, couleurs, styles des lignes, niveaux      | la configuration elle-même                                          |
| les stratégies attachées (par `strategyId`), les expressions (par `id`) | des références, jamais des copies, comme aujourd'hui                |
| l'état affiché ou masqué de chacun                                      | confirmé le 2026-12-15 : c'est ce qu'on retrouve en rouvrant        |

| Jamais rangé                            | Pourquoi                                                                                                 |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| la période affichée                     | TradingView ne la range pas non plus (« the visible time range is not included »)                        |
| la paire du bot ouverte par `?botPair=` | elle vient de l'URL et se relit sur le compte à chaque ouverture                                         |
| les positions et le rapport du backtest | le bot les recalcule ; une copie vieillirait sans rien dire, comme un catalogue embarqué                 |
| les positions et ordres réels           | Hyperliquid fait autorité                                                                                |
| les couleurs par défaut des indicateurs | restent sur l'appareil, par décision (voir [Les préférences](#les-préférences--trois-niveaux-plus-tard)) |

Un indicateur que le bot ne connaît plus reste rangé : `mapIndicatorSeriesById` ne le trace pas,
mais ne le retire pas. ⚠️ Que l'écran le signale n'a pas été vérifié.

---

# Un chart par paire : la paire est l'identité

**Un seul chart par paire**, décidé le 2026-12-15 : deux charts de BTC n'apportent que de la
confusion. La construction qui le garantit est de faire de **la paire l'identifiant du document**
(`BTC`, `xyz:BRENTOIL`), et non un identifiant tiré au hasard.

Avec un identifiant aléatoire, le PC et le téléphone qui ajoutent chacun BTC avant de s'être
synchronisés créeraient deux documents, et la rencontre forcerait à montrer deux charts de BTC
ou à les fusionner après coup. Avec la paire pour identité, ils écrivent **le même document** : le
second reçoit un `409` et fusionne. Un doublon est impossible par construction.

Ce que ça entraîne :

- **la règle de conflit des stratégies ne s'applique pas.** Elle garde la version de l'appareil
  sous un nouvel `id` (« (conflict …) ») ; il ne peut pas y avoir de second BTC. D'où la fusion,
  plus bas ;
- **retirer une paire laisse une trace** (`deletedAt`), comme une stratégie ; la rajouter écrit sur
  cette trace et la fait revivre. Le chart repart **vierge**, comme aujourd'hui : la trace n'est
  pas restaurée ;
- **les caractères permis dans le nom**, mesurés à l'étape 3 sur les marchés réels : lettres,
  chiffres, le `:` d'un dex HIP-3 et le `/` d'une paire spot. Ce `/` fait voyager la paire dans la
  requête et non dans le chemin (voir [Le contrat et le compte](#le-contrat-et-le-compte)). La
  watchlist ne liste aujourd'hui que des marchés Hyperliquid (`LISTABLE_EXCHANGE`) ;
- un chart ouvert depuis une paire du bot, hors watchlist, ne range toujours rien.

---

# Deux étages : l'appareil toujours, le compte avec une session valide

**On modifie sans être connecté ; rien ne part sans session valide** (décidé le 2026-12-15). C'est
déjà le modèle des stratégies ; ce qui change ici, c'est le moment des envois.

## L'appareil : à chaque geste

Chaque modification s'écrit **localement, tout de suite**, session ou pas. Une écriture
Preferences ne coûte rien, et c'est elle qui fait survivre à une app tuée par Android une
modification faite hors session : sans elle, ce changement resterait en mémoire jusqu'à la
prochaine session.

À côté de son contenu, chaque chart garde :

- **ce qui reste à envoyer** (rien, une écriture, une suppression) ;
- **la version du compte sur laquelle il repose** (0 s'il n'y a jamais été rangé) ;
- **le contenu de cette version** — ce que les stratégies ne gardent pas, et dont la fusion a
  besoin pour savoir quel côté a changé quoi.

## Le compte : à des moments clés, jamais à chaque geste

Une session valide est ce que l'app sait déjà reconnaître : `AuthService.isLoggedIn` n'est vrai que
si l'expiration du jeton est dans le futur, et le jeton est retiré quand elle passe. Sans session,
aucun passage ne commence ; une session qui expire pendant un passage prend un `401`, le passage
s'arrête et rien n'est perdu.

### Envoyer et lire sont deux choses

Décidé le 2026-12-15, après l'étape 4b. Le moteur des stratégies commence chaque passage par relire
la liste entière. Tel quel, ouvrir un chart sans rien y toucher puis revenir aurait fait **deux**
lectures complètes : l'une à la sortie du chart, l'autre à l'entrée de la page Watchlist, qui se
suivent. Or **lire n'est pas nécessaire à la sûreté** : chaque écriture est conditionnée sur la
version, un appareil en retard reçoit `409 STALE_VERSION` avec la version du compte, et la fusion
se fait à ce moment-là. La lecture ne sert qu'à montrer plus tôt ce qu'un autre appareil a changé,
ce qui est rare.

**Un envoi** part s'il y a quelque chose à envoyer, et sinon rien ne part :

- **à la sortie d'un chart** : toutes les bascules d'une visite font un seul envoi ;
- **après un geste fait hors d'un chart ouvert** — ajouter ou retirer une paire depuis la page
  Watchlist, changer son intervalle depuis sa carte. Ajouté à l'étape 5d : ces gestes sont rares,
  comme un « Save » de stratégie, et sans lui une paire ajoutée attendrait la prochaine lecture.

**Une lecture** (`GET /strategies` d'abord, puis `GET /charts`, puis l'envoi de ce qui attend) part :

- **quand une session arrive** : connexion, session restaurée, wallet changé ;
- **au retour de l'app au premier plan**, le moment où l'on passe d'un appareil à l'autre.
  `AppLifecycleService.foregroundCount` le compte déjà, et l'historique comme le statut de l'agent
  s'en servent. Dans un navigateur, c'est le retour sur l'onglet : `@capacitor/app` y traduit
  `visibilitychange` en `appStateChange` (lu dans son code) ;
- **au tirer-pour-rafraîchir** de la page Watchlist ;
- **sur « Sync now »**, dans la ligne d'état.

Plus à l'entrée de la page Watchlist : c'est elle qui doublait la sortie d'un chart. Le moteur commun
gagne donc un envoi sans lecture ; le passage des stratégies, lui, ne change pas, et leurs specs
doivent passer sans retouche.

Jamais à chaque geste, jamais sur un minuteur. Les stratégies, elles, gardent leur envoi après
chaque « Save » : un enregistrement de stratégie est rare, une bascule de pastille ne l'est pas.

**Pas d'envoi au passage de l'app en arrière-plan**, par décision (2026-12-15). Ce serait un envoi
au mieux — Android peut suspendre l'app avant la réponse —, et rien n'est perdu sans lui : le chart
part au moment clé suivant. À ajouter si le besoin se fait sentir. Le retour au premier plan ne
contredit pas cette décision : c'est une lecture, qui n'envoie que ce qui attendait déjà.

TradingView envoie ses layouts après un délai de calme réglable (« threshold delay ») ; on va plus
loin, faute d'avoir besoin d'un affichage en direct entre deux appareils.

### Un chart ouvert ne change pas sous les doigts

Décidé le 2026-12-21, **tenu depuis l'étape 5d** : tant qu'un chart est ouvert, rien de ce qui vient
du compte ne l'écrit — ni une lecture, ni la fusion après un `409`.

Ce n'est pas qu'une question de confort. `watchlist-detail` lit la configuration rangée **une fois**, à
l'ouverture, puis chaque geste réécrit ses listes entières (`persistLayout`, `withLocalChange`). Un
indicateur arrivé d'un autre appareil pendant que le chart est ouvert ne serait pas dans ces listes : le
geste suivant l'effacerait, à la nouvelle version du compte, donc **sans `409` ni fusion**. Une perte
sans un mot, y compris sur l'autre appareil.

Ce qui en découle :

- une lecture demandée pendant ce temps — retour au premier plan, session qui arrive — est faite **à la
  sortie du chart**, à la place de l'envoi : elle envoie aussi. Les gestes faits entre-temps reposent
  sur l'ancienne version, prennent un `409`, et la fusion fait son travail ;
- un passage peut déjà courir quand le chart s'ouvre : la règle se contrôle **dans l'écriture même**
  (`CollectionStore.update`), pas seulement au départ du passage ;
- un chart sauté reste à l'ancienne version, et la lecture suivante le rapporte, puisqu'elle rend
  toujours la liste entière ;
- plusieurs pages du même chart peuvent vivre à la fois : la pile d'Ionic garde une page cachée sous
  une autre, et elle réécrira ses listes au prochain geste. Un chart est donc ouvert tant que la
  **dernière** de ses pages n'est pas détruite.

### La lecture conditionnelle : au navigateur

Éviter de retélécharger une liste inchangée est la requête conditionnelle de HTTP (RFC 9110 § 13.1.2) :
renvoyer l'ETag reçu, prendre un `304` sans corps si rien n'a bougé. **Le cache du navigateur le fait
seul, et l'app n'a rien à écrire.**

Mesuré le 2026-12-21, avec un serveur jetable (les versions d'Express et de `cors` du compte) et une page
d'une autre origine, dans le navigateur interne :

| `Cache-Control` du serveur | deuxième lecture sans changement, vue du serveur | un autre wallet, même adresse |
| -------------------------- | ------------------------------------------------ | ----------------------------- |
| absent                     | `If-None-Match` ajouté par le navigateur, `304`  | reçoit sa propre liste        |
| `no-cache`                 | `If-None-Match` ajouté par le navigateur, `304`  | reçoit sa propre liste        |
| `no-store`                 | la liste entière, à chaque fois                  | reçoit sa propre liste        |

Dans les trois cas l'app reçoit un `200` et la liste entière, sans que CORS ait à exposer l'ETag.
⚠️ Non mesuré dans la WebView du téléphone (5f).

Côté compte (`nest-mongo-user`, 2026-12-21) :

- **`GET /charts` répond `Cache-Control: no-cache`** : garder, mais redemander avant chaque usage. Sans
  lui, un cache a le droit d'estimer seul une durée de validité (RFC 9111 § 4.2.2), sur une adresse que
  deux wallets partagent. ⚠️ Les autres listes du compte ne le posent pas encore ;
- **la requête préliminaire de CORS est retenue deux heures** (`Access-Control-Max-Age`). C'est le
  réglage qui réduit vraiment le nombre de requêtes : l'app vient d'une autre origine avec un jeton, et
  le navigateur demandait la permission avant chacune. Mesuré : trois lectures espacées de sept
  secondes, six requêtes sans, quatre avec.

**Un ETag gardé par l'app : fait le 2026-12-17, retiré le 2026-12-21.** L'app rangeait l'ETag de la
dernière liste appliquée et le renvoyait elle-même. Retiré à la question de l'utilisateur, parce que :

- il ne réduisait pas le nombre de requêtes, qui était le but : la même lecture part, seule la réponse
  est plus légère. Ce qui le réduit, c'est de séparer l'envoi de la lecture ;
- le navigateur le faisait déjà ;
- il ajoutait un échec muet : un ETag gardé pour une liste qu'on n'a pas appliquée en entier fait
  répondre `304`, et l'appareil se croit à jour pour de bon. La règle du chart ouvert, ci-dessus,
  l'aurait provoqué. Relire la liste entière se corrige tout seul à la lecture suivante.

**Écartées aussi :**

- **ne lire que les changements** (`GET /charts?since=…`). Un curseur sur `storedAt` peut sauter
  une écriture datée avant la lecture et rangée après ; il faudrait une marge ou un compteur par
  compte, pour un gain faible sur au plus 200 petits documents ;
- **un serveur qui prévient les appareils** (WebSocket) : disproportionné ;
- **un minuteur** : déjà écarté.

## Ce qui se voit

Aucun échec ne passe en silence, comme pour les stratégies :

- une **ligne d'état** en haut de la page Watchlist, **seulement quand il faut agir** (décidé le
  2026-12-21, à l'étape 5e) : un conflit, un choix de jonction, un refus du compte, un échec, une
  session refusée, un chart absent du compte. « Sync failed: … · Retry », « BTC differs on your
  account: choose which to keep. · Review ». Le reste du temps, **une icône dans l'en-tête** porte
  l'état, et le journal qu'elle ouvre le dit en clair : « 2 charts not on your account yet: sign in
  to send them. », « Synced at 14:03. ». Raison : avec un seul appareil et un jeton d'une heure, une
  ligne permanente dirait presque toujours « pas encore sur le compte », vrai mais gênant. Les
  stratégies, elles, gardent leur ligne permanente ;
- une marque sur une carte non synchronisée, discrète ;
- une marque sur une carte **dont un conflit attend un choix**, et sur son chart un bandeau qui nomme
  chaque conflit avec ses deux valeurs : « Interval: 4H here, 1D on the account · Keep this device ·
  Keep the account » ;
- le **journal des passages**, qui dit en particulier ce qu'une fusion a gardé, chaque conflit et le
  choix fait.

---

# Les conflits : fusion élément par élément

Décidé le 2026-12-15, revu le 2026-12-17 pour le conflit sur un même champ (voir plus bas). Le cas
réel, fréquent avec un jeton d'une heure : le téléphone reste deux jours sans session et l'on y
modifie BTC, pendant que le PC, connecté, envoie une autre modification de BTC. À la connexion
suivante du téléphone, le compte refuse son écriture (`409 STALE_VERSION`) et rend sa version.

L'app **fusionne** alors trois contenus : celui de référence (la dernière version commune), celui
d'ici et celui du compte. Les éléments sont l'intervalle, chaque indicateur (par son `id`), chaque
stratégie attachée (par `strategyId`) et chaque expression (par son `id`). Pour un indicateur,
**l'état affiché ou masqué est un champ à part de ses réglages** : un RSI masqué sur le téléphone
et passé à 21 sur le PC garde les deux changements.

| Ce qui a changé depuis la version de référence | Ce que garde la fusion                                                        |
| ---------------------------------------------- | ----------------------------------------------------------------------------- |
| d'un seul côté                                 | ce côté                                                                       |
| des deux côtés, à l'identique                  | ce contenu                                                                    |
| le même champ des deux côtés, différemment     | **rien n'est choisi** : la valeur d'ici, non envoyée, jusqu'au choix          |
| un élément ajouté de chaque côté               | les deux (deux EMA 21 ajoutées de part et d'autre font deux indicateurs)      |
| retiré d'un côté, modifié de l'autre           | l'élément, modifié ; annoncé                                                  |
| retiré d'un côté, intact de l'autre            | rien : il est retiré                                                          |
| le chart retiré d'un côté, modifié de l'autre  | le chart, modifié ; annoncé, comme une suppression de stratégie non appliquée |

L'ordre des indicateurs est celui du compte ; ce qui n'existe qu'ici s'ajoute à la fin, dans
l'ordre d'ici. La fusion est une **fonction pure**, testée sur chacune de ces lignes.

Sans conflit, le résultat repart en écriture, à la version du compte. Un second `409` dans le même
passage — un troisième appareil — laisse ce chart en attente jusqu'au passage suivant : jamais de
boucle.

## Un vrai conflit attend l'utilisateur

Décidé le 2026-12-17, à la question de l'utilisateur : la version modifiée sur son téléphone n'est-
elle pas presque toujours prioritaire ? Pas toujours, et c'est ce qui décide.

**Un conflit n'existe que si un appareil a modifié une version périmée.** Un appareil qui avait lu
le compte avant de modifier envoie sans conflit. Or dans ce cas-là, la bonne réponse change selon
l'ordre des gestes :

- **ici a raison** : un onglet du PC resté ouvert n'a pas relu le compte, et le téléphone a mis BTC
  en 4H. On passe BTC en 1H sur le PC, puis on quitte le chart. Si le compte gagnait, le chart
  repasserait en 4H sous les yeux de celui qui vient de choisir 1H ;
- **le compte a raison** : lundi, sur le téléphone sans session, BTC en 4H ; mardi, sur le PC, en
  1D ; mercredi, le téléphone retrouve une session. Si ici gagnait, le choix de lundi écraserait
  celui de mardi.

Aucune règle fixe n'a raison dans les deux cas, et rien ne permet de les distinguer : `updatedAt`
date le chart entier, pas chaque champ. D'où la règle de git : **fusionner seul ce qui ne se
chevauche pas, et demander pour ce qui se chevauche.**

Ce que font les outils établis, lus en brut le 2026-12-17 :

- **git** fusionne ce qui ne se chevauche pas et s'arrête sur un conflit. Même `-X ours` ne tranche
  que les morceaux en conflit : sa page (`git-merge`) précise que les changements de l'autre côté
  qui n'en sont pas restent dans la fusion ;
- **Figma** fait gagner l'appareil qui revient : hors ligne, au retour, les modifications sont
  réappliquées sur la dernière version, et sur un même champ c'est la dernière valeur arrivée au
  serveur qui reste (« How Figma's multiplayer technology works ») ;
- **TradingView** garde la dernière écriture du layout entier (plus bas).

Aucun ne fait « le premier arrivé gagne », la règle retenue le 2026-12-15.

**Ce qui se passe.** Sur un conflit, la fusion ne choisit pas :

- le chart **montre ce qui a été fait ici**, avec les changements de l'autre appareil qui n'entrent
  en conflit avec rien. C'est ce que l'utilisateur regarde, et rien ne dit que l'autre côté est
  plus récent ;
- il **n'est pas envoyé** tant que l'utilisateur n'a pas choisi ; le reste de la watchlist continue
  de se synchroniser. Le passage ne s'inscrit pas comme complet (`lastSyncedAt`) tant qu'il attend :
  il est resté ici. La ligne d'état le dira avant « Synced », comme un chart refusé ;
- **un choix par chart**, qui ne porte que sur les champs en conflit, comme `-X ours` : « Keep this
  device » ou « Keep the account ». Les mêmes mots que la jonction, qui choisit déjà entre l'appareil
  et le compte. Pas « mine » et « theirs » : avec un seul utilisateur, « theirs » c'est aussi lui, et
  git lui-même inverse les deux pendant un `rebase` (sa page le dit : « the sides are swapped ») ;
- un geste qui donne au champ la valeur du compte a déjà choisi : le conflit disparaît. Retirer le
  chart le tranche aussi : c'est la suppression qui part ;
- si le compte a encore changé avant le choix, l'envoi est refusé et la fusion recommence : un
  nouveau conflit redemande un choix.

Restent automatiques, parce que rien n'y est perdu : deux éléments ajoutés de chaque côté (gardés
tous les deux), et un élément retiré d'un côté, modifié de l'autre (gardé, et annoncé). git
demanderait pour ce dernier cas ; ici, le retirer de nouveau tient en un geste. Un chart que le compte
range d'un build plus récent est gardé du compte, sans choix : garder celui d'ici écraserait un
format plus récent par un plus ancien.

**Écartées :** la copie « (conflict …) » des stratégies, impossible avec un chart par paire ; « la
dernière écriture gagne », ce que fait TradingView avec un layout ouvert dans plusieurs onglets
(« only the latest changes will be saved »), parce que la modification de l'autre appareil
disparaîtrait sans un mot ; **le compte qui gagne un même champ**, retenu le 2026-12-15 et abandonné
le 2026-12-17, faux dès que la décision d'ici est la plus récente ; **l'appareil qui gagne**, comme
Figma, faux dans l'autre sens ; le chart entier au compte avec restauration depuis le journal, plus
simple, mais qui perd jusqu'à restauration des changements qui n'entraient en conflit avec rien. La
question avait été écartée le 2026-12-15 parce qu'elle « bloque le chart » : elle ne bloque que
l'envoi de ce chart, qui reste utilisable.

**Les identifiants des éléments doivent être uniques entre appareils**, puisque la fusion les
apparie. Ils ne le sont pas tout à fait : un indicateur reçoit `${name}-` et quatre caractères
aléatoires (`indicator-picker.component.ts`), un niveau horizontal `hl_` et l'heure
(`indicator-hline-defaults.util.ts`). Ils passent à `crypto.randomUUID`, avec le même repli que
`generateStrategyId`.

## La première jonction

Un appareil qui rejoint le compte pour la première fois n'a pas de version de référence sur
laquelle fusionner. **La jonction se fait seule, sauf quand une même paire diffère des deux côtés**
(décidé le 2026-12-21) : avec un seul appareil, l'utilisateur ne voit donc jamais de question. Envoyer
un chart que le compte n'a pas, ou en rapporter un qui manque ici, n'écrase rien, et le journal dit ce
qui est parti. Avant, elle montrait un plan dès qu'il y avait un chart à envoyer, comme pour les
stratégies, qui gardent cette règle.

- une paire présente des deux côtés avec la même configuration : rien à faire ;
- présente des deux côtés avec des configurations différentes : **un choix par paire**, celle du
  compte ou celle de cet appareil, le compte par défaut. Une seule fois ;
- présente ici seulement : envoyée ; sur le compte seulement : rapportée ici.

Tant qu'un choix est attendu, **rien ne part**, pas même les paires qui ne posent pas de question. Une
paire retirée du compte par un autre appareil, mais présente sur celui qui rejoint, y revit.

Les `base` sont liées à l'URL du service de comptes, comme pour les stratégies : en changer refait la
jonction, question comprise si une paire diffère.

Les stratégies sont relues **avant** les charts, dans le même passage : un chart arrivé d'un autre
appareil ne doit pas afficher « Unavailable » pour une stratégie que l'appareil n'a simplement pas
encore reçue. Une référence orpheline n'est jamais retirée — c'est déjà le cas.

---

# Le contrat et le compte

**Le contrat** va dans `trading-shared-types` (`chart-layout.ts`), écrit comme celui d'un service
distant, sur le modèle de `strategy-library.ts` :

- `GET /charts`, traces comprises ; `PUT /charts?coin=<paire>` avec `expectedVersion` (0 pour une
  création) ; `DELETE /charts?coin=<paire>&expectedVersion=n`, qui laisse une trace. La paire
  voyage dans la requête, et non dans le chemin comme l'`id` d'une stratégie : voir l'étape 3,
  plus bas ;
- **le compte contrôle l'enveloppe, pas le contenu** : la paire, l'intervalle, les dates,
  `schemaVersion` et la taille. Un champ inconnu de l'enveloppe est refusé. La configuration
  elle-même (`layout`) est rangée sans être lue, comme le `block` d'une stratégie : la
  personnalisation des indicateurs évoluera sans redéployer le compte ;
- **le type du contenu reste dans l'app**, la seule à le lire — le bot ne le lit jamais ;
- **un build ne réécrit jamais un format plus récent que le sien.** Il migre vers le haut ce qu'il
  connaît ; un `schemaVersion` supérieur au sien met le chart en **lecture seule**, et l'écran le
  dit. Sans cette règle, un téléphone pas encore mis à jour réécrirait le document en perdant les
  champs qu'il ignore — ce qui est arrivé à `forkedFrom` le 2026-12-02. Chaque changement du
  contenu fait donc monter `schemaVersion`.

Taille estimée le 2026-12-15 à environ 1,8 ko pour un chart chargé (six indicateurs dont un RSI à
niveaux et deux bandes de Bollinger, deux stratégies, deux expressions), puis à l'étape 3 avec le
modèle des indicateurs de l'app : 2 172 caractères pour un chart courant, 5 955 pour un chart lourd.
⚠️ Des JSON construits, pas une mesure sur des données réelles. Un document par chart tient donc
largement sous les 32 Kio d'un document de stratégie ; une watchlist entière en un seul document ne
les tiendrait pas.

**Côté compte** : une collection `chart_layouts`, un document par (`ownerId`, paire) tenu par un
index unique, les écritures conditionnées sur la version en une seule opération Mongo, les traces
purgées par un index TTL, et la suppression avec le compte (`removeAllOf`, appelé par
`internal-users.controller.ts`). Le nom dit qu'on y range la configuration d'un chart, pas ses
bougies.

## L'étape 3 telle qu'elle est faite (2026-12-15)

`trading-shared-types`, `src/charts/chart-layout.ts`. Le document : `coin`, `interval`, `addedAt`,
`updatedAt`, `schemaVersion` et `layout`, la configuration, que le compte range sans la lire. Son
type reste dans l'app : `ChartLayoutDocument<L>` prend celui qu'elle lui donne.

**La paire voyage dans la requête** (`?coin=`), et non dans le chemin. Mesuré le 2026-12-15 sur
l'API publique (`allPerpMetas`, `spotMeta`, deux lectures) :

| marchés                                              | nombre | caractères                                   | le plus long          |
| ---------------------------------------------------- | ------ | -------------------------------------------- | --------------------- |
| perps, 11 dex, délistés compris                      | 583    | lettres, chiffres, le `:` du préfixe de dex  | 14 (`vntl:ANTHROPIC`) |
| spot, sous le nom d'affichage que la watchlist range | 361    | majuscules, chiffres, **un `/` dans chacun** | 11 (`MANLET/USDC`)    |

Le sélecteur de la watchlist propose le spot : une paire comme `HYPE/USDC` peut donc y entrer, et
`PURR/USDC` garde son `/` même sous son nom de protocole. Dans un chemin, il voyagerait en `%2F`, que
des proxys décodent ou refusent — l'échec ne se serait vu qu'en production. Freqtrade ne met jamais
une paire dans un chemin (ses seuls paramètres de chemin sont un identifiant de trade, de verrou ou
un nom de stratégie), et AIP-122 veut qu'un identifiant d'URL n'emploie aucun caractère à échapper.
Les deux lus en brut.

**Le compte contrôle des formes, jamais une liste**, parce que les listes appartiennent à
Hyperliquid :

- la paire, `CHART_COIN_PATTERN` : les deux formes que la watchlist range et rien d'autre — des
  lettres et des chiffres, puis au plus un `:` (dex) ou un `/` (paire spot) suivi d'autant de
  lettres et de chiffres, 20 au plus par partie (le double de la plus longue mesurée). Un nom de
  protocole du spot (`@107`) ou une autre notation (`BTC-USD`) sont refusés : la watchlist n'en
  produit pas. Un nom qu'Hyperliquid écrirait autrement serait refusé en le nommant, et le motif
  s'élargirait sur une mesure ;
- l'intervalle, `CHART_INTERVAL_PATTERN` : un nombre et une unité (`m`, `h`, `d`, `w`, `M`). Les
  quatorze intervalles d'Hyperliquid y entrent ; les libellés de l'app (`4H`) et les codes de
  `ChartInterval` (`240`) non. Un intervalle qu'Hyperliquid ajouterait passerait sans redéployer le
  compte.

**Les bornes** : 32 768 caractères par chart, comme une stratégie, plus de cinq fois le chart lourd
estimé ; **200 charts** par compte, traces comprises. Ce sont des garde-fous contre un défaut qui
écrirait en boucle, pas des choix d'architecture. Ce qu'elles bornent est la **configuration** des
charts, jamais leurs bougies, qui viennent d'Hyperliquid à l'ouverture du chart comme aujourd'hui.
Cette configuration existe deux fois : sur l'appareil, où la watchlist entière est une seule valeur
réécrite à chaque geste, et sur le compte, dont `GET /charts` rend tout quand quelque chose a changé
et rien sinon (`304`, voir plus haut) — à des moments clés, jamais en changeant de page, puisque
l'écran lit la copie de l'appareil. Vingt
charts courants font environ 45 ko ; 200 charts lourds, environ 1,2 Mo. Une paire n'ayant qu'un
document, les traces ne dépassent pas le nombre de paires retirées depuis 90 jours, durée reprise
des stratégies.

**Deux règles partagées avec la bibliothèque** : un instant en millisecondes et la version attendue
(0 pour une écriture, 1 pour une suppression) ne sont plus écrits qu'une fois, dans
`contract-checks.ts`. `strategy-library.ts` s'y appuie, sans que son contrat change.

**Éprouvé.** 905 tests passent (`npm run verify` du paquet : typecheck, lint, tests, build), dont
ceux du contrat des charts. Vingt-six règles cassées une à une : chacune fait tomber au moins un
test, et les deux règles partagées en font tomber un des charts **et** un des stratégies.

## La base `workspace`

Décidé le 2026-12-15 : **`chart_layouts` rejoint `strategies` et `published_strategies` dans la
même base, renommée `workspace`** (`workspace-dev` en développement, `workspace-test` dans les
tests e2e). Le module `strategies` garde les stratégies et la marketplace ; un module `charts`
s'ajoute, sur la même connexion.

- **La même base**, parce que les charts sont du même genre que les stratégies : écrits par
  l'utilisateur, jamais exécutés par le bot, et ils les désignent. Ils partiraient avec elles si le
  module devenait un service. Une base à part coûterait une connexion, une variable, un
  garde-fou et un droit Atlas de plus, pour une séparation dont rien n'a besoin.
- **Pas la base des comptes**, qui garde les clés d'agent scellées : même raisonnement que pour la
  marketplace le 2026-12-02.
- **Renommée**, parce que `strategies` deviendrait un nom faux. `workspace` reste juste pour tout ce
  qu'elle range et rangera, y compris comme nom d'un service extrait. Écartés : `user-content`
  (flou, et un « user » de plus à côté de `nest-mongo-user`), `library` (le mot de l'app pour la
  bibliothèque de stratégies, dont un chart ne fait pas partie), `research` ou `lab` (ni la
  marketplace ni l'usage manuel du chart), `studio` (ne dit rien de précis).

**Revue avec l'inventaire complet** (2026-12-15, code de `nest-mongo-user` et base de développement
lue en lecture seule) : la base des comptes range `users`, `login_throttles`, `pairs`,
`pair_versions`, `exchange_switches` et `bot_decisions` ; celle des stratégies, `strategies` et
`published_strategies`, rien d'autre. Le bot n'appelle que `/internal/users` et
`/internal/bot-decisions`. La séparation se dit donc ainsi : **la base des comptes range ce que le bot
exécute ou écrit, et les secrets du compte ; `workspace`, ce que l'utilisateur écrit et que le bot ne lit
jamais.** Les paires y restent : c'est la configuration que le bot trade, surveillée et lue avec le
compte.

**Démarrée vide** — décidé par l'utilisateur le 2026-12-15, à un stade où il accepte de perdre
stratégies, publications et même paires, tout sauf les comptes. Une copie (`$out`, puis une
comparaison document par document) avait été prévue ; elle n'a plus d'objet. Ce que ça entraîne, lu
dans l'app :

- à la synchronisation suivante, chaque stratégie paraît absente du compte, et l'app demande de la
  **retirer ici** ou de la **renvoyer**. Renvoyée, elle garde son `id` et repart en version 1 ; une
  copie de la marketplace perd son origine (`forkedFrom`), et le journal le dit. Une stratégie qui
  avait un changement en attente devient une copie « (conflict …) » ;
- les publications de la marketplace sont perdues ;
- ⚠️ une paire dont la stratégie vient de la bibliothèque (« From "X" vN ») compare vN à la version 1,
  et dit à tort « library not synced » jusqu'à ce qu'on re-sélectionne sa stratégie. Affichage
  seulement : le bot ne lit pas la provenance. Les paires sont gardées, la base des comptes n'est pas
  touchée par cette étape.

## L'étape 4a telle qu'elle est faite (2026-12-15)

Dans `nest-mongo-user` : `WORKSPACE_DATABASE` remplace `STRATEGIES_DATABASE`, la connexion
`WORKSPACE_CONNECTION` (`src/database/workspace-connection.ts`) sort du module des stratégies pour
que les charts la partagent, `requireWorkspaceDatabase` garde les mêmes refus, et les tests e2e
rangent dans `workspace-test`. Une ancienne variable encore posée n'est plus lue et le journal le
dit ; une variable nouvelle absente fait refuser le démarrage en nommant celle qu'elle remplace. Le
`.env` du PC est à jour ; celui du MacBook est à faire.

**Éprouvé.** 328 tests unitaires et 200 e2e passent, typecheck et lint compris. Le code construit,
démarré sur un autre port sans webhook vers le bot, a ouvert `workspace-dev` et y a créé
`strategies` et `published_strategies` vides avec leurs index ; une route répond `401` sans jeton ;
`strategies-dev` et la base des comptes sont intactes. Démarré avec l'ancienne variable posée, il le
signale.

⚠️ **Non fait** : le service en marche sur le PC (port 3010) a été relancé depuis par
l'utilisateur, sans qu'il soit vérifié ici qu'il ouvre `workspace-dev` ; le déploiement en production et la suppression des anciennes bases sont à faire
par l'utilisateur, selon `nest-mongo-user/docs/deploy-2026-12.md`, § 5. Le passage dans l'app (la
question des stratégies, la re-sélection des paires) n'a pas été vu : il demande une session.

## L'étape 4b telle qu'elle est faite (2026-12-15)

Dans `nest-mongo-user`, `src/charts/` : la collection `chart_layouts` dans `workspace`, un
document par (compte, paire) tenu par l'index unique `owner_coin`, l'index TTL `trace_purge` à 90
jours, le tout sur `VersionedDocumentStore` (identité `coin`, borne `MAX_CHART_LAYOUTS`). Les
routes sont celles du contrat : `GET /charts`, `PUT /charts?coin=<paire>`,
`DELETE /charts?coin=<paire>&expectedVersion=n`. Le compte contrôle l'enveloppe par
`checkChartLayoutWrite`, `checkChartLayoutCoin` et `checkChartLayoutExpectedVersion` ; il range
`layout` sans jamais le lire. Supprimer un compte retire ses charts, traces comprises.
`versionParamOf`, qui lit la version d'une suppression, a quitté les stratégies pour le magasin
commun (`src/versioned-documents/version-param.ts`) : les deux collections s'en servent.

**Éprouvé.**

- 33 tests e2e des charts sur un vrai `mongod` en mémoire, et 9 unitaires. En tout, 233 e2e et 337
  unitaires passent, lint, typecheck et build compris.
- **La paire dans la requête, côté compte.** `HYPE/USDC` envoyé tel quel, comme Angular l'envoie, puis
  échappé en `%2F` ; `xyz:BRENTOIL` tel quel, puis en `%3A` : le compte lit la même paire. `kPEPE` et
  `KPEPE` sont deux charts. Une adresse sans paire, avec deux paires, avec une paire mal formée ou
  avec une autre que celle du document répond `400`. Une adresse avec la paire dans le chemin ne
  mène nulle part (`404`).
- **13 mutations, toutes attrapées.** Cinq ne le sont que par un seul test : le refus d'une
  suppression sans paire, celui d'une version 0, la borne exacte, la durée du TTL et
  `minimize: false`. Chacune est une règle écrite à un seul endroit, éprouvée à cet endroit.
- Démarré sur un autre port, sans webhook vers le bot, le code construit a créé `chart_layouts`
  vide dans `workspace-dev`, avec `owner_coin` (unique) et `trace_purge` (7 776 000 s) ; `GET /charts`
  sans jeton répond `401`.

⚠️ **Non fait** :

- le service du port 3010 a démarré avant ce build : il ne sert pas `/charts` tant qu'il n'est pas
  relancé ;
- la purge elle-même n'est mesurée que pour la bibliothèque, par le même mécanisme de MongoDB ; pour
  les charts, ce sont l'index et sa durée qui sont vérifiés ;
- le déploiement : `nest-mongo-user/docs/deploy-2026-12.md`, § 6, **après** le § 5 vérifié.

---

# Un moteur de synchronisation pour deux collections

« Le même mécanisme servira plus tard aux watchlists : il se construit une fois, pour deux
collections » ([strategy-model.md](../strategies/strategy-model.md)). Il avait été construit une
fois, pour une seule : `library-state.util.ts`, `library-sync.util.ts`, `StrategyLibrarySyncService`
et, côté compte, `StrategiesService` ne connaissaient que des stratégies.

Il est **extrait avant** que les charts ne s'y branchent, dans l'app comme dans le compte — fait le
2026-12-15, voir plus bas. Chaque
collection fournit ce qui lui est propre : sa règle de conflit (copie pour les stratégies, fusion
pour les charts), ses moments d'envoi, son contrôle de contrat, ses routes. Ce qui touche à la
marketplace reste aux stratégies.

La condition : **les specs existantes des stratégies passent sans changement**, et les mutations
qu'elles attrapaient, elles les attrapent encore. Recopier ces règles pour les charts aurait été
plus rapide ; deux copies de règles aussi délicates divergent.

⚠️ La synchronisation des stratégies était encore en test chez l'utilisateur le 2026-12-15 :
l'extraction touche ce qui est éprouvé.

## L'étape 2 telle qu'elle est faite (2026-12-15)

**Dans l'app, `src/app/core/sync/`** (alias `@sync/*`) :

- `synced-collection.util.ts` — ce que l'appareil garde : l'entrée (`document`, `base`, `pending`),
  le lien au compte, le journal, les gestes locaux, la relecture de l'état rangé. Une collection
  dit l'identité de ses documents et la forme de ses entrées (`CollectionShape`) : l'`id` d'une
  stratégie, la paire d'un chart, qui garde en plus son contenu de référence ;
- `sync-pass.util.ts` — les règles d'un passage, document par document (relire le compte, prendre
  une écriture ou une suppression, un conflit, les documents disparus, un autre service), et la
  lecture des refus du compte. Une collection y donne ses règles (`CollectionRules`), dont **sa
  règle de désaccord** : une copie pour une stratégie (`strategyRules`), la fusion pour un chart, à
  l'étape 5 ;
- `collection-sync.ts` — l'enchaînement d'un passage (`CollectionSync`), une classe que le service
  de chaque collection construit avec ses routes, ses règles, sa jonction et son contrôle de contrat.
  **Quand** un passage part reste au service.

Restent aux stratégies : la copie en conflit, l'origine d'une copie de la marketplace, la jonction,
l'enregistrement depuis l'éditeur. `library-state.util.ts` et `library-sync.util.ts` gardent tous
leurs exports, devenus des appels au mécanisme commun. La watchlist (étape 1) s'y appuie déjà pour
son état local : sa forme d'entrée en est la première preuve.

**Dans le compte, `src/versioned-documents/versioned-document-store.ts`** : l'écriture unique
conditionnée sur la version, la création par un `insert`, les traces, la limite, le contrôle du
propriétaire. `StrategiesService` garde son contrat, les mots de ses refus et `forkedFrom`.

**Une règle ajoutée pour les charts, sans effet sur les stratégies** : un document que la règle de
désaccord laisse en attente sous la même identité — la fusion d'un chart — est renvoyé une fois dans
le même passage ; un second conflit le laisse au passage suivant. Une stratégie en conflit laisse sa
place à la version du compte, sans rien à envoyer, et sa copie part sous un nouvel `id` : elle n'est
jamais retentée.

**Une différence pour les stratégies, voulue** : supprimer une stratégie déjà en suppression
attendue ne réécrit plus rien, donc ne relance plus un passage pour rien. Aucune spec n'en dépendait.

**Éprouvé.**

- Les specs des stratégies passent **sans changement**, et toute la suite : 2 649 tests
  (`npm run verify`), dont 48 nouveaux pour le moteur, sur une collection d'essai qui n'est pas une
  stratégie et règle un désaccord sous la même identité (`core/sync/testing/note-collection.ts`).
- **Mesuré avant et après, par mutation.** 42 règles cassées une à une, d'abord sur le code
  d'avant : aucun test des stratégies tombé avant ne passe après. Six mutations ne faisaient rien
  tomber avant — une suppression prise alors que le document avait été réécrit (deux), un document
  disparu réécrit depuis, un `401` pendant un envoi, un passage déclaré synchronisé malgré un refus,
  un refus du compte tu. Elles sont attrapées par les specs du moteur. Cinq mutations des règles
  propres au moteur (le renvoi après conflit, le contenu de référence) le sont aussi.
- Côté compte : les e2e passent sans changement (200), et 16 nouveaux éprouvent le magasin sur une
  collection d'essai. 14 règles cassées avant et après : aucune perte ; quatre ne faisaient rien
  tomber avant — la limite, la limite devant une identité déjà rangée, l'ordre de la liste, un jeton
  sans sujet —, attrapées par la spec du magasin.

⚠️ Non éprouvé contre le vrai service de comptes : la synchronisation d'une stratégie entre deux
appareils, après l'extraction, ne l'a été que par les specs, contre un double copié du serveur.
Le serveur de développement sert le nouveau code ; un passage réel demande une session.

---

# Les préférences : trois niveaux, plus tard

Hors de ce chantier, et décidé comme tel le 2026-12-15. Une préférence se résoudra par niveaux :

1. **la valeur de l'app**, quand personne n'a rien choisi ;
2. **la valeur de l'appareil**, commune à tous les comptes qu'il connaît — c'est le cas des
   couleurs et styles par défaut des indicateurs (`IndicatorColorService`), **et ça reste ainsi** :
   leur passage sur le compte n'est pas prioritaire ;
3. **la valeur du compte**, quand l'utilisateur en a fixé une — un levier par défaut, par exemple.

Ce chantier n'en dépend pas : un indicateur porte sa propre copie de ses couleurs et styles, donc un
chart arrivé d'un autre appareil s'y affiche à l'identique, quels que soient les défauts locaux. Le
moteur de synchronisation devra simplement accepter, le jour venu, une collection d'un seul
document par compte.

---

# L'ordre de réalisation

| étape | quoi                                                                                                                                                                                                       | où                      |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| 1     | le chart en document versionné, identifié par sa paire ; l'intervalle rangé ; les marques de l'étage local ; identifiants uniques ; migration de `watchlist_items` ; lecture seule d'un format plus récent | app, sans réseau        |
| 2     | le moteur de synchronisation extrait, les stratégies inchangées                                                                                                                                            | app, `nest-mongo-user`  |
| 3     | le contrat `chart-layout.ts`, puis un tag                                                                                                                                                                  | `trading-shared-types`  |
| 4a    | la base renommée `workspace`, démarrée vide ; déployée seule et vérifiée                                                                                                                                   | `nest-mongo-user`       |
| 4b    | la collection `chart_layouts`, les routes, la suppression avec le compte, les tests e2e                                                                                                                    | `nest-mongo-user`       |
| 5a    | le document de l'app prend la forme du contrat (`layout`) ; les formats 1 et 2 convertis à la lecture ; un intervalle inconnu gardé entier                                                                 | app, sans réseau        |
| 5b    | les règles des charts pour le moteur : fusion à trois, conflit qui attend un choix, jonction                                                                                                               | app, sans réseau        |
| 5c    | le moteur : envoi sans lecture, file des passages, choix de la jonction ; côté compte, `no-cache` et la requête préliminaire retenue                                                                       | app ; `nest-mongo-user` |
| 5d    | l'API des charts et le service de synchronisation, avec ses moments ; un chart ouvert jamais touché                                                                                                        | app                     |
| 5e    | les écrans : ligne d'état, marque des cartes, bandeau d'un conflit, journal, jonction                                                                                                                      | app                     |
| 5f    | l'épreuve à deux appareils (le volet et Chrome), puis sur le téléphone                                                                                                                                     | app                     |

L'étape 1 est utile seule : elle rend le stockage local plus sûr avant tout réseau. L'étape 4a ne
dépend d'aucune autre ; elle est déployée seule pour que, si la production casse, on sache si c'est
le renommage ou les charts.

L'étape 5 est découpée le 2026-12-15, trop large pour un seul commit : chaque morceau se vérifie
seul, et 5a et 5b ne touchent pas au réseau.

## L'étape 1 telle qu'elle est faite (2026-12-15)

Le code : `watchlist-store.util.ts` (les règles, en fonctions pures), `WatchlistService` (le
stockage), `WatchlistItem` (le document). Rien n'est envoyé au compte.

- **Le format 2**, sous la même clé `watchlist_items`, par wallet : `format`, `entries`, `account`,
  `journal`, `journalReadAt` — l'enveloppe de la bibliothèque de stratégies, pour que l'étape 2 lise
  les deux sans que la forme rangée change une seconde fois. `account` vaut `null` et `journal` est
  vide tant que rien ne se synchronise. Chaque entrée porte le document, `base` (0), `baseDocument`
  (`null`) et `pending` (`write`).
- **Le document** gagne `updatedAt` et `schemaVersion` (1) ; ses trois listes sont toujours
  présentes, vides au besoin.
- **L'ancienne liste se lit toujours**, et n'est réécrite qu'au premier geste : la conversion est
  déterministe (`updatedAt` prend `addedAt`). Les champs qu'un élément a jamais portés ont été
  relevés dans l'historique git du modèle : un autre champ est refusé en le nommant. Un élément qui
  porte encore une copie de sa stratégie passe d'abord par `migrateLegacyWatchlistStrategies`, comme
  avant. Deux charts pour la même paire sont refusés : `add` ne l'a jamais permis, depuis sa
  première version.
- **Les identifiants anciens des indicateurs sont gardés** ; les nouveaux sont uniques entre
  appareils (`uniqueId`, `core/utils/unique-id.util.ts`), niveaux horizontaux compris. Garder les
  anciens est sans risque pour la fusion : à la jonction, un chart divergent se règle par un choix,
  jamais par une fusion, donc deux historiques indépendants ne sont jamais appariés par identifiant.
- **L'intervalle** choisi dans le chart (intervalle ou période) s'enregistre ; celui qu'impose une
  paire du bot ouverte par `?botPair=` ne passe pas par là, et ne s'enregistre donc pas — par
  construction, non mesuré.
- **Une file d'écriture**, comme pour la bibliothèque : chaque geste relit ce qui est rangé. Sans
  elle, un changement d'intervalle suivi d'une bascule d'indicateur rétablissait l'ancien intervalle.
- **Plus récent que ce build** :
  - une watchlist d'un format supérieur fait échouer la page Watchlist avec sa raison (« The
    watchlist was saved by a newer version of the app (format 3) … Update the app. »), et rien
    n'est écrit. Cette raison s'affiche grâce à `StoredDataError` (`core/storage/`) : avant, toute
    erreur qui n'était pas HTTP se disait « The answer could not be read. », la phrase d'une réponse
    réseau illisible ;
  - un chart d'une version de forme supérieure s'ouvre sans sa configuration, et le dit sous la bande
    (« Chart layout not saved: this chart was saved by a newer version of the app … ») ; rien de ce
    qui s'y fait n'est écrit. Modifier son intervalle depuis la liste est refusé avec la raison
    (fixé par les specs du service ; le toast n'a pas été vu à l'écran) ;
  - une watchlist illisible au chargement du chart le dit au même endroit, et le chart s'ouvre quand
    même (non vu à l'écran).

**Éprouvé.** 2 601 tests passent (`npm run verify`). Neuf mutations, chacune attrapée par le test
qui nomme la règle : la file d'écriture retirée, le refus d'un chart plus récent, un champ
`undefined` étalé, une entrée sans contenu de référence acceptée, un geste sans effet réécrit, la
copie de stratégie non refusée, un format plus récent non nommé, la mémoire mise à jour avant
l'écriture, la raison d'une donnée illisible. La première ne faisait d'abord rien tomber : le double
du stockage rendait l'objet rangé au lieu d'une copie, ce que ne fait pas `StorageService`, qui relit
du JSON. Corrigé, elle fait tomber le test des deux gestes simultanés.

Dans le navigateur, sur une watchlist au format 1 rangée à la main (BTC avec une EMA, `xyz:BRENTOIL`) :
lue sans être réécrite ; 4H puis l'EMA masquée dans la foulée, les deux rangés, la watchlist passée au
format 2 ; BTC rouvert en 4H, EMA masquée. Un chart passé en version 2, champ inconnu compris, s'ouvre
avec la note et sans son EMA, et son intervalle changé ne réécrit rien. À 360 px, sur
`xyz:BRENTOIL`, la note tient entre 16 et 344 px, sans débordement : contraste 6,20:1 en clair, 6,11:1
en sombre. La raison d'une watchlist au format 3 : 5,24:1 en clair, 7,75:1 en sombre. Le stockage du
navigateur a été rendu tel qu'il était.

⚠️ Non vu sur le téléphone. Une app installée avant cette étape, si on la réinstallait par-dessus
une app qui a déjà écrit le format 2, ne saurait pas le lire : ce n'est pas un chemin prévu, et
c'est la raison du refus bruyant d'un format plus récent à partir d'ici.

## L'étape 5a telle qu'elle est faite (2026-12-15)

- **Le document de l'app est celui du contrat** : `WatchlistItem` étend
  `ChartLayoutDocument<WatchlistLayout>`, ses trois listes dans `layout`, sans traduction à l'envoi
  ni à la lecture. Le compilateur relie désormais les deux : un champ du contrat qui change casse le
  build de l'app. `interval` reste resserré en `CandleInterval`.
- **Le format 3** de la watchlist rangée. Les formats 1 (la liste nue) et 2 (les listes à plat) se
  lisent toujours, convertis sans rien écrire pendant la lecture ; la forme courante n'atteint le
  stockage qu'au premier geste. Le format 2 garde sa version du compte, ce qui reste à envoyer, le
  lien au compte et le journal. Convertir plutôt que refuser, par choix : rien de ces deux formats
  n'a quitté l'appareil, et la conversion garde les charts configurés du PC et du téléphone.
- **La version du document reste 1.** C'est l'enveloppe locale qui a changé de numéro ; le format 2
  n'a jamais rangé que des documents en version 1, et en refuse une autre au lieu de la deviner. Le
  premier document que le compte range est donc en version 1.
- **Un intervalle inconnu de ce build**, mais bien formé selon le contrat, est gardé entier dans le
  format 3, comme un document plus récent (`isNewerThanThisBuild`) : le chart s'ouvre sans sa
  configuration, sur l'intervalle de l'adresse, et rien ne s'y enregistre. Dans les formats 1 et 2,
  qu'aucun build plus récent n'a écrits, il reste refusé. Un intervalle que le contrat refuserait
  (`4H`) est refusé partout.
- La page Strategies, qui nomme les charts montrant une stratégie qu'on supprime, ne les nomme plus
  quand l'un d'eux vient d'un build plus récent, qu'elle ne sait pas lire : « Charts that show it
  lose it. » Elle en arrivait déjà là, mais par accident, en échouant sur ce chart.

**Éprouvé.** `npm run verify` passe : 2 664 tests, lint, format et build. 12 mutations, faites
dans une copie du dépôt hors du dossier que surveille `ng serve` — chaque écriture y aurait
rechargé la page ouverte, et ses appels à Hyperliquid. Onze sont attrapées, chacune par le test qui
nomme la règle. La première forme de l'une était refusée par le compilateur (TS2783) et ne
prouvait donc rien des tests : réécrite, elle en fait tomber trois.

⚠️ **Non fait** :

- le chart qui garde un intervalle inconnu ouvre celui de l'adresse : aucune spec ne le couvre, la
  page du chart n'en a pas, et retirer cette garde ne fait rien tomber ;
- rien n'a été vu dans le navigateur : le volet n'a pas de session, et ce profil n'a pas de
  watchlist rangée. À faire avec une session, avant l'étape 5e au plus tard : une watchlist au
  format 2 relue, un geste qui la range au format 3, un chart rouvert avec ses indicateurs.

## L'étape 5b telle qu'elle est faite (2026-12-17)

Deux fichiers de fonctions pures, dans `watchlist/utils/`, et deux retouches communes :

- `chart-merge.util.ts` — **la fusion à trois** (`mergeChart`) : l'intervalle, puis chaque élément
  des trois listes, champ par champ. Un indicateur en a deux, ses réglages et son état affiché ou
  masqué ; une stratégie et une expression attachées, un seul, leur état. Sur un même champ changé
  différemment des deux côtés, elle garde la valeur d'ici et nomme le conflit avec ses deux valeurs
  (`MergeNote`), en quelques mots par note (`describeMergeNote`). Elle prenait d'abord un côté à
  préférer (`prefer`), retiré à l'étape 5e-b ;
- `chart-sync.util.ts` — **les règles d'un chart pour le passage commun** (`chartRules`), la règle
  d'un désaccord (`settleChartDisagreement`, qui appelle la fusion), **le conflit qui attend**
  (`chartConflictsOf`, `resolveChartConflict`) et **la première jonction** (`planChartJoin`,
  `chartJoinSendsNothing`, devenue `chartJoinAsksNothing` à 5c, `applyChartJoin`) ;
- **le moteur commun** ne fait pas partir ce que la collection retient (`CollectionRules.held`), et
  ne dit pas le passage complet tant que quelque chose attend ; les stratégies ne retiennent jamais
  rien ;
- **l'entrée rangée d'un chart** garde son conflit (`WatchlistEntry.conflict`) : la dernière version
  commune d'avant le conflit, la fusion se refaisant à tout moment. ⚠️ **Remplacé à l'étape 5e-b** par
  la liste des champs en conflit, ce mécanisme faisant revenir un élément retiré : voir
  [plus bas](#ce-quun-conflit-range-et-pourquoi-ça-a-changé). Le **format passe à 4** : un build qui ne connaît pas ce champ le perdrait en
  relisant, et enverrait alors la version d'ici sans que personne l'ait choisie. Il refuse donc, en
  demandant la mise à jour ; le format 3 se lit toujours, sans conflit.

Ce que le tableau des conflits ne disait pas, et qui a été tranché en écrivant :

- **Le conflit qui attend** : voir « Un vrai conflit attend l'utilisateur », plus haut. Écrit
  d'abord avec le compte pour gagnant, puis repris le même jour à la question de l'utilisateur.
- **Sans version commune** — deux appareils ont ajouté la même paire avant de se voir (`base` 0) —,
  tout est « ajouté de chaque côté » : deux indicateurs différents sont gardés tous les deux, un même
  champ qui diffère est un conflit. Une version commune écrite par un build plus récent compte comme
  absente : ce build ne sait pas ce qu'elle a de commun.
- **Ce que ce build ne sait pas lire ne se fusionne pas.** Un chart du compte écrit par un build plus
  récent est gardé tel quel, et les changements d'ici sont perdus — le journal le dit. C'est la
  seule perte d'une modification d'ici dans tout le mécanisme, et elle demande deux versions de
  l'app en même temps.
- **Un chart du compte se relit comme un chart rangé ici** (`documentOfRecord`), le compte ne lisant
  pas `layout`. Illisible, il fait lever en nommant sa paire (« The xyz:BRENTOIL chart on the
  account cannot be read … ») : le passage s'arrête, rien n'est écrit ici. L'écarter en silence le
  ferait réécrire plus tard.
- **Rajouter une paire** dont le compte garde la trace la fait revivre sans rien annoncer. Un chart
  synchronisé, modifié ici puis retiré ailleurs, est gardé et annoncé (`kept-after-deletion`).
- **La date de la fusion** est la plus récente des deux : une fusion n'est pas une modification de
  l'utilisateur. Le reste de l'enveloppe — paire, date d'ajout — est celui du compte.
- **La jonction** : une paire qui diffère demande un choix même si le défaut, le compte, n'enverrait
  rien. Une paire que le compte range d'un build plus récent est gardée du compte, sans choix :
  choisir cet appareil remplacerait un format plus récent par un plus ancien. Le choix de la
  jonction et celui d'un conflit ont le même type (`ChartSide`) et les mêmes mots.
- **Quatre événements** rejoignent le journal commun : `merged`, `conflict`, `conflict-resolved` et
  `kept-after-deletion`. Celui des stratégies sait les dire, sans jamais les produire.
- `readCurrentDocument` lit un chart rangé ici comme un chart rendu par le compte ; un refus nomme
  sa source.

**Éprouvé.** Les tests de la fusion vérifient, sur chaque cas sans conflit, que le côté préféré n'y
change rien. Ceux des règles passent aussi par les fonctions du passage commun (`applyPull`,
`applyConflict`) : une fusion sans conflit reste en attente sous la même paire, ce dont dépend la
seconde tentative du passage, et un conflit y est retenu. Le moteur commun est éprouvé sur sa
collection d'essai : rien de retenu ne part, le reste part, et le passage ne se dit complet qu'une
fois le choix fait. `npm run verify` passe : 2 743 tests, lint, format et build. 47 mutations,
dans la copie hors du dossier de `ng serve` : 46 attrapées. Préférer toujours le compte, ou toujours
cet appareil, fait tomber cinq tests chacun ; retenir un conflit sans le nommer, douze. La 47e
retirait la garde qui ignore un conflit sur une suppression en attente : inatteignable, puisque
retirer un chart efface son conflit et que la relecture refuse un conflit hors d'une écriture. La
garde a été retirée plutôt que gardée sans preuve.

⚠️ **Non fait** :

- le choix d'un conflit et celui de la jonction n'ont pas d'écran (5e). Le choix de la jonction n'a
  pas non plus de chemin jusqu'au moteur : `confirmJoin` ne prend pas d'argument (5c) ; celui d'un
  conflit n'en a pas besoin, `resolveChartConflict` s'applique au stockage comme un geste ;
- la ligne d'état n'existe pas encore pour les charts (5e). Celle des stratégies, qu'elle reprendra,
  dit « Synced » après tout passage sans refus, et compte tout ce qui attend parmi « à envoyer »
  (`pendingCount`) : un conflit doit y passer avant les deux ;
- ~~les noms des stratégies dans le journal d'une fusion viendront du service (5d)~~ : tenu à
  l'étape 5d, éprouvé par son spec ;
- rien ne touche encore le réseau.

## L'étape 5c telle qu'elle est faite (2026-12-17, revue le 2026-12-21)

Le moteur commun (`core/sync/collection-sync.ts`) gagne trois choses, que les stratégies n'utilisent
pas :

- **`send()`, un envoi sans lecture** : il envoie ce qui attend, sans `GET`. Rien à envoyer, rien ne
  part, pas même une requête, et la ligne d'état ne passe pas par « Syncing… ». Avant la jonction,
  ou contre un autre service que celui rejoint, rien ne part non plus : c'est une lecture qui en
  décide. Un conflit s'y règle comme dans une lecture. Il finit sur une phase à part, `sent` : ce qui
  est ici est sur le compte, mais rien n'a été relu, et `lastSyncedAt` ne bouge pas ;
- **la file des passages** : un passage demandé pendant un autre est fait juste après, une seule
  fois, et c'est une lecture si l'une des demandes en était une — elle envoie aussi ;
- **les choix de la jonction** vont jusqu'à elle : `confirmJoin(choices)`, puis
  `CollectionJoin.apply(…, choices)`. `applyChartJoin` prend `now` avant `choices`, facultatifs, pour
  s'y brancher tel quel.

**Revue le 2026-12-21**, à la question de l'utilisateur (« est-ce que tout ce mécanisme n'est pas
overkill ? ») :

- la lecture conditionnelle portée par l'app est **retirée** (`conditionalList`, `listIfChanged`,
  `AccountLink.listEtag`), et le compte n'expose plus l'ETag par CORS : voir
  [La lecture conditionnelle : au navigateur](#la-lecture-conditionnelle--au-navigateur). Aucun appareil
  n'en avait rangé : rien n'appelait encore ce code ;
- `CollectionJoin.sendsNothing` devient `asksNothing` : à chaque collection de dire ce qui mérite une
  question. Un chart, seulement une paire qui diffère (`chartJoinAsksNothing`) ; une stratégie, tout
  envoi, comme avant ;
- côté compte, `no-cache` sur `GET /charts` et la requête préliminaire retenue deux heures. Le CORS de
  `main.ts` est dans `src/cors-options.ts` depuis le 2026-12-17, pour que l'e2e éprouve celui de la
  production.

**Éprouvé.** `npm run verify` passe : 2 757 tests, lint, format et build. Côté compte : 340 tests, 258
e2e, lint, typecheck et build. Mutations du 2026-12-21 : 14 dans l'app, dans une copie hors du dépôt, et 4
côté compte, toutes attrapées — l'une seulement après l'ajout d'un test : une confirmation de jonction
aurait pu servir deux fois, et rejoindre sans rien demander un autre service de comptes. La perte
décrite dans [Un chart ouvert ne change pas sous les doigts](#un-chart-ouvert-ne-change-pas-sous-les-doigts)
est reproduite sur les fonctions réelles (`applyPull`, puis `withLocalChange`), par un test jetable.

Un lancement des e2e du compte est resté bloqué douze minutes le 2026-12-17, avant même de démarrer
`mongod`, sans rien écrire ; arrêté, puis relancé à l'identique, il a passé en deux secondes. Cause
non trouvée : à reconnaître si ça se reproduit.

⚠️ **Non fait** :

- ~~rien n'appelle encore le moteur des charts~~ : fait à l'étape 5d ;
- ~~la requête préliminaire retenue, contre le vrai compte~~ : mesurée à l'étape 5f dans le navigateur ; le
  `304` contre le vrai compte, et les deux sur le téléphone, restent à voir ;
- la ligne d'état des charts dira la phase `sent` (5e).

## L'étape 5d telle qu'elle est faite (2026-12-21)

Les charts touchent le réseau.

- **`ChartLayoutApiService`** : `GET`, `PUT` et `DELETE /charts`, sous le jeton du wallet, la paire en
  `?coin=`. Il rejoint la liste des fichiers autorisés à demander le jeton
  (`wallet-token-callers.spec.ts`).
- **`WatchlistSyncService`** : le moteur commun avec les règles des charts, et les moments où un
  passage part ([Envoyer et lire sont deux choses](#envoyer-et-lire-sont-deux-choses)). Construit au
  démarrage de l'app (`app.ts`), comme celui des stratégies.
- **`WatchlistService` sert de stockage au moteur** : `readWallet` et `updateWallet` passent par la même
  file que les gestes, et `localChanges$` annonce chaque geste qui a changé un chart — et seulement
  ceux-là.
- **La règle du chart ouvert** : `watchlist-detail` appelle `chartOpened` avant de lire sa
  configuration, et `chartClosed` à sa destruction. `keepOpenCharts`, dans l'écriture même, rend au
  chart ouvert ce que la page a lu, et retire du journal ce que le passage disait de lui : sinon le
  journal annoncerait une fusion que le chart n'a pas reçue.
- **La page Watchlist montre ce qui est rangé** (`watchlistService.items`), et non le dernier
  chargement : une synchronisation en tâche de fond y fait apparaître les charts d'un appareil neuf.
  `RefreshableLayoutComponent` gagne `empty`, pour que « No pairs » ne reste pas sous des cartes
  arrivées depuis. Le tirer-pour-rafraîchir relit le compte, puis l'appareil.
- **Les stratégies d'abord** : une lecture relit les stratégies avant les charts, pour qu'un chart venu
  d'ailleurs ne dise pas « Unavailable » d'une stratégie que cet appareil n'a pas encore reçue. À
  l'arrivée d'une session, les deux services demandent donc la même lecture des stratégies : le moteur
  sert une lecture demandée avant que celle en cours ait demandé sa liste, pour le même wallet, et une
  seule part.
- les noms des stratégies dans le journal d'une fusion, remis par 5b.

**Deux défauts du moteur, trouvés en chemin**, deux pertes sans un mot :

- une demande arrivée dans la micro-tâche où un passage finissait se rangeait dans une file que plus
  personne ne lisait : la fin du passage était marquée par un `.finally` posé après coup, une
  micro-tâche trop tard. Présent depuis 5c, qui a créé la file. Trouvé par le spec de
  `WatchlistSyncService` : une paire ajoutée hors ligne, puis une session qui arrive, et la lecture ne
  partait jamais ;
- introduit plus tôt dans l'étape, puis corrigé : une lecture qui renonçait faute de session servait
  encore, le temps d'une micro-tâche, celles qu'on lui demandait. Trouvé par les specs des stratégies.

**Éprouvé.**

- Vérification complète, lancée en parties parallèles : typecheck, lint, format, 2 800 tests et build.
- 24 mutations, faites dans des copies hors du dépôt : toutes sont attrapées. L'une d'elles, la fin du
  passage retardée, était d'abord écrite sans effet, la remise à zéro intérieure restant en place.
  Réécrite, elle fait tomber trois tests, dont les deux qui avaient révélé le défaut.
- Le faux compte (`FakeChartLayoutApi`) recopie `charts.service.ts`, `chart-layout-errors.ts` et
  `versioned-document-store.ts` de `nest-mongo-user`, messages compris. Il est lui-même éprouvé sur les
  cas de l'e2e du compte.
- Angular envoie `HYPE/USDC` et `xyz:BRENTOIL` tels quels dans la requête.
- Dans le volet du navigateur, l'app démarre jusqu'à l'écran de connexion sans erreur dans la console.

⚠️ **Non fait, ou non vérifié** :

- ~~aucun passage contre le vrai compte~~ : fait à l'étape 5f ;
- **rien ne s'affiche encore** (5e). Une jonction qui demande un choix attend sans le dire ; un chart
  refusé par le compte, de même. Une jonction ne pose de question que si une même paire diffère des
  deux côtés : la base `workspace` démarre vide, donc la première n'en pose pas ;
- **une jonction en vol quand un chart s'ouvre** laisse ce chart hors de la jonction. Il garde la
  base 0, part à la sortie du chart, prend un `409`, et se fusionne sans ancêtre commun. Un indicateur
  ajouté des deux côtés sous deux identifiants y figurerait alors deux fois. Il faut, pour cela, ouvrir
  un chart pendant la toute première lecture d'un appareil : laissé tel quel ;
- ~~**un conflit résolu ne recharge pas** la page d'un chart ouvert, et `resolveConflict` n'a pas encore
  de chemin dans le service~~ : tenu à l'étape 5e-b.

## L'étape 5e-a telle qu'elle est faite (2026-12-21)

5e est découpée en deux : **5e-a**, la page Watchlist ; **5e-b**, le chart (bandeau d'un conflit, choix,
relecture de la configuration). La ligne d'état **n'apparaît que lorsqu'il faut agir**, décidé avec
l'utilisateur : voir [Ce qui se voit](#ce-qui-se-voit).

- **`chartSyncViewOf`** (`chart-sync-status.util.ts`), une fonction pure : la ligne, l'icône de l'en-tête
  et la phrase qu'elle résume. La ligne, dans cet ordre : une jonction qui demande un choix, une session
  refusée, un échec, un conflit, un chart absent du compte, un refus. Sans session, seuls les conflits
  comptent : ils sont rangés ici, et « Retry » ne ferait rien du reste ;
- **la marque des cartes** (`chartMarksOf`) : conflit, refusé, pas encore envoyé, la plus grave d'abord.
  Une icône dans le coin opposé à la croix : à 360 px une carte fait 154 px, sans place pour une phrase.
  Aucune marque avant la jonction : l'icône dit déjà que tout est sur l'appareil seulement ;
- **la jonction qui demande un choix** : `ChartJoinModalComponent`, un choix par paire qui diffère, le
  compte par défaut. Chaque côté est une ligne à bouton radio qui porte son résumé (`describeChartSetup` :
  « 4H · 2 indicators · 1 strategy, changed on 12-19 at 09:05 »), d'où les deux configurations que porte
  désormais une paire `differs` du plan (`ChartJoinPair`). Un `ion-segment` l'a précédé, le même jour :
  dessiné en onglets par Ionic, il se lisait comme une navigation, et le résumé était à rapprocher de son
  bouton (retour de l'utilisateur, variante choisie parmi trois maquettes). Pas de badge « plus récent » :
  les deux dates viennent des horloges de deux appareils ;
- **les charts absents du compte** : la même alerte que pour les stratégies, « Remove here / Send back » ;
- **partagés avec les stratégies** : `SyncStatusBarComponent` (la ligne) et `SyncLogModalComponent` (le
  journal), sortis de la page Strategies ; les phrases du journal sont dans
  `core/sync/sync-journal-wording.util.ts`, et nomment la collection (« the watchlist has to join that
  account »). Le journal de la watchlist porte en tête l'état que résume l'icône, marqué « Now ».

**Éprouvé.**

- Vérification complète en parties parallèles : typecheck, lint, format, 2 837 tests et build.
- 20 mutations dans des copies hors du dépôt, toutes attrapées après deux ajouts : une paire à la fois
  refusée et en conflit n'était pas testée (test ajouté), et exclure les conflits du compte « pas encore
  envoyé » ne se voyait nulle part, un conflit faisant toujours apparaître la ligne (code retiré).
- Les boutons radio de la jonction : 7 mutations du gabarit et de la modale, toutes attrapées (une valeur
  de bouton inversée, un groupe qui ignore le choix, un choix posé sur la mauvaise paire, des résumés
  intervertis ou perdus, le compte qui n'est plus le défaut, seules les paires touchées envoyées).
- À l'écran, dans le volet, à 360 px, dans les deux thèmes, avec `xyz:BRENTOIL` (90 px de nom dans un
  en-tête de 130, sans débordement) :

  | mesuré                                   | clair | sombre |
  | ---------------------------------------- | ----: | -----: |
  | texte de la ligne d'avertissement        |  5,43 |   8,68 |
  | glyphe du conflit sur son disque         | 13,15 |  14,12 |
  | glyphe du refus sur son disque           |  6,21 |   7,61 |
  | marque « pas encore envoyé » sur la page |  5,24 |   7,75 |
  | résumé d'un côté, dans la jonction       |  5,24 |   7,75 |
  | anneau du bouton radio non choisi        |  4,45 |   6,80 |
  | cadre et bouton du côté choisi           | 15,84 |   6,80 |
  | croix qui retire une carte               | 12,39 |   7,35 |

  Le disque jaune du conflit tient 1,6:1 contre le blanc de la carte : c'est son glyphe qui porte le sens.
  La croix tombait à 2,81:1 en sombre (`docs/theming.md`, « Un glyphe fixe sur un fond qui s'inverse »).
  Chaque bouton radio porte un `aria-label` (« This device: 4H · … ») : sans lui, l'arbre d'accessibilité
  du volet le laissait sans nom.

- Le vrai passage, contre le compte de développement : à l'arrivée de la session, une lecture des
  stratégies puis une des charts. À la sortie d'un chart, un chart que le compte n'avait plus a pris un
  `409`, puis a été renvoyé et accepté, et le journal le dit (« sent-back »).

⚠️ **Non fait, ou non vérifié** :

- la modale de jonction et la marque « refusé » n'ont été vues qu'avec un état posé à la main dans la
  mémoire du moteur : le compte de développement ne pouvait pas les produire sans y écrire. La jonction
  qui demande un choix a été vue contre le vrai compte à l'étape 5f ; la marque « refusé », non ;
- la marque « pas encore envoyé » d'une carte de la colonne de droite se trouve à 36 px de la croix de
  sa voisine de gauche. Lisible à l'écran, et sans appui (elle laisse passer les touches) ; à revoir sur
  le téléphone ;
- ~~le chart lui-même : « Open » y mène, mais rien n'y montre encore le conflit~~ : tenu à l'étape 5e-b ;
- **les relectures au retour au premier plan ne sont pas espacées.** Sur le web, `@capacitor/app` tire
  `appStateChange` de `visibilitychange` : chaque fois que la fenêtre est masquée puis réaffichée, une
  relecture part (`/strategies` puis `/charts`). Mesuré dans le volet le 2026-12-21 : 19 relectures en
  quelques minutes, sans appel en plus vers Hyperliquid (les bougies des cartes sont en cache). Sur le
  téléphone, un retour au premier plan est un vrai retour dans l'app. Un intervalle minimal entre deux
  relectures (30 à 60 s) reste à décider.

## L'étape 5e-b telle qu'elle est faite (2026-12-22)

Un chart en conflit le dit en tête de sa page, avec les deux valeurs de chaque conflit et un seul choix :
**Keep this device** ou **Keep the account**.

- **`ChartConflictBannerComponent`** (`components/chart-conflict-banner/`) affiche et demande, sans rien
  décider. Son propre composant : la feuille de style de `watchlist-detail` dépasse déjà son budget. Les
  phrases viennent de `conflictLinesOf` (`chart-sync-status.util.ts`) : « Interval: 4H here, 1D on the
  account » ;
- **un seul choix pour tout le chart**, et pas un par conflit : le cas est rare, et le bandeau reste court.
  Il ne porte que sur les champs en conflit ; ce que les deux côtés ont changé ailleurs est déjà fusionné ;
- **`WatchlistService.resolveConflict`** suit le chemin d'un geste (`change`) : le choix se range, s'écrit au
  journal, et part à la sortie du chart ;
- **garder le compte redessine le chart** : la page reprend la configuration rangée (`takeStored`, la même
  qu'à l'ouverture) et recharge. Sans cela, ses listes d'avant, que chaque geste réécrit entières,
  remettraient au geste suivant les valeurs qu'on vient d'écarter. Garder cet appareil ne recharge rien ;
- **un geste fait pendant que le choix s'écrit** attend, puis enregistre ce que le chart montre alors ;
- **une paire du bot ouverte garde son intervalle** à l'écran, comme à l'ouverture de la page ;
- **un choix qui ne s'enregistre pas** se dit dans un toast, et le bandeau reste.

### Ce qu'un conflit range, et pourquoi ça a changé

`WatchlistEntry.conflict` range **les champs en conflit** (`ConflictField`), et non plus la version commune
d'avant. Refaire la fusion entière à chaque lecture avait deux défauts, reproduits sur l'ancien code avant
d'être corrigés : un indicateur **apporté par le compte puis retiré ici** pendant l'attente revenait avec
« Keep the account », et le masquer comptait comme un conflit de plus. Avec les champs, le choix ne touche
que ce qui était en conflit, et retirer l'élément, ou lui donner la valeur du compte, règle son conflit.

L'ancienne forme est **refusée** à la lecture (« unreadable sync state ») et non convertie ; le format reste
4, puisque aucun conflit n'était rangé nulle part.

**Éprouvé.**

- Vérification complète en parties parallèles : typecheck, lint, format, 2 879 tests et build.
- 35 mutations dans des copies hors du dépôt, toutes attrapées après trois tests ajoutés ou renforcés :
  un choix qui ne réglait que le premier conflit, un chart repris sans être rechargé, un bouton resté actif
  pendant l'écriture. Premier spec de `watchlist-detail`, avec le vrai `WatchlistService` sur un stockage
  simulé.
- À l'écran, dans le volet, à 360 px, avec `xyz:BRENTOIL` et trois conflits posés dans son stockage (puis
  remis à l'identique, sans un seul envoi au compte) : « Keep the account » passe le chart de 4H, EMA 9 et
  RSI affiché à 1D, EMA 50 et RSI masqué, **vu sur une capture du canvas** ; un geste fait juste après garde
  bien 1D et EMA 50. « Keep this device » retire le bandeau sans toucher au chart.

  | mesuré                     | clair | sombre |
  | -------------------------- | ----: | -----: |
  | titre et conflits          | 16,83 |  16,83 |
  | note                       |  5,24 |   7,75 |
  | texte et cadre des boutons | 15,84 |   6,80 |

  Les deux boutons tiennent côte à côte (147 × 40 px chacun) ; avec l'interlettrage de Material, ils
  passaient l'un sous l'autre. Le cadre a son jaune par thème (`--app-warning-border`, 3,14:1 en clair, 8,68:1 en sombre) : voir
  `docs/theming.md`, « Un contour jaune n'a pas besoin du contraste d'un texte ».

⚠️ **Non vérifié** : ~~un conflit né de deux appareils~~ (fait à l'étape 5f) ; le bandeau et le redessin sur le
téléphone.

## L'étape 5f, première moitié : deux navigateurs (2026-12-22)

Deux navigateurs séparés, le volet et le Chrome de l'utilisateur, connectés au même compte par le vrai
`nest-mongo-user` de développement. Paires d'épreuve : `ETH` et `HYPE/USDC`, ajoutées puis retirées. À la fin,
`BTC` (v1) et `xyz:BRENTOIL` (v2) n'avaient pas changé de version. **Aucun code n'a eu à changer.**

| ce qui a été fait                                      | ce qui s'est passé                                                                            |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------------- |
| première jonction, une paire différente de chaque côté | chacun reçoit la paire de l'autre, sans question                                              |
| EMA, RSI et intervalle changés dans une même visite    | un seul `PUT`, à la sortie du chart                                                           |
| intervalle changé d'un côté, RSI masqué de l'autre     | `409`, fusion, `PUT` accepté : les deux changements sont gardés, sans question                |
| intervalle changé des deux côtés                       | `409`, rien n'est renvoyé ; ligne d'état, marque de la carte et bandeau avec les deux valeurs |
| « Keep the account »                                   | le chart se redessine à l'intervalle du compte (vu sur une capture du canvas), aucune requête |
| « Keep this device »                                   | un `PUT` à la sortie ; l'autre navigateur le reçoit à sa lecture suivante                     |
| retour au premier plan pendant qu'un chart est ouvert  | aucune requête, chart intact ; la lecture part à sa sortie                                    |
| paire retirée d'un côté, modifiée de l'autre           | `409`, puis renvoyée et gardée ; le journal le dit                                            |
| paire retirée d'un côté, intacte de l'autre            | retirée des deux ; le journal le dit                                                          |
| jonction avec une même paire réglée différemment       | la question est posée ; « This device » envoie un seul `PUT`, l'autre navigateur le reçoit    |

**Sur le réseau du navigateur.** `coin=HYPE/USDC` et `coin=xyz:BRENTOIL` partent sans échappement et sont
acceptés. La requête préliminaire est bien retenue : une seule `OPTIONS` pour les sept `PUT` de `ETH` partis du
volet pendant l'épreuve. Elle est retenue **par adresse** : un `DELETE`, qui porte `expectedVersion`, en
demande une de plus.

**Ce qui a été provoqué plutôt que vécu.** Le retour au premier plan : l'événement `visibilitychange` émis dans
la page, l'onglet ne pouvant pas être masqué par l'outil. La jonction qui demande un choix : les marques de
synchronisation du volet remises à zéro dans son stockage, contre le vrai compte.

⚠️ **Non vérifié** :

- le `304` contre le vrai compte : la page reçoit `200` dans les deux cas, et l'outil du volet n'en montre pas
  plus. À lire dans l'onglet Network de `chrome://inspect`, avec le téléphone ;
- **la seconde moitié, sur le téléphone** : le bandeau, le redessin, la requête préliminaire et le `304` dans la
  WebView. Elle demande que le compte joint par le téléphone ait les routes `/charts` ;
- le tirer-pour-rafraîchir n'est pas parti dans le volet, alors qu'il marche dans Chrome. Sans doute le geste
  simulé, trop bref : cause non cherchée.

**Trouvé en chemin, hors de la synchronisation, et non corrigé** :

- **une paire spot n'a aucune bougie.** La carte de `HYPE/USDC` reste vide, sans même le
  « No data » prévu par son gabarit : l'app demande `candleSnapshot` sous
  le nom affiché, et l'API répond `500`. Mesuré à la main : `HYPE/USDC` donne `500`, `@107` donne les bougies.
  `HyperliquidMarketService.resolveToProtocolName` fait cette conversion, mais personne ne l'appelle ;
- **« Object is disposed » dans la console de Chrome**, à chacune des cinq dernières sorties de chart : quelque
  chose fait redessiner `lightweight-charts` après `chart.remove()`. Suspect, non prouvé : `strategySignals.reset()`,
  appelé après `remove()` dans `ngOnDestroy` alors que son commentaire demande l'inverse. Pas reproduit dans le
  volet.

## ⚠️ Ouvert

- **La paire dans la requête est éprouvée côté compte** (étape 4b), avec `HYPE/USDC` et
  `xyz:BRENTOIL`, échappées ou non. Lu dans Angular 21 (`standardEncoding` de `HttpParams`) : il
  échappe la valeur, puis y remet `@`, `:`, `/` et quelques autres, que la RFC 3986 permet dans une
  requête ; `HYPE/USDC` part donc tel quel. Éprouvé à l'étape 5d sur la requête qu'Angular construit
  (`chart-layout-api.service.spec.ts`, `urlWithParams`), et vu sur le réseau du navigateur à
  l'étape 5f. Reste la WebView du téléphone.
- **La taille d'un chart** reste estimée, pas mesurée sur la watchlist réelle du téléphone.
