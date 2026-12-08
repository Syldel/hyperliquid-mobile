# Project Ecosystem

## Purpose

Ce projet (`hyperliquid-mobile`) ne fonctionne pas seul. Il est le frontend d'un ensemble
de services maison, développés et maintenus par la même personne, chacun avec une
responsabilité isolée.

Cette carte sert à éviter deux erreurs fréquentes pour un agent IA :

- supposer qu'une fonctionnalité doit être développée ici alors qu'elle appartient à un
  autre dépôt ;
- supposer qu'un dépôt tiers (dépendance npm classique, package public) est la source de
  vérité alors que c'est un projet maison sur lequel on a la main.

Une troisième, propre au frontend, est traitée plus bas :
[le catalogue vient du serveur](#le-catalogue-vient-du-serveur), jamais du paquet compilé.

---

# Ce que fait cette application

Elle **affiche et configure**. Elle ne calcule ni indicateur, ni signal, ni backtest :
tout cela est demandé au bot et rendu tel quel. Quand un écran a besoin d'une valeur
dérivée, le réflexe est de vérifier si une route existe avant d'écrire le calcul ici.

Ce qui lui appartient en propre :

- la construction d'une stratégie (rule-builder) et sa **bibliothèque locale** ;
- l'attachement de stratégies et d'indicateurs à un chart, et leur rendu ;
- la configuration des paires du bot, envoyée au service utilisateur ;
- la session, le stockage local, la configuration des URL de services.

---

# Backend services

## [nest-trading-bot](https://github.com/Syldel/nest-trading-bot)

Le moteur de stratégies. Sert le catalogue (`GET /exchanges/meta`), l'analyse et le
backtest (`POST /analysis`), et la validation d'une stratégie
(`POST /exchanges/strategies/validate`). Il exécute les paires configurées ici.

Ses `docs/` font autorité sur les contrats. En particulier
[`docs/trading/mobile-app-integration.md`](https://github.com/Syldel/nest-trading-bot/blob/main/docs/trading/mobile-app-integration.md)
décrit ce que le mobile a le droit de supposer — le lire avant de toucher à un contrat
d'API plutôt que de déduire la règle depuis le code d'ici.

Les routes consommées ici ne sont pas protégées : en développement, il suffit que le bot
tourne et que l'origine de l'app figure dans son `ALLOWED_ORIGINS`.

## [nest-mongo-user](https://github.com/Syldel/nest-mongo-user)

Utilisateurs, clés privées, et la configuration de trading de chaque compte. L'app lit
`GET /auth/me`, où les paires restent assemblées dans `tradingSettings` comme avant.

**Depuis l'étape 5a (2026-12-01), les paires vivent dans une collection `pairs`**, écrites
une par une avec la version attendue : `GET`/`POST /pairs`, `PUT`/`DELETE /pairs/:id`, et
l'interrupteur d'un exchange par `PATCH /exchanges/:exchange`. `PATCH /auth/strategy`, qui
réécrivait tout `tradingSettings` d'un bloc, répond `410 Gone`. Le contrat vit dans
`trading-shared-types` (`exchange-pairs.ts`), dont `nest-mongo-user` dépend désormais — pour
le contrat du compte seulement, et un test l'y tient (`shared-types-imports.spec.ts`). Voir
[strategy-model.md](strategies/strategy-model.md#les-paires-dans-leur-propre-collection).

**Depuis l'étape 5b (2026-12-01), la bibliothèque des stratégies y a son module**, `strategies`,
dans **sa propre base** (`STRATEGIES_DATABASE`, mêmes identifiants que `MONGO_URI`) :
`GET /strategies`, `PUT`/`DELETE /strategies/:id`, la version attendue et le `409` comme pour
les paires. Une suppression laisse une trace que MongoDB purge au bout de 90 jours. Voir
[strategy-model.md](strategies/strategy-model.md#un-module-organisé-comme-un-service-à-venir).

**Depuis l'étape 5c1 (2026-12-01), l'app la synchronise** (`StrategyLibrarySyncService`) : la
bibliothèque reste locale d'abord, chaque document garde la version du compte sur laquelle il
repose, et ce qui attend part quand un jeton est là. Un conflit garde la version du compte sous
l'`id` et celle de l'appareil en copie « (conflict …) ». Voir
[strategy-model.md](strategies/strategy-model.md#la-synchronisation-telle-que-5c1-la-faite).

**Depuis l'étape 5c2 (2026-12-01), une paire dit d'où vient sa stratégie** : sa `provenance`
(`strategyId`, `version`, `name`, trading-shared-types 0.43.0) nomme le document de la
bibliothèque et la version du compte qu'on lui a appliqués. `GET /pairs` la rend ;
`tradingSettings`, donc le bot, jamais (`exchangePairOf`). Une écriture sans elle délie la paire.
Voir [strategy-model.md](strategies/strategy-model.md#la-provenance-telle-que-5c2-la-faite).

**Depuis l'étape 5d (2026-12-01), `/auth/me` rend les droits du compte** (`permissions`,
`AccountProfile`, trading-shared-types 0.44.0), jamais ses rôles, que seul le script `set:roles`
écrit. Ils disent quel geste offrir ; la route qui exige un droit le relit en base. Voir
[strategy-model.md](strategies/strategy-model.md#les-droits-tels-que-5d-les-a-faits).

**Depuis l'étape 5e1 (2026-12-02), `nest-mongo-user` sert la marketplace** : `GET /marketplace`
(tout compte connecté), `POST /marketplace` (`strategy:publish`) et `DELETE /marketplace/:publishedId`
(`strategy:unpublish`), sur trading-shared-types 0.45.0. Le compte publie la version qu'il range d'un
document de la bibliothèque, jamais un contenu envoyé ; l'app n'en a encore aucun écran. Voir
[strategy-model.md](strategies/strategy-model.md#la-marketplace-telle-que-5e1-la-faite).
Depuis 0.47.0 (2026-12-03), **importer est aussi une route du compte**,
`POST /marketplace/:publishedId/import` : le compte copie la version publiée dans la
bibliothèque de l'importateur et pose lui-même l'origine (`forkedFrom`), qu'aucun `PUT` ne pose
jamais. Voir [strategy-model.md](strategies/strategy-model.md#limport-par-le-compte-depuis-0470).

C'est **le seul service qui exige une authentification**. Une paire du bot n'existe que
parce qu'elle a été écrite là.

⚠️ « Le seul service qui exige une authentification » ne veut pas dire « le seul qui reçoit
le jeton » : le gateway le vérifie aussi. Qui le reçoit, et pourquoi : voir plus bas.

**C'est aussi le seul service qui ait une base de données, et le développement n'écrit plus
dans celle de la production** (depuis le 2026-11-27). La production vit dans la base `test`
du cluster Atlas — son `MONGO_URI` n'en nomme aucune, et le pilote ouvre alors `test` — jusqu'à
sa copie vers `nest-mongo-user` (`nest-mongo-user/docs/deploy-2026-12.md`, pas encore faite) ; le
développement dans `nest-mongo-user-dev`, par un utilisateur Atlas qui n'a de droits que sur
elle (vérifié : lire `test` lui est refusé). Jusque-là, le `.env` de développement visait la
production, et les tests e2e y créaient et supprimaient des comptes. Le service refuse
désormais, au démarrage, une base qui n'est pas la sienne ou une adresse qui n'en nomme aucune
(`database-target.ts`), et nomme celle qu'il ouvre. Détails et commande pour viser la production exprès : README de
`nest-mongo-user`, « Which database ».

⚠️ Isoler la base n'isole pas l'exchange : la copie de développement du compte garde sa clé
d'agent, et un gateway local signe toujours de vrais ordres Hyperliquid.

## [nest-hyperliquid-gateway](https://github.com/Syldel/nest-hyperliquid-gateway)

Le gateway Hyperliquid interne, pour ce qui engage un compte (statut d'ordre, actions
signées). À distinguer de l'API publique Hyperliquid (`https://api.hyperliquid.xyz/info`),
interrogée directement pour les bougies, les marchés et l'information de marché.

Il **vérifie le JWT du wallet** : `UserAuthGuard` porte sur ses contrôleurs d'ordres, de
trade, d'info et de fills, et valide la signature avec le même `JWT_USER_SECRET` que
`nest-mongo-user`. C'est donc, avec ce dernier, l'un des deux seuls destinataires légitimes
du jeton.

---

# L'agent qui signe, et son expiration

Les ordres sont signés par un agent (« API wallet » Hyperliquid) dont la clé ne quitte jamais les
services. L'app n'en voit que les données publiques, dans `ExternalUser.agent` (`/auth/me`,
types partagés ≥ 0.34.0) : adresse, nom, `validUntil`, **déclarés** par `set-agent-key`
(`nest-mongo-user/docs/agent-key.md`), pas lus chez Hyperliquid.

- `AgentStatusService` les lit à chaque wallet qui devient connecté (connexion, restauration,
  changement de wallet), **pas** au retour au premier plan (décision du 2026-11-05 : la date ne
  change que par `set-agent-key`). Le palier se recalcule sans réseau, chaque minute et au
  retour au premier plan ;
- paliers (`agent-expiry.util.ts`) : orange à 14 jours, rouge à 3, rouge aussi expiré ou
  **inconnu** — le gateway refuse alors de signer (HTTP 412). Une lecture échouée s'affiche
  « unavailable », jamais « ok » ;
- où : la page Profile (date écrite comme la page API de Hyperliquid, `04/05/2027 13:00:28`),
  `Agent · 42 d` en pied de menu, et une ligne `app-agent-expiry-notice` dans les vues qui
  signent — formulaire d'ordre, détail d'ordre, Bot Strategies et sa modale de paire. Dans le
  flux et non en bandeau fixe : ces vues s'ouvrent souvent en modale, au-dessus du shell, et un
  bandeau fixe aurait pu masquer un bouton d'envoi.

Vérifié le 2026-11-05 à 360 px, en clair et en sombre, contre un double local de `/auth/me`
(forme copiée de nest-mongo-user) : contrastes calculés de 5,24:1 à 8,68:1. ⚠️ Pas encore vu
contre le vrai service, ni l'état « unavailable » dans le navigateur (couvert par les tests).

# Le modèle de session : une adresse mémorisée, un jeton optionnel

C'est un choix d'architecture, pas un état de fait provisoire, et il explique plusieurs
choses qui surprennent à la lecture du code.

**On se connecte une fois**, pour créer l'entrée et mémoriser l'adresse du wallet.
Ensuite, l'essentiel de ce que l'app donne à voir — l'évolution d'une position, les
bougies, les marchés — passe par l'**API publique Hyperliquid**, qui ne demande rien. Le
login ne revient donc que devant une route qui exige vraiment une authentification.

Le code dit exactement cela :

|                         |                                                                            |
| ----------------------- | -------------------------------------------------------------------------- |
| `/secure` est gardé par | **`WalletGuard`** — il exige `currentAddress()`, une adresse **mémorisée** |
| `AuthGuard` exige       | `isLoggedIn()`, donc un jeton valide…                                      |
| …et garde               | **rien**. Il n'est importé par aucun fichier (vérifié le 2026-09-29)       |

**Conséquence, et elle est délibérée : un 401 ne déconnecte pas.** L'intercepteur le
journalise et le relaie à l'appelant, sans toucher à la session. Déconnecter éjecterait
l'utilisateur d'écrans qui n'avaient pas besoin de lui. Les lignes commentées dans
`auth.interceptor.ts` sont ce choix, pas un chantier inachevé — et
`auth.interceptor.spec.ts` le **fige** : réactiver la déconnexion fait rougir la suite.

⚠️ Ne pas câbler `AuthGuard` sur `/secure` en croyant réparer un oubli. Ce serait
remplacer cette architecture par une autre.

**Changer de wallet n'est pas se déconnecter** (depuis le 2026-11-03). Le menu propose les
deux, parce que le modèle les distingue :

| Geste             | Méthode        | L'adresse courante | Le jeton du wallet                          |
| ----------------- | -------------- | ------------------ | ------------------------------------------- |
| « Switch wallet » | `switchWallet` | oubliée            | **gardé** : rouvrir le wallet suffit        |
| « Sign out »      | `signOut`      | oubliée            | **supprimé**, de la mémoire et du trousseau |

L'unique « Logout » d'avant faisait le premier sous le nom du second : un jeton valide restait
sur le téléphone jusqu'à une heure. Un wallet déconnecté reste dans la liste ; rouvert, il se
consulte sans jeton, et `isLoggedIn()` exige désormais qu'un jeton existe, pas seulement que la
charge mémorisée ne soit pas expirée.

## À qui le jeton a le droit d'être montré

**Deux services le valident, et l'intercepteur ne le joint qu'à eux :**

| Service                    | Reçoit le jeton | Pourquoi                                                                                           |
| -------------------------- | --------------- | -------------------------------------------------------------------------------------------------- |
| `nest-mongo-user`          | **oui**         | il l'émet, et il le vérifie sur `/auth/me`, `/pairs`, `/exchanges` et `/strategies`                |
| `nest-hyperliquid-gateway` | **oui**         | `UserAuthGuard` sur ses contrôleurs d'ordres, de trade, d'info et de fills, même `JWT_USER_SECRET` |
| `nest-trading-bot`         | non             | aucun garde sur les routes consommées ici                                                          |
| `api.hyperliquid.xyz`      | **non**         | un tiers                                                                                           |

Jusqu'au 2026-09-29, il partait vers **les quatre** : le seul filtre était « l'URL ne finit
pas par `/login` », sans aucune notion de destinataire. Le JWT du wallet était donc transmis
à `api.hyperliquid.xyz` à chaque bougie et chaque appel de marché — un jeton remis à un
tiers est un jeton qu'on ne contrôle plus, il vit désormais dans ses journaux.

⚠️ Le réflexe naïf — « restreindre au service utilisateur » — **aurait cassé le trading**,
le gateway validant le même jeton. C'est la lecture de `user-auth.guard.ts` dans son dépôt
qui l'a évité, pas le raisonnement.

Vérifié à l'exécution le 2026-09-29, en observant les en-têtes réellement émis :
`localhost:3010` les reçoit, `localhost:3001` et `api.hyperliquid.xyz` ne les reçoivent
plus. Le gateway n'a pas été sollicité — ses seuls appelants sont le formulaire d'ordre et
le détail d'un ordre — et reste couvert par `auth.interceptor.spec.ts`, dont une mutation
retirant le gateway de la liste fait rougir la suite.

### Comment le destinataire est reconnu : il ne l'est pas

**L'intercepteur ne devine plus.** Une requête **réclame** le jeton, ou ne le reçoit pas :

```ts
this.http.get<ExternalUser>(`${this.config.userServiceUrl}/auth/me`, withWalletToken());
```

Le drapeau par défaut vaut `false`. Rien dans la forme d'une URL n'accorde quoi que ce soit.

C'est la deuxième correction du même jour, et elle remplace la première. La version
intermédiaire comparait l'URL aux bases configurées, puis retenait le service dont la base
correspondait le plus longuement. Elle marchait — mais elle **devinait**, et chaque
topologie de production était une devinette de plus : un service à la racine d'un hôte et
un autre sous un chemin du même hôte, deux services sur la même base, l'API publique
relayée pour contourner le CORS. Trois cas plausibles lui échappaient encore, trouvés en
les cherchant. Rien n'aurait signalé le quatrième.

**Le mode de défaillance était le mauvais**, et c'est le vrai motif du changement : un
appel ajouté demain vers un hôte mal deviné aurait emporté le jeton **en silence**.
Désormais un appel qui oublie de le réclamer prend un `401` — bruyant, immédiat, diagnostiqué
en une minute. On échange une fuite invisible contre une panne visible.

Ce que ça a coûté : quatre sites d'appel à annoter, et la disparition de toute la
comparaison d'URL.

### Ce qui garde la liste

Le seul risque introduit par l'opt-in est qu'on recopie l'appel là où il ne faut pas — et
celui-là se voit dans un diff. `wallet-token-callers.spec.ts` le prend de toute façon, dans
les deux sens :

- **aucun autre fichier** que `user.service.ts` et `hyperliquid-gateway.service.ts` n'a le
  droit de nommer `withWalletToken` ;
- et ces deux-là doivent continuer à le faire — un service qui cesserait de s'authentifier
  prendrait sinon un `401` en production plutôt qu'un test rouge.

Éprouvé par mutation le 2026-09-29 : faire réclamer le jeton par le bot, le faire cesser de
l'être par l'un des deux, ou basculer le drapeau à `true` par défaut, font rougir la suite.

---

# Shared type libraries

## [trading-shared-types](https://github.com/Syldel/trading-shared-types)

Modèles génériques du bot : l'AST des stratégies (`RuleNode`, `Operand`), les contrats
d'API (`AnalysisRequest`, `ExchangesMetaResponse`), la validation partagée
(`collectStrategyRulesIssues`), les registres d'indicateurs et de transformations.

Épinglé par **tag git** dans `package.json`
(`github:Syldel/trading-shared-types#vX.Y.Z`). Faire évoluer ce tag est une décision de
l'utilisateur : il lance `npm version` dans l'autre dépôt lui-même, et on ne touche
jamais à `package.json("version")` à la main.

Trois consommateurs depuis le 2026-12-01 : le bot, l'app, et `nest-mongo-user`, ce dernier
pour le contrat du compte seulement (les paires, puis la bibliothèque).

⚠️ **Une installation depuis un tag dépend du script `prepare`**, qui construit `dist/`.
npm 11.19 le signale (`install-scripts … not yet covered by allowScripts`) mais le lance
encore, `strict-allow-scripts` valant `false` : vérifié le 2026-12-01 en installant
`#v0.40.0` dans un dossier vide, `dist/` est présent. Le jour où npm rendra ce mode strict
par défaut, le paquet arrivera **sans `dist/`** dans les dépôts qui ne l'ont pas approuvé.

- `nest-mongo-user` l'approuve dans `allowScripts` (`package.json`), depuis le 2026-12-01.
  L'approbation est **épinglée au commit** du tag (`allow-scripts-pin`) : chaque montée de
  version la demande à nouveau, par `npm install-scripts approve @syldel/trading-shared-types`.
- le bot et l'app n'ont pas de liste `allowScripts` : ils comptent sur le mode non strict.

## [hl-shared-types](https://github.com/Syldel/hl-shared-types)

Modèles spécifiques à Hyperliquid et au gateway interne.

---

# Le catalogue vient du serveur

C'est la règle structurante de ce dépôt, et la source de l'incident qui l'a motivée.

`trading-shared-types` contient à la fois des **types** (sans risque) et des
**catalogues** : la liste des indicateurs, leurs paramètres et leurs valeurs par défaut,
les transformations, les fonctions, la grammaire du rule-builder. Ces catalogues sont
compilés dans le build mobile au moment où la dépendance est installée.

Le bot, lui, exécute la version qu'il a installée de son côté. Rien ne garantit que ce
soient les mêmes. Un build mobile qui dérive sa propre liste, son propre ordre ou ses
propres valeurs par défaut depuis le paquet compilé diverge alors **en silence** : un
`ema` sans période explicite se lit `ema_9` d'un côté et `ema_12` de l'autre, et la série
demandée devient introuvable dans la réponse.

D'où la règle : **tout ce qui est catalogue se lit depuis `GET /exchanges/meta`**, via
`BotService`. Sont interdits comme imports de valeur `INDICATOR_REGISTRY`,
`INDICATOR_DEFAULTS`, `INDICATOR_SUBFIELDS`, `AVAILABLE_*_METADATA`,
`RULE_BUILDER_GRAMMAR`, ainsi que les helpers qui complètent des paramètres manquants
depuis ces registres (`buildIndicatorKey`, `buildIndicatorKeyFromOperand`,
`resolveIndicatorParams`, `computeStrategyRulesLookback`…).

`src/app/shared/testing/no-catalog-imports.spec.ts` porte la liste exacte et la vérifie
sur tout `src/app`. Un `import type` reste libre : il est effacé à la compilation, donc
structurellement incapable de diverger. Les exceptions sont nominatives et documentées à
leur point d'usage.

Ce qui _n'est pas_ un catalogue reste libre d'usage : les types, et les fonctions pures
sur l'AST (`walkRuleTree`, `collectStrategyRulesIssues`, `pruneEmptyRuleBranches`…).
Attention toutefois aux fonctions qui **appellent** un helper de catalogue :
`buildOperandKey` en fait partie, ce qui explique qu'une expression envoyée à
`POST /analysis` porte toujours un `id` calculé localement plutôt que de laisser le
serveur dériver la clé.

## Handshake de version

`ExchangesMetaResponse.packageVersion` annonce la version que le bot exécute.
`BotService.hasPackageVersionMismatch` la compare à celle compilée ici, et
`VersionMismatchBannerComponent` l'affiche. La bannière couvre la dérive de _version_ ;
elle ne couvre pas la dérive décrite ci-dessus, qui existe même à versions égales dès
qu'on lit le paquet au lieu de la réponse.

## Validation : deux étages, pas un seul

La validation locale (`collectStrategyRulesIssues`) est instantanée et sert à guider la
saisie. Elle ne fait **pas** autorité : elle s'appuie sur la copie compilée des
catalogues. Le verdict qui compte est `POST /exchanges/strategies/validate`, demandé
avant d'attacher une stratégie ou de l'écrire sur un compte. `CATALOG_DEPENDENT_ISSUE_CODES`
et `isCatalogDependentIssue` marquent les anomalies dont le client n'a pas le droit de
trancher.

---

# Configuration à l'exécution

Aucune URL de service n'est en dur dans le code qui l'utilise. Les quatre
(`botServiceUrl`, `userServiceUrl`, `hyperliquidGatewayUrl`, `hyperliquidPublicUrl`) sont
saisies dans l'écran de configuration et stockées sous `app_hl_config` ; c'est cette clé
qui fait foi, et elle seule. Ce qu'un appareil a enregistré reste donc la source à
regarder en cas de doute.

Ce qui vient du dépôt, c'est uniquement l'**amorçage** utilisé tant que `app_hl_config`
est absente : `environment.defaultConfig`, lu une fois par `ConfigService`. En
développement il porte les valeurs ci-dessous ; en production (`environment.prod.ts`,
substitué par `fileReplacements`) il ne porte que l'API publique Hyperliquid, les trois
autres champs restant vides — et donc invalides pour le formulaire, qui force la saisie
plutôt que de laisser un paquet distribué interroger silencieusement un `localhost`
inexistant.

## La configuration de développement de l'utilisateur

Celle sur laquelle ce projet est développé au quotidien, et celle que `ng serve`
pré-remplit désormais tout seul :

| Réglage                    | Valeur                        |
| -------------------------- | ----------------------------- |
| User Service URL           | `http://localhost:3010`       |
| Bot Service URL            | `http://localhost:3001`       |
| Hyperliquid Gateway URL    | `http://localhost:3005`       |
| Hyperliquid Public API URL | `https://api.hyperliquid.xyz` |

Dans un navigateur piloté, il n'y a donc plus rien à semer : ouvrir _URL Configuration_
depuis l'écran de connexion et valider suffit. Pour retrouver ce cas de départ après
coup, vider la clé enregistrée :

```js
localStorage.removeItem('CapacitorStorage.app_hl_config');
```

Le bot doit par ailleurs accepter l'origine de l'app dans son `ALLOWED_ORIGINS`.

---

# Rule for AI assistants

Avant de développer une fonctionnalité qui semble toucher au calcul d'un indicateur, à
l'exécution d'une stratégie, aux utilisateurs ou aux clés, vérifier si elle appartient en
réalité à l'un des dépôts ci-dessus plutôt qu'à `hyperliquid-mobile`.

Ne pas modifier le code de ces dépôts depuis ce projet : ce sont des dépendances externes
avec leur propre cycle de vie. Les `docs/` de `nest-trading-bot` font autorité sur les
contrats d'API ; en cas de désaccord entre ce qu'ils décrivent et ce que fait le code
d'ici, c'est le code d'ici qui est suspect.
