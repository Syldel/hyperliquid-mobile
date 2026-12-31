# Strategies

## Purpose

Construire une stratégie de trading à partir d'indicateurs et de conditions, la conserver,
la regarder se comporter sur un chart, puis la confier au bot — le tout sans écrire de
code ni de JSON.

Pour la forme des données, voir [rule-model.md](rule-model.md). Pour le rendu sur le
chart, voir [../watchlist/chart-overlays.md](../watchlist/chart-overlays.md).

---

# Le parcours

```
Strategies (bibliothèque)          Watchlist                    Bot Strategies
        │                              │                              │
   créer / éditer                 attacher à un chart          attacher à une paire
        │                              │                              │
   StrategyBuilderModal          StrategyPickerModal          TradingPairModal
        │                              │                              │
        └── bibliothèque locale ───────┴──────────────────────────────┘
                   │                                                  │
          POST /exchanges/strategies/validate            PUT /pairs/:id (à sa version)
                   │                                                  │
              POST /analysis (backtest, tracé)              le bot exécute
```

Une même stratégie sert donc trois usages, et c'est voulu : ce qui est backtesté sur un
chart est **littéralement** ce que le bot exécutera.

---

# Les pièces

## `StrategyDocument` (`models/strategy-document.model.ts`)

Une stratégie telle que la bibliothèque la conserve : `id`, `name`, `block`, horodatages,
et `schemaVersion`.

`block` (schéma 2, depuis le 2026-11-26) est **exactement** la partie exécutable du type
partagé : `IExchangeStrategy` sans son nom, son `shortname` ni ses `settings` — le
comportement de sortie, et pour chaque côté ses signaux avec leur interrupteur, ses latents
et ses protections. Les deux adaptateurs n'emballent que :

- `toAnalysisRequest(document)` — pour un backtest, l'`id` du document servant d'id de
  série de signaux ;
- `toExchangeStrategy(document)` — pour la validation serveur, et sous la même forme que le
  backtest : ce qui est validé et mesuré est littéralement le bloc rangé.

L'arbre de règles, lui, s'édite sous la forme `StrategyRules` que toutes les opérations et
tous les chemins (`rules.long.entry…`) connaissent : `documentRules` la lit dans le bloc
(côtés éteints compris), `withBlockRules` l'y remet en reconduisant interrupteurs, latents et
protections. `activeDocumentRules` ne garde que les côtés allumés : c'est ce que le chart
évalue.

Un document du schéma 1 portait `rules` seules. `migrateStrategyDocument` le lit comme le bloc
sous lequel il était déjà backtesté et posé sur une paire — règles allumées,
`STRATEGY_SIGNAL`, ni latent ni protection —, à la lecture de la bibliothèque comme à
l'import. Lire n'écrit rien : la forme 2 atteint le stockage à la prochaine écriture. Une
entrée sans `block` ni `rules` fait **lever** `load`, sans rien réécrire.

`schemaVersion` sert aussi de marqueur de provenance : une valeur supérieure à
`STRATEGY_DOCUMENT_SCHEMA_VERSION` signale un document écrit par un build plus récent,
donc susceptible de contenir des nœuds que celui-ci ne sait pas interpréter.

## `ADVANCED_RULES_SHORTNAME`

`'advanced-rules'` n'est pas une étiquette décorative : le bot **aiguille dessus**
(`pair.strategy?.shortname` dans `HlTradingEngineService`), et c'est la seule valeur pour
laquelle il exécute réellement `StrategyRules`. Toute autre valeur ferait ignorer l'arbre
en silence — d'où une constante unique, partagée par la validation et par l'écriture d'une
paire.

## `StrategyLibraryService`

La bibliothèque locale : `Preferences` (web : `localStorage`), clé `strategy_library`,
**partitionnée par adresse de wallet**. Changer de wallet change de bibliothèque.

`create`, `save` (upsert), `rename`, `duplicate`, `remove`, `load`, `getById`, et
`importMissing` — ce dernier n'ajoute que les `id` absents, pour qu'une reprise de données
relancée ne remplace pas ce que l'utilisateur a édité entre-temps
(`migrateLegacyWatchlistStrategies`).

`save` ne refuse jamais un brouillon : seule la mise en service exige une validation.

## `StrategyBuilderStore`

