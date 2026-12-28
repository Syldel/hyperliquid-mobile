# Rule Model

## Purpose

Une stratégie « advanced-rules » est un **arbre de conditions**, pas un jeu de réglages.
Le type est défini dans `trading-shared-types` et n'est jamais converti en route : le même
objet est édité ici, validé par le bot, backtesté par `POST /analysis` et exécuté en
production. Les adaptateurs de `models/strategy-document.model.ts` emballent, ils ne
transforment pas.

Ce document décrit la forme de cet arbre et les outils qui l'accompagnent dans
`features/secure/strategies/domain/`. Pour le parcours utilisateur, voir
[overview.md](overview.md).

---

# Quatre branches indépendantes

```
rules
├── long
│   ├── entry   (obligatoire dès que `long` existe)
│   └── exit    (optionnelle)
└── short
    ├── entry   (obligatoire dès que `short` existe)
    └── exit    (optionnelle)
```

Chaque branche est un `LogicalGroup` autonome. **Rien n'oblige à définir les deux côtés** :
une stratégie purement longue ne porte pas de `short`, et c'est un cas normal, pas un
brouillon. C'est une source de confusion récurrente à la lecture d'un chart — sélectionner
une stratégie ne signifie pas qu'un comportement short a été défini.

`SideRules` impose `entry` : ouvrir `exit` en premier crée donc les deux d'un coup, avec
une `entry` vide. Cette entrée vide est structurellement valide ; seule la validation la
signale. `pruneEmptyRuleBranches` nettoie à l'enregistrement, mais conserve une `entry`
vide si `exit` a du contenu — sans quoi la branche voulue disparaîtrait avec elle.

## Une sortie absente n'est pas « jamais »

Sans `exit`, le moteur du bot **ressort dès que l'entrée cesse d'être vraie** :
`isExit = config.exit ? … : !isEntry` (`StrategyEngineService.executeAdvancedRules`,
nest-trading-bot), en backtest comme en live.

- Sur une condition d'état — `close > EMA(50)` —, c'est cohérent : la position est tenue
  tant que la condition l'est.
- Sur un événement qui ne dure qu'une bougie — `close crosses above EMA(50)` —, chaque
  trade est refermé **à la bougie suivante**.

