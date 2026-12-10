# Vérifications — Étape 0

Date : 2026-12-01
Méthode : exécution directe de `copilot` (v0.0.421, installé via le shim VS Code à
`/c/Program Files/Microsoft VS Code/bin/copilot-shim/copilot`) et `gh` (v2.79.0) sur un
poste de dev réel, plus inspection des fichiers réellement écrits sur disque après
installation d'un vrai plugin (preuve terrain plutôt que doc résumée).

**Résumé en une phrase** : tout ce que le brief suppose sur la CLI (`-p`, `-i`,
`--agent`, `--allow-tool`, `--model`, `--no-ask-user`, `copilot plugin ...`) est
confirmé tel quel. Le format plugin/skills/agents est confirmé par une installation
réelle. L'API cloud agent reste en grande partie **non vérifiable localement**
(preview, nécessite un repo avec le cloud agent activé) et doit être validée au
jalon 4 avec une vraie session authentifiée.

---

## ⚠️ Avertissement méthodologique important

Le `WebFetch` utilisé pour lire les pages docs.github.com (via un petit modèle de
résumé) a **inventé des commandes et flags qui n'existent pas** dans la CLI
installée :

| Prétendu par WebFetch | Réalité (`copilot help` exécuté directement) |
|---|---|
| `copilot config` | N'existe pas. Commandes réelles : `help`, `init`, `login`, `plugin`, `update`, `version`. |
| `copilot workflow run` | N'existe pas dans cette version. |
| `copilot completion <shell>` | N'existe pas dans cette version. |
| `--output-format=json` | N'apparaît pas dans `copilot --help`. Seul `--stream <mode>` existe. |
| `--model gpt-6-astra` | Ce modèle n'est pas dans la liste réelle des choix (`claude-sonnet-4.6`, `claude-opus-4.6`, `gpt-5.3-codex`, etc. — liste complète ci-dessous). |
| `copilot login --web-flow / --device-code / --with-token` | Les vraies options sont `--config-dir` et `--host`. |

**Conséquence pour le projet** : ne jamais coder un comportement basé uniquement sur
un résumé de doc. Le `doctor` (section 5.6) doit lire `copilot --help` /
`copilot plugin --help` au runtime plutôt que de figer des hypothèses, et nos tests
doivent tourner contre la CLI réellement installée, pas contre une maquette basée
sur la doc. La CLI est pré-1.0 (0.0.421) et évolue vite, exactement comme le brief
l'anticipait.

---

## 1. Mode non interactif et interactif

Confirmé par `copilot --help` :

- `-p, --prompt <text>` : exécute un prompt en mode non interactif, sort après
  complétion. ✅ comme prévu.
- `-i, --interactive <prompt>` : **confirmé** — "Start interactive mode and
  automatically execute this prompt". C'est exactement le comportement espéré en
  5.3 : le dev garde la main dans une session interactive après le lancement du
  prompt initial. Pour « Lancer ici », on utilisera `-i` (pas `-p`) pour que le dev
  puisse continuer à discuter avec Copilot après l'action initiale.
- `-s, --silent` : "Output only the agent response (no stats)". Confirmé.
- `--no-ask-user` : "Disable the ask_user tool". Confirmé — utile pour les tâches
  cloud (non interactives) mais **pas** pour le mode `-i` local où on veut que
  l'agent puisse poser des questions.
- `--agent <agent>` : confirmé, flag générique.
- `--allow-tool [tools...]`, `--deny-tool [tools...]` : confirmés avec la syntaxe
  exacte `kind(argument)` documentée par `copilot help permissions` (voir §3).
- `--model <model>` : confirmé, choix figés dans cette version : `claude-sonnet-4.6`,
  `claude-sonnet-4.5`, `claude-haiku-4.5`, `claude-opus-4.6`, `claude-opus-4.6-fast`,
  `claude-opus-4.5`, `claude-sonnet-4`, `gemini-3-pro-preview`, `gpt-5.3-codex`,
  `gpt-5.2-codex`, `gpt-5.2`, `gpt-5.1-codex-max`, `gpt-5.1-codex`, `gpt-5.1`,
  `gpt-5.1-codex-mini`, `gpt-5-mini`, `gpt-4.1`. **À valider dans le schéma Zod avec
  une liste ouverte** (enum trop strict casserait au prochain `copilot update`) —
  recommandation : valider le format plutôt qu'une liste fermée, et laisser la CLI
  elle-même rejeter un modèle invalide.