Fourni **par la modale** (`providers`), pas en racine : chaque ouverture repart d'un
brouillon propre, et l'arbre récursif y accède par injection plutôt que par une chaîne
d'`input`/`output`.

Il porte le nom, l'arbre, l'historique d'annulation, les `editedPaths` (voir la partition
des anomalies dans [rule-model.md](rule-model.md#anomalies--deux-axes-de-dérive-pas-un-seul))
et `focusedPath` — la navigation dans l'arbre est un état de vue, mais la loger ici évite
une chaîne d'événements à travers un composant récursif.

Deux verdicts distincts, à ne pas confondre :

- `canSave` — le nom est renseigné. C'est tout ce qu'exige un brouillon.
- `canAttach` — aucune anomalie bloquante **et** au moins un côté à évaluer, le tout jugé
  sur les règles **élaguées**. Le verdict serveur reste requis par-dessus.

L'élagage n'est pas un détail : juger l'arbre à l'écran refusait une stratégie longue
parfaitement valide parce qu'un « Add » resté vide traînait du côté short — branche que
l'enregistrement retire, et que le bot ne verrait donc jamais.

`localIssues` est le pendant de `serverIssues` : le verdict de `blockingIssues`, à deux
différences près. Il ne dit rien tant que l'utilisateur n'a pas enregistré (un
groupe vide est l'état de départ normal d'une branche ; l'accuser pendant la construction
rendrait le signalement inaudible au moment où il compte), et il juge les règles élaguées,
c'est-à-dire celles qui viennent d'être écrites. `localIssuePaths` marque les lignes
visées, comme `serverIssuePaths` le fait pour le verdict du bot.

## Composants

| Composant                       | Rôle                                                                        |
| ------------------------------- | --------------------------------------------------------------------------- |
| `StrategyBuilderModalComponent` | la vue d'ensemble et ses fiches ; enregistre puis demande le verdict du bot |
| `StrategySideComponent`         | un côté dans la vue d'ensemble : règles, barres, une ligne par ordre        |
| `OrderEditorComponent`          | la fiche d'un ordre, latent ou protection                                   |
| `RuleTreeComponent`             | l'arbre, récursif                                                           |
| `RuleNodeEditorModalComponent`  | un nœud                                                                     |
| `OperandEditorModalComponent`   | un opérande — **récursif par la pile de modales**                           |
| `StrategyPickerModalComponent`  | choisir dans la bibliothèque (multi pour un chart, simple pour une paire)   |

### Une vue d'ensemble, et une fiche par chose à éditer

Depuis le 2026-12-30. Avant, tout était déplié sur une page : 9 668 px pour une stratégie de dix ordres,
soit 13 écrans d'un téléphone de 360 × 780, dont 70 % pour les cartes des ordres. La même stratégie tient
maintenant en 1 504 px, deux écrans, et la fiche d'un ordre en un écran environ (750 px pour 714 visibles).

- **la vue d'ensemble** montre toute la stratégie : une ligne par branche de règles et par ordre, avec
  sa condition, et les mêmes barres que la carte d'une paire. Rien ne s'y édite sauf l'interrupteur des
  règles d'un côté ;
- **une fiche** s'ouvre au toucher d'une ligne : une branche de règles, un ordre, ou le nom et la
  sortie. La flèche **et le bouton retour du téléphone** ramènent à la vue d'ensemble, là où on l'avait
  laissée. Il n'y a rien à valider sur une fiche : ce qui s'y règle est dans le brouillon, et seul
  « Save » enregistre ;
- **une anomalie** — un champ hors bornes, une somme de plus de 100 %, un refus de l'app ou du bot —
  se lit en haut de la vue d'ensemble et sous la ligne visée, et la toucher ouvre la bonne fiche. Un
  refus du bot sur un ordre s'efface quand on modifie cet ordre ; retirer un ordre efface ceux de toute
  sa liste, dont les rangs ont glissé : ils accuseraient le voisin ;
- **ajouter** un ordre passe par « + Latent », « + TP » et « + SL ». Quand ceux d'une sorte, sans
  condition, prennent déjà 100 %, un cadre gris dit la part prise (« TP 100% ») à la place du bouton.
  Désactivé, ce bouton était à moitié transparent : son vert terni passait pour une mauvaise couleur, et
  rien ne disait pourquoi il ne répondait plus (2026-12-30). Le GDS britannique déconseille d'ailleurs les
  boutons désactivés, peu contrastés et déroutants
  ([Button](https://design-system.service.gov.uk/components/button/)). Pour faire de la place, on ouvre
  un ordre et on baisse sa part ;
- **retirer** une branche ou un ordre demande confirmation : la corbeille d'une fiche est là où se
  trouve « Save » sur la vue d'ensemble.

Pas d'accordéons, la réponse la plus courante à une page trop longue. Le Nielsen Norman Group les
recommande sur mobile, mais relève qu'ils peuvent désorienter, et qu'un contenu long une fois ouvert
oblige à trop défiler pour le refermer et atteindre le reste
([Accordions on Mobile](https://www.nngroup.com/articles/mobile-accordions/)) : c'est le cas d'un ordre ou
d'une branche ici. Le GDS britannique ne les recommande plus pour ses formulaires ;
il conseille de partir d'une chose par page, avec une page à part pour tout relire et corriger
([No more accordions](https://userresearch.blog.gov.uk/2015/08/13/no-more-accordions-how-to-choose-a-form-structure/)).

⚠️ La **condition** d'un latent ou d'une protection se lit sur sa fiche mais ne s'y modifie pas : elle
arrive par l'import d'une stratégie. Un ordre ajouté ici n'en a pas.

L'éditeur d'opérande ouvre la même modale un cran plus bas pour chaque sous-opérande, et
chaque niveau renvoie sa valeur au précédent à la fermeture. Aucun état partagé n'est
nécessaire — contrairement à l'arbre de règles, **un opérande est une valeur, pas un
document en cours d'édition**.

---

# Validation : deux étages

La validation locale est instantanée et sert à guider la saisie. Elle **ne fait pas
autorité** : elle s'appuie sur la copie compilée des catalogues, potentiellement en retard
sur celle que le bot exécute.

`POST /exchanges/strategies/validate` fait autorité. Il répond `200` même pour une
stratégie invalide : le rapport d'anomalies _est_ la réponse attendue, pas une erreur HTTP.

L'ordre du builder est délibéré : **l'enregistrement ne dépend jamais de la validation**
(un brouillon incomplet reste sauvegardable), mais un désaccord du serveur garde la modale
ouverte pour que le rapport soit lu plutôt qu'emporté par la fermeture. Interroger le
serveur sur une stratégie que la validation locale sait déjà incomplète n'apprendrait
rien : il répéterait les mêmes anomalies de structure.

Ce qui vaut pour le verdict du serveur vaut pour celui-ci : **un rapport se lit**. Trois
issues à un enregistrement, et une seule ferme sans rien montrer :

| Situation                           | Ce qui se passe                                                |
| ----------------------------------- | -------------------------------------------------------------- |
| anomalies dont ce build est certain | enregistré, rapport affiché, modale ouverte, bot non interrogé |
| rien à évaluer (aucun côté)         | enregistré, un mot le dit, modale fermée                       |
| rien à redire localement            | le bot tranche ; il ne ferme que s'il valide                   |

La deuxième ligne n'a pas de rapport à lire, seulement un fait à énoncer — retenir
l'utilisateur devant une liste vide n'apporterait rien. La première en a un, et le taire
était le défaut corrigé : la modale se fermait sans un mot sur une stratégie que ce build
savait inexécutable, et sans interroger le bot. Rien ne distinguait « le bot a validé » de
« on n'a même pas demandé ».

Bot injoignable : on avertit et on laisse passer. La stratégie est locale de toute façon,
et bloquer la configuration parce que le service tousse coûterait plus que de laisser le
bot re-valider à l'exécution. La modale des paires suit le même précédent.

---

# Attacher à une paire du bot

Le catalogue déclare, pour la stratégie choisie, des paramètres `rule-builder` dont les
`id` désignent les branches (`ruleBranchesOf`). C'est ce qui décide des branches que le
builder montre pour une paire (aucune pour une stratégie codée), de « Pick from library »
dans `TradingPairModalComponent`, et des signaux que la paire garde — pas un test sur le
`shortname`.

Contrat des types partagés, appliqué à la lettre : un paramètre `rule-builder` alimente
`IExchangeStrategy.rules`, un paramètre `number` / `boolean` / `select` alimente
`settings`.

**La paire conserve un instantané, pas une référence.** `IExchangeStrategy` ne porte pas
d'`id` : une paire ne peut pas se souvenir du document dont elle est issue, et c'est la
bonne sémantique — éditer une stratégie de la bibliothèque ne doit pas changer en silence
ce qu'un bot exécute déjà.

Ce qui est enregistré sur le compte est du métier : `name`, `shortname`, `description`,
`rules`, `settings`. Jamais `StrategyMeta.parameters`, qui décrit un formulaire et y
faisait vieillir une copie du catalogue. `latent` et `protective` font partie de la
stratégie, rangés par côté avec ses signaux et son comportement de sortie : c'est le bloc
qu'on backteste.

**Depuis l'étape 4d (2026-11-27), la paire garde une copie de ce bloc, que seul le builder
édite** (`pairCopy`) : depuis la modale de paire (« Edit strategy ») ou directement depuis
le bouton glissé de la carte. Le builder fait juger au bot la stratégie réelle de la paire
(`pairStrategyOf`) et n'écrit rien dans la bibliothèque. Choisir un document de la
bibliothèque prend son bloc entier, ordres compris, après confirmation si des latents ou
protections de la paire disparaîtraient. Jusqu'à 4d, la règle était inverse — latents et
protections « appartenaient à la paire et étaient reconduits » — et la modale Protective
les éditait à part. Voir [strategy-model.md](strategy-model.md).

En édition, la paire enregistrée est **re-appariée au catalogue par `shortname`**
(`resolveEditedStrategy`) : le schéma du formulaire vient toujours de `/exchanges/meta`,
les valeurs viennent de la paire.

## Une stratégie appartient à un exchange

`ExchangesMetaResponse.strategies` est un `Record<string, StrategyMeta[]>` dont la clé est
l'exchange. L'aplatir revient à proposer les stratégies d'un exchange sur un autre, et le
bot n'en déclarant qu'un, rien ne pouvait le trahir.

`bot-strategies/domain/exchange-catalogue.util.ts` tient désormais la règle seul, pour les
trois usages qui en divergeaient : les options du sélecteur, le verdict
d'exécutabilité, et la ré-association en édition. Il nomme quatre situations plutôt que de
choisir la plus commode — pas d'exchange choisi, catalogue pas encore arrivé, exchange non
déclaré, exchange servi — parce que les deux silences du milieu ne veulent pas dire la
même chose : le premier interdit tout verdict, le second en est un.

Trois conséquences qui se voient à l'écran :

- **le sélecteur ne propose jamais la stratégie d'un autre exchange**, quitte à ne rien
  proposer. Un exchange pour lequel le bot ne déclare rien le dit en toutes lettres, sous
  le champ — un sélecteur vide sans explication serait indiscernable d'un chargement ;
- **changer d'exchange abandonne une stratégie que le nouveau ne propose pas**, avec un
  message. Les règles déjà construites, elles, sont conservées : elles appartiennent à
  l'utilisateur, et `usesRules()` les exclut de l'enregistrement tant qu'aucune stratégie
  ne les réclame ;
- **la paire enregistrée est jugée sur le catalogue de son propre exchange**, pas sur
  celui que le formulaire porte à l'instant — sinon changer d'exchange produirait une
  accusation fausse.

La comparaison passe par le `routingKey` du moteur (`toLowerCase().trim()`) des deux
côtés. Quand ce n'était pas le cas, une paire que le bot exécutait grâce à sa tolérance de
casse était jugée saine **et** laissait le sélecteur vide, sans bannière pour l'expliquer :
un trou muet, et le seul de la série qui était déjà atteignable avec un seul exchange.

---

# Limites connues

**Une stratégie supprimée ne se récupère pas dans l'app.** La bibliothèque est sur le compte depuis l'étape
5c : elle survit au changement d'appareil, et une suppression gagne tous les appareils. Le compte en garde une
trace 90 jours, qu'aucun écran ne sait relire. La suppression se confirme depuis le 2026-12-06, et l'export
JSON par le presse-papier (`domain/strategy-transfer.util.ts`) reste la sauvegarde. Une paire du bot garde sa
copie, donc le bot continue de tourner. Voir
[strategy-model.md](strategy-model.md#modifier-et-supprimer-sans-perte-depuis-le-2026-12-06).

**La carte d'une paire dit ce qui est allumé, sans l'ouvrir.** Depuis le 2026-12-30, un bloc par côté :
ses règles, puis une barre par sorte d'ordre — latents, TP, SL — avec un segment par ordre
(`bot-strategies/domain/side-overview.util.ts`, `OrderShareBarComponent`). Avant, des pastilles
donnaient chaque ordre sans leur somme : savoir ce qui couvre la position demandait de l'additionner.

- la **couleur** dit la nature : vert pour un long et un TP, rouge pour un short et un SL, comme dans
  le reste de l'app ; les latents, qui ne sont ni l'un ni l'autre, prennent la couleur principale ;
- un segment **plein** est toujours posé, un segment **hachuré** attend sa condition. Le texte le
  redit (« 50% + 50% if ») : le dessin seul ne dirait rien à qui ne distingue pas les hachures, ni à
  un lecteur d'écran, pour qui la barre est masquée ;
- un ordre **éteint** n'a pas de segment, il est compté (« · 1 off »), et les règles s'écrivent
  « Rules on » ou « Rules off » ;
- au-delà de 100 %, la barre s'étend au total et un **trait** marque les 100 %.

**Dans le builder, la limite de 100 % ne porte que sur les ordres sans condition** : les protections
depuis le 2026-12-28, les latents d'un côté depuis le 2026-12-30 (types partagés 0.61.0). Ceux-là sont
tous posés ensemble : au-delà de 100 %, l'enregistrement est refusé. Avec des conditions, un total plus
haut est seulement **dit** : l'app ne sait pas si elles peuvent être vraies en même temps. Si elles le
sont, le bot sert les ordres dans l'ordre de la liste, jusqu'à 100 % : le dernier servi prend ce qui
reste, les suivants ne sont pas posés tant qu'il ne reste rien. Avant, tout s'additionnait, et le
builder refusait une stratégie que le bot accepte. Le calcul, commun aux deux listes :
`orderEntryShares` (`bot-strategies/domain/order-entry-shares.util.ts`) ; la règle du bot pour les
latents : `nest-trading-bot/docs/known-gaps.md`, « Deux latents de 100 % d'un même côté ».

**Une paire que le bot n'exécute pas se signale, elle ne se répare pas toute seule.**
Deux cas mènent au même résultat — pas de `shortname` du tout (paire héritée), ou un
`shortname` absent du catalogue servi (stratégie retirée côté bot). Dans les deux cas le
moteur n'a aucune branche sur quoi aiguiller et écarte la paire de chaque cycle.

`bot-strategies/domain/pair-strategy-status.util.ts` tranche, et son quatrième état est le
plus important : `unverified`. « Pas de `shortname` » se décide sans catalogue et pour
toujours ; « `shortname` inconnu » exige le catalogue chargé ; tant qu'il n'a pas répondu,
**rien n'est accusé** — une coupure du bot n'allume pas la liste en rouge.

Le signalement est délibérément voyant (liste et formulaire), parce que le défaut était
invisible : deux paires `enabled: true` sur BTC et XRP affichées comme les autres, et
muettes aussi côté bot, dont la chaîne d'aiguillage sortait sans `return` ni log. Toucher
le signalement ouvre le formulaire sur le sélecteur ; **le choix reste à l'utilisateur** —
désactiver la paire d'office serait intrusif, et inutile puisqu'elle ne fait déjà rien.

Une stratégie que le bot offre, mais dont il **refuse le contenu**, se corrige ailleurs : toucher
le signalement ouvre alors le builder sur la copie de la paire, où vivent règles, latents et
protections. La phrase nomme les protections quand elles sont seules en cause, la stratégie sinon
(`refusedPart`). Jusqu'au 2026-12-28, une seule protection refusée suffisait à faire écrire « fix
its protections » sous une règle fautive, et des règles refusées seules ouvraient la fiche de la
paire avec « pick a strategy the bot offers ».

**Un exchange que le bot ne déclare plus emporte toutes ses paires.** Le statut vaut alors
`unknown-shortname` — la paire ne tourne pas, la liste la signale — mais la modale dit le
vrai motif plutôt que d'accuser la stratégie : c'est l'exchange entier qui n'est plus
servi, et aucune stratégie ne peut être choisie à la place. Voir
[une stratégie appartient à un exchange](#une-stratégie-appartient-à-un-exchange).