Choix confirmé le 2026-09-17 : garder ce comportement et le dire. Le builder l'annonce sous
la branche de sortie (sous l'entrée si la stratégie ne propose pas de sortie), dès que
l'entrée porte une condition et la sortie aucune — `implicitExitBranchIds`,
`domain/strategy-summary.util.ts`. Une sortie créée mais vide compte comme absente, puisque
l'enregistrement la retire.

⚠️ Rien du catalogue ne sert ce comportement : c'est une décision du moteur, écrite à la
main dans la note. Si le moteur change, la note ment — la relire en même temps.

Les identifiants de branche (`long.entry`, `short.exit`) ne sont pas inventés ici : ce
sont les `id` des paramètres `rule-builder` que le catalogue déclare pour la stratégie
(`ruleBranchesOf`). `DEFAULT_STRATEGY_BRANCHES` n'est qu'un défaut pour la bibliothèque
locale ; l'éditeur reçoit les branches en entrée, ce qui lui permet d'afficher celles
qu'une stratégie particulière expose.

---

# Nœuds et opérandes

Deux unions fermées, toutes deux dans le paquet partagé.

**`RuleNode`** — ce qu'une branche évalue :

| Type         | Porte                                           |
| ------------ | ----------------------------------------------- |
| `logical`    | `operator` (AND/OR) + `conditions[]` + `label?` |
| `comparison` | `left`, `operator`, `right`                     |
| `cross`      | `left`, `direction`, `right`                    |
| `trend`      | `target`, `direction`, `period`, `mode`         |
| `not`        | `condition`                                     |
| `constant`   | `value`                                         |

`label` est le nom facultatif d'un groupe (types partagés 0.53.0), posé dans l'éditeur du groupe. Il ne change rien
à ce que la règle décide : l'écran du backtest s'en sert pour dire « Breakout » au lieu de « Branch 2 », pour une branche
du `OR` de tête d'une règle d'entrée (`entryBranchNames`). Il se relit dans la stratégie envoyée avec la requête, jamais
dans la bibliothèque. Vidé, le champ disparaît (`withGroupLabel`) ; la validation partagée refuse un nom vide, non
nettoyé, de plus de 32 caractères, sur deux lignes, ou porté deux fois dans un même groupe. Une condition seule n'a pas de
nom : on la nomme en la mettant dans un groupe d'une condition.

**`Operand`** — ce qu'une condition compare :

| Type        | Porte                                          | Composé |
| ----------- | ---------------------------------------------- | ------- |
| `price`     | `field`, `offset?`                             | non     |
| `number`    | `value`                                        | non     |
| `indicator` | `name`, ses paramètres, `subField?`, `offset?` | non     |
| `arith`     | `operator`, `left`, `right`                    | oui     |
| `transform` | `kind`, `period?`, `source`, `offset?`         | oui     |
| `fn`        | `kind`, `args[]`                               | oui     |

Les trois types composés contiennent d'autres opérandes, sans limite de forme mais avec
une limite de profondeur : la validation partagée rejette au-delà de 6
(`*_TOO_DEEP`). L'éditeur cesse de les proposer à partir de **5**
(`MAX_OPERAND_NESTING`), pour ne pas laisser construire ce que le serveur refusera. C'est
un garde-fou d'ergonomie, pas de sûreté — la validation reste seule juge, et un type
inconnu de ce build n'est jamais filtré au hasard.

Les paramètres d'un indicateur sont **écrits explicitement** dans l'opérande, même laissés
à leur valeur par défaut. Une stratégie doit continuer à calculer la même chose si les
défauts du bot changent.

Une **période** est un nombre entier de bougies, au moins égal au `min` que le bot sert avec
le paramètre (`integer`, types partagés 0.60.0) : 1, ou 2 pour `hma`, `chop` et `bbp`. Le
bot refuse toute la paire sinon, parce que le calcul rend alors une valeur fausse sans le
dire. L'éditeur d'opérande applique ces bornes à la saisie (`indicatorParameterError`) : la
raison s'affiche sous le champ, et « Done » attend une valeur possible. La valeur tapée reste
dans le champ. Garder la précédente en silence confirmerait autre chose que ce qu'on lit.

Un paramètre se range **à côté** de `name`, jamais dans un objet `params`. Cette faute, dans
un JSON écrit hors de l'app, a fait trader une EMA 9 à la place d'une EMA 21 le 2026-12-24
(`nest-trading-bot/docs/hyperliquid/live-check.md`, quatrième essai). Le bot la refuse
désormais (`UNKNOWN_FIELD`), et l'import JSON aussi, comme un paramètre oublié : voir
[la roadmap](../roadmap.md#vérifié-avant-dentrer-depuis-le-2026-12-28).

⚠️ L'éditeur d'opérande **ne montre pas** un champ que le catalogue ne déclare pas, et le
conserve. Rouvrir une telle condition montre une période vide ; la remplir et confirmer laisse
`params` dans l'opérande, donc le refus aussi (constaté à l'écran le 2026-12-28). Pour s'en
défaire : choisir un autre indicateur, revenir au premier, puis ressaisir ses réglages. Ou
corriger le JSON et le réimporter.

`offset` ne change pas la série calculée, seulement la position lue dedans. C'est pourquoi
il est exclu des clés (`buildOperandKey`, `expressionId`) et retiré avant de tracer une
expression.

---

# Adressage par chemin

`rules.long.entry.conditions[0].left`

Exactement la forme produite par `collectStrategyRulesIssues` côté partagé. Le vocabulaire
est unique et délibéré : une anomalie de validation et une opération d'édition désignent le
même sous-arbre avec la même chaîne, sans traduction. C'est ce qui rend possible le blocage
adressé par chemin décrit plus bas.

`strategy-path.util.ts` fournit `parseStrategyPath`, `formatStrategyPath`, `childPath`,
`parentPath` et `isPathInside`. Aucune de ces fonctions ne lève : ces chemins viennent
d'une réponse serveur ou d'un document stocké, donc de données non typées — un chemin
illisible s'ignore, il ne fait pas tomber l'éditeur.

`isPathInside` compare **segment par segment**, jamais par préfixe de chaîne :
`rules.long.entry` n'est pas un ancêtre de `rules.long.entryX`.

## Chemins venus du serveur

`POST /exchanges/strategies/validate` valide une `IExchangeStrategy` entière et situe donc
ses anomalies depuis cette racine. Depuis trading-shared-types 0.36.0, les règles d'un côté
sont ses `signals` : `strategy.long.signals.entry…`. La validation partagée appelée
localement ne reçoit que l'arbre et part de `rules`. `toLocalIssuePath` ramène les deux au
même vocabulaire (`strategy.long.signals.` devient `rules.long.`), et rend `null` pour ce
qui ne désigne rien dans l'arbre (`settings.…`, `strategy.long.protective[0]…`,
`expressions[0].operand`) — un cas normal, pas une erreur.

Traduire le chemin ne suffit pas à montrer le nœud : une anomalie vise souvent un
**opérande** (`…conditions[0].left`), que l'arbre ne sait pas rendre seul. `locateIssue`
remonte jusqu'au premier groupe logique et renvoie deux chemins — le groupe à ouvrir, et
la condition à signaler. Il rend `null` si le chemin ne correspond plus à l'arbre courant,
plutôt que de désigner un voisin au hasard.

---

# Opérations immuables