- `--allow-all`, `--yolo`, `--allow-all-tools`, `--allow-all-paths`,
  `--allow-all-urls`, env `COPILOT_ALLOW_ALL` : tous confirmés comme interdits par
  la règle 3 du brief — **aucun test ne doit jamais générer ces flags**.

## 2. Plugins et marketplaces — confirmé par installation réelle

`copilot plugin --help` confirme la hiérarchie exacte : `install`, `list`,
`marketplace` (`add`, `browse`, `list`, `remove`), `uninstall`, `update`. Deux
marketplaces incluses par défaut : `copilot-plugins` (`github/copilot-plugins`) et
`awesome-copilot` (`github/awesome-copilot`).

J'ai installé le plugin réel `spark@copilot-plugins` et inspecté le résultat sur
disque (`C:\Users\<user>\.copilot\installed-plugins\copilot-plugins\spark\`) plus le
cache de marketplace complet (`marketplace-cache\github-copilot-plugins`, un vrai
clone git) et le repo `awesome-copilot` (228 agents, dizaines de plugins).

**Format `plugin.json` confirmé (exemple réel, `build-perf-cpp`)** :

```json
{
  "name": "build-perf-cpp",
  "description": "...",
  "version": "1.0.0",
  "author": { "name": "...", "email": "..." },
  "homepage": "...",
  "repository": "...",
  "license": "MIT",
  "keywords": ["..."],
  "skills": ["skills/"],
  "hooks": "hooks/hooks.json"
}
```

**Format `marketplace.json` confirmé (racine du repo, `.github/plugin/marketplace.json`
ou `.claude-plugin/marketplace.json` — les deux emplacements coexistent dans le repo
officiel)** :

```json
{
  "name": "copilot-plugins",
  "metadata": { "description": "...", "version": "1.0.0" },
  "owner": { "name": "GitHub", "email": "copilot@github.com" },
  "plugins": [
    {
      "name": "spark",
      "source": "./plugins/spark",
      "description": "...",
      "version": "1.0.0",
      "skills": ["./skills/spark"]
    },
    {
      "name": "advanced-security",
      "source": { "source": "github", "repo": "github/copilot-advanced-security-plugin" },
      "description": "...",
      "version": "1.0.0"
    }
  ]
}
```

`source` est soit un chemin local relatif (plugin vendu dans le même repo que la
marketplace), soit un objet `{ "source": "github", "repo": "owner/repo", "path": "..." }`
pour un plugin hébergé ailleurs. **Les deux options nous intéressent** : pour
Dragon Slayers Board, le plus simple est que `marketplace.json` et le plugin
`team-toolkit` vivent dans le même repo (`source: "./plugins/team-toolkit"`).

**Format `SKILL.md` confirmé (lu directement depuis le vrai fichier installé)** :

```markdown
---
name: spark-app-template
description: Comprehensive guidance for building web apps... Use when user wants to
  create a new web application, dashboard, or interactive interface. ...
---

# Spark App Template

## When to Use This Skill
Activate Spark App Template when the user:
- Wants to build a new web application from scratch
- ...
```

Confirmé : frontmatter `name` + `description`, et la `description` **doit** énoncer
explicitement le "quand" (c'est elle qui sert de déclencheur), exactement comme
demandé en section 6 du brief.

**Format agent confirmé (lu depuis un vrai fichier `agents/api-architect.agent.md`
du repo `awesome-copilot`)** :

```markdown
---
description: '...'
name: 'API Architect'
---
# API Architect mode instructions
...instructions en markdown...
```

Frontmatter minimal : `description` + `name`, puis les instructions en corps de
texte. **Aucun champ de permissions dans le fichier agent** — confirme que le
contrôle d'accès (`--allow-tool`/`--deny-tool`) est bien porté par la CLI/le YAML
d'action, pas par l'agent lui-même. C'est cohérent avec la règle 2 du brief
("ajouter un bouton = modifier le YAML, sans toucher au code") : nos agents
`bug-fixer.agent.md`, `feature-builder.agent.md`, `reviewer.agent.md` peuvent être
de simples fichiers d'instructions, sans rien à synchroniser côté permissions.

**⚠️ Incohérence observée entre deux plugins réels du marketplace officiel/awesome** :
un plugin (`acreadiness-cockpit`) déclare ses agents/skills via un bloc
`"extensions": { "com.github.awesome-copilot": { "agents": [...], "skills": [...] } }`
dans `plugin.json`, alors que `build-perf-cpp` utilise un simple tableau racine
`"skills": [...]` sans bloc `extensions`. Les deux coexistent dans la nature.
**Recommandation** : partir sur le format simple (tableaux racine `skills` et
`agents` dans `plugin.json`, sans `extensions`), qui est celui du plugin officiel
GitHub le plus proche de notre cas d'usage (`build-perf-cpp`), et valider avec
`copilot plugin install` en local au jalon 5 avant de s'y fier définitivement — la
doc plugin/marketplace n'étant pas assez précise pour trancher seule (voir
avertissement méthodologique plus haut), c'est un test d'installation réel qui
tranchera.

## 3. Permissions (`copilot help permissions`, confirmé textuellement)

- Syntaxe `kind(argument)` : `shell(commande:*?)`, `write`, `<mcp-server>(outil?)`,
  `url(domaine?)`.
- `shell(git:*)` matche tout sous-commande `git` de premier niveau (`git push`,
  `git commit`...) **y compris les commandes destructrices** — ce n'est **pas**
  un allow-list "lecture seule" malgré l'exemple donné en section 5.7 du brief.
  **Correction recommandée pour "Review ma branche"** (5.4) : remplacer
  `shell(git:*)` par une liste explicite de sous-commandes de lecture —
  `shell(git diff)`, `shell(git log)`, `shell(git show)`, `shell(git status)`,
  `shell(git branch)` — et ne jamais inclure le tool `write`. Les règles `--deny-tool`
  sont prioritaires sur tout le reste (confirmé), donc une alternative robuste est
  `--allow-tool 'shell(git:*)' --deny-tool 'shell(git push)' --deny-tool 'shell(git commit)' --deny-tool 'shell(git reset)'` — mais la liste positive explicite est plus sûre et plus simple à auditer dans les tests snapshot (§8 du brief).
- Les règles de refus sont toujours prioritaires sur les règles d'autorisation,
  même sur `--allow-all-tools`.

## 4. API Cloud Agent — partiellement vérifié, reste en grande partie à confirmer

Pas de session `gh` authentifiée sur ce poste de test (`gh auth status` → non
connecté), donc impossible de tester la création réelle d'une tâche. Un seul test
réseau réel effectué :

```
GET https://api.github.com/agents/tasks
Authorization: Bearer <token invalide>
→ HTTP 401 { "message": "Bad credentials", "documentation_url": "...", "status": "401" }
```

Ceci confirme seulement la forme générique des erreurs REST GitHub (`message`,
`documentation_url`, `status`), pas les messages spécifiques 403/422 propres à
l'API agent tasks (encore en preview publique). **Le reste ci-dessous vient de la
doc résumée par WebFetch et doit être traité comme non fiable tant qu'on n'a pas
testé avec un vrai token + un repo où le cloud agent est activé (jalon 4)** :

- `POST /agents/repos/{owner}/{repo}/tasks` (corps : `prompt` requis ; `base_ref`,
  `model`, `create_pull_request` optionnels).
- Headers : `Accept: application/vnd.github+json`, `X-GitHub-Api-Version: 2022-11-28`.
- `GET /agents/repos/{owner}/{repo}/tasks`, `GET /agents/tasks`,
  `GET /agents/repos/{owner}/{repo}/tasks/{id}`.
- États de tâche : `queued`, `in_progress`, `completed`, `failed`, `idle`,
  `waiting_for_user`, `timed_out`, `cancelled`.
- "L'agent tasks API est en preview publique et sujette à changement."

**Action requise au jalon 4** : refaire cette vérification avec un vrai
`gh auth login` et un repo du Fonds FTQ où le cloud agent Copilot est activé, pour
confirmer la structure exacte de la réponse (notamment le champ contenant le lien
de la PR) et le texte exact des erreurs 403 (agent désactivé pour le repo) et 422
(payload invalide). Le `CloudRunner` sera isolé derrière une interface comme prévu
dans le brief, précisément pour encaisser ces ajustements sans toucher au reste du
code.

## 5. SDK `@github/copilot-sdk` — résumé douteux, non bloquant pour la v1

Le résumé WebFetch de ce SDK (multi-langage, "generally available", runtime Rust
in-process) est en contradiction avec son statut connu de SDK jeune/évolutif et
n'a pas pu être corroboré par une vérification directe (pas d'installation testée).
**Ne pas se fier à ce résumé.** Puisque le brief place explicitement le SDK comme
option v2 et que l'approche "processus enfant `copilot`" est confirmée simple et
transparente (on voit la commande exacte, cf. règle 4), **aucune vérification
supplémentaire n'est nécessaire pour la v1** — à refaire sérieusement si on
envisage une v2.

## 6. Environnement constaté sur ce poste de dev (pour `hub doctor`)

- Node `v26.13.1`, npm `11.20.0` — présents.
- `gh` v2.79.0 installé, **mais non authentifié** (`gh auth status` échoue). Le
  `doctor` doit distinguer "gh absent" de "gh présent mais non connecté" et
  proposer `gh auth login` dans ce second cas.
- `copilot` résolu via le shim VS Code (`.../Microsoft VS Code/bin/copilot-shim/copilot`),
  pas via une installation npm globale classique. Le `doctor` doit seulement
  vérifier que `copilot --version` répond, sans présumer du mécanisme
  d'installation (shim VS Code, npm global, etc. — plusieurs devs auront
  probablement des configurations différentes).
- **Anomalie constatée** : `copilot plugin install <x> --config-dir <dossier>` n'a
  **pas** isolé l'installation dans le dossier donné — le plugin a été écrit dans
  le `~/.copilot` global par défaut malgré le flag. À revérifier avant de s'appuyer
  sur `--config-dir` pour isoler les tests (Vitest) de `hub doctor` ou d'un éventuel
  `plugin install` déclenché depuis le TUI — prévoir plutôt un répertoire temporaire
  complet (`HOME`/`XDG_CONFIG_HOME` redirigé) si l'isolation est nécessaire en test.

## 7. Conclusion — écarts avec le brief

| Hypothèse du brief | Statut |
|---|---|
| Option interactive avec prompt initial, probablement `-i` | ✅ Confirmé exactement |
| `--agent`, `--allow-tool`, `--deny-tool`, `--model`, `-s`, `--no-ask-user` | ✅ Tous confirmés |
| `copilot plugin ...` / `copilot plugin marketplace ...` | ✅ Confirmé, hiérarchie exacte documentée ci-dessus |
| Format plugin avec `agents/` à l'emplacement exact "selon la doc (com.github.copilot/agents ?)" | ⚠️ Pas de `com.github.copilot/agents/` observé en pratique dans le marketplace officiel ; emplacement réel confirmé = tableau `agents`/`skills` à la racine de `plugin.json`, chemins relatifs libres. Section 4 de ce brief (arborescence attendue) à corriger en conséquence. |
| `shell(git:*)` suffisant pour une review en lecture seule | ❌ Faux — matche aussi les commandes destructrices ; remplacer par une liste explicite (voir §3). |
| Cloud agent API (endpoints, erreurs 401/403/422) | ⚠️ Partiellement confirmé (401 réel), reste à vérifier en jalon 4 avec un vrai repo/token |
| SDK v2 "mature et prête pour la prod" | ⚠️ Non vérifié de façon fiable, sans impact sur la v1 |

Aucun écart trouvé ne remet en cause les décisions par défaut de la section 1 du
brief (exécution locale, TUI, TypeScript/Ink, CLI en processus enfant, 3 OS). Les
seuls changements recommandés avant de coder sont : (a) corriger l'emplacement des
agents dans l'arborescence attendue (§4 du brief), (b) durcir l'allow-list de
"Review ma branche", (c) traiter l'API cloud agent comme non figée tant que le
jalon 4 n'a pas fait un vrai test de bout en bout.