`strategy-tree.ops.ts` — `getAtPath`, `replaceAtPath`, `removeAtPath`, `appendCondition`,
`pruneEmptyRuleBranches`.

Toutes rendent un nouvel arbre et **garantissent le verbatim** : ce qui n'est pas touché
est conservé à l'identique, y compris les clés que ce build ne connaît pas. Un document
écrit par une version plus récente traverse donc l'éditeur sans perdre ce qu'il porte.

Corollaire respecté partout : une écriture sans effet renvoie la **même référence**, de
haut en bas. Sans cette propagation, une opération neutre créerait un nouvel objet, ferait
croire à un changement, et pousserait une entrée inutile dans l'historique d'annulation.

---

# Anomalies : deux axes de dérive, pas un seul

`strategy-issues.util.ts` est le fichier à lire avant de toucher à la validation.

**Axe client ↔ serveur** — traité par le paquet partagé. Un nom d'indicateur ou un `kind`
de transformation inconnu localement peut simplement être plus récent côté bot.
`CATALOG_DEPENDENT_ISSUE_CODES` / `isCatalogDependentIssue` marquent ces anomalies : le
client ne tranche pas, il laisse le verdict au serveur.

**Axe document ↔ client** — propre au mobile, parce que le mobile est le seul à _ouvrir_
des documents. Une stratégie écrite par un build plus récent peut contenir un type de nœud
ou une valeur d'énumération absente des unions compilées ici. La justification donnée aux
codes de structure (« les unions ne peuvent pas diverger sans rebuild des deux côtés ») est
exacte sur le premier axe et ne s'applique pas au second.

Appliquée à la lettre, la règle « tout code de structure bloque » rendrait toute stratégie
issue d'un build plus récent définitivement inéditable — pas même renommable. D'où la
distinction, sur les seuls codes de structure :

- **valeur non reconnue** (`UNKNOWN_NODE_TYPE`, `UNKNOWN_*_OPERATOR`…) : verdict laissé au
  serveur **si** l'anomalie tombe hors de ce que ce build vient d'éditer ;
- **valeur malformée** (`INVALID_TREND_PERIOD`, `INVALID_INDICATOR_PARAM`,
  `INVALID_FIELD_VALUE`, `EMPTY_LOGICAL_CONDITIONS`, `*_TOO_DEEP`, `MISSING_*`…) : toujours
  bloquant, aucune version future ne rendra un offset négatif valide.

`UNKNOWN_FIELD` relève du premier axe : un champ que ce build ne connaît pas a pu être ajouté
au contrat depuis. Il ne bloque donc jamais ici, même dans ce qu'on vient d'éditer ; le bot
le refuse, et l'éditeur marque alors la condition qui le porte.

Une anomalie « valeur non reconnue » **dans** un sous-arbre que l'utilisateur vient de
toucher bloque, elle : ce n'est plus un héritage, c'est un bug d'ici. D'où le suivi des
`editedPaths` dans le store, et `partitionStrategyIssues(issues, editedPaths)`.

`isLocallyExecutable(rules)` résume le tout pour les appelants qui veulent juste savoir
s'ils peuvent envoyer la stratégie au bot.

## Le verdict du serveur réfute une hypothèse

Différer, c'est faire une hypothèse : « ce build est peut-être plus vieux que le bot ».
Le verdict la met à l'épreuve. Si le serveur signale **le même code au même chemin**,
l'hypothèse tombe : ce n'est pas un écart de version, c'est une valeur fausse, et
continuer à l'annoncer comme « écrite par une version plus récente » contredirait le
message que le bot vient de renvoyer. `withoutServerVerdict` écarte ces anomalies-là.

Ce qui ne change pas : **ce que l'éditeur sait rendre**. Un type de nœud inconnu reste
inconnu, donc en lecture seule, que le bot l'ait confirmé ou non — la lecture seule est
une constatation de capacité, pas une hypothèse. Seule l'explication change : la puce
passe de « newer version » à « rejected ».

`unrecognisedNodeIssues` sert l'autre moitié de la distinction : seuls les codes de
_valeur non reconnue_ rendent un nœud illisible. Un indicateur inconnu laisse une
condition parfaitement éditable, et l'annoncer en lecture seule était faux.

---

# Affichage d'un arbre

`strategy-format.util.ts` rend un nœud ou un opérande en une ligne :
`zscore(EMA(9), 200) > 2`, `close < max(EMA(9), SMA(20))`.

Les symboles compacts (`≥`, `×`, `↗`) sont des `Record` exhaustifs : ajouter une valeur à
une énumération partagée casse la compilation ici plutôt que d'afficher un trou. Pour les
libellés en revanche, le rendu préfère **la grammaire servie par le serveur**, et ne
retombe sur un mot local que si elle manque.

Un nœud que ce build ne sait pas interpréter s'affiche `Unsupported` et passe en lecture
seule — jamais bloquant, jamais effacé.
