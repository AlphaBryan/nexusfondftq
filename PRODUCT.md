# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Développeurs de Nexus Innovation qui livrent des projets pour le client Fonds FTQ (plus de 100 dépôts). Aujourd'hui l'outil est utilisé par une seule personne pendant sa construction ; le déploiement à toute l'équipe reste un objectif, pas une contrainte de design immédiate — l'interface doit rester lisible et prendre en main sans lecture de documentation quand ce jour arrivera.

## Product Purpose

copilot-hub est un tableau de bord local (un serveur Node que chaque dev lance sur son poste, `hub`) qui unifie :
1. Une vue d'ensemble Azure DevOps en lecture seule (éléments de travail assignés, pull requests actives, par projet) pour savoir où en est le travail sans naviguer dans Azure DevOps.
2. Un accès en un clic aux actions GitHub Copilot CLI (Bug / Feature / Task / Review) : le dev choisit un bouton, remplit une description, voit la commande exacte avant de la lancer, puis une vraie session Copilot interactive tourne dans un terminal intégré au navigateur.

Succès : un dev ouvre `hub`, voit immédiatement l'état de son travail (Azure DevOps) et peut lancer Copilot sur un ticket sans écrire de prompt ni lire de doc.

## Positioning

Les autres outils d'équipe (portail Azure DevOps web, CLI Copilot nue) exigent soit de naviguer une interface web générique soit de rédiger un prompt à la main. copilot-hub est le seul point d'entrée qui combine "où en est mon travail" et "lance Copilot dessus" dans une seule interface locale, pensée pour un dev qui n'a jamais utilisé Copilot CLI.

## Operating Context

- Lancé localement par un dev (`hub`), qui ouvre automatiquement un navigateur sur `http://127.0.0.1:<port>`. Jamais exposé au-delà de la machine locale.
- Le dev travaille depuis un dépôt Git cloné (un des 100+ dépôts Fonds FTQ) ; le dashboard détecte ce contexte (repo, branche, stack npm/dotnet/maven).
- Connexion Azure DevOps via Azure CLI (`az login`) ou jeton personnel, organisation `fstq.visualstudio.com`.
- Les actions Copilot passent toujours par `copilot -i ...` avec une allow-list d'outils explicite définie dans `hub.actions.yaml` — jamais d'exécution autonome sans confirmation visible de la commande exacte.

## Capabilities and Constraints

- Serveur local uniquement : toute requête dont le header Host n'est pas `127.0.0.1:<port>` est rejetée (403).
- Le jeton personnel Azure DevOps est stocké dans le coffre sécurisé du système (jamais renvoyé au navigateur, jamais loggé) ; la session Azure CLI reste côté serveur.
- Aucune commande Copilot générée ne peut contenir `--allow-all`/`--yolo`/`--allow-all-tools`/`--allow-all-paths`/`--allow-all-urls` (garde-fou testé).
- Terminal Copilot intégré via un vrai pseudo-terminal (node-pty) relié au navigateur par WebSocket — pas un simple flux de sortie, l'interactivité réelle est préservée.
- Stack existant à préserver : Node/TypeScript + Express côté serveur, HTML/CSS/JS vanilla côté client (pas de bundler, pas de framework front actuellement) ; voir `docs/VERIFICATIONS.md` pour le détail des vérifications CLI Copilot.
- Les boutons d'actions Copilot sont actuellement masqués dans l'UI (`SHOW_COPILOT_ACTIONS = false`) pendant que le tableau de bord Azure DevOps est retravaillé visuellement ; ils restent fonctionnels côté serveur.

## Brand Commitments

Nom de travail : "copilot-hub". Pas d'identité visuelle, de logo ni de palette de marque établis — à définir dans DESIGN.md. Aucun engagement de marque externe (produit interne, pas destiné au client final Fonds FTQ).

## Evidence on Hand

- `hub.actions.yaml` : 4 actions réelles (bug, feature, task, review) avec leurs allow-lists d'outils.
- Intégration Azure DevOps réelle et fonctionnelle (`src/azure-devops.ts`, `src/azure-connection.ts`) contre l'organisation `fstq.visualstudio.com`.
- Captures de référence fournies par l'utilisateur pour la direction visuelle (dashboard Taskade "Customer Health", dashboard admin "Agents") : thème sombre, sidebar, tuiles KPI, badges de statut, flux d'activité, graphique — à traiter comme référence de direction visuelle dans `new-work`, pas comme fait produit.
- Aucun témoignage, benchmark ou donnée client réelle à afficher au-delà des vraies données Azure DevOps de l'organisation.

## Product Principles

1. Transparence avant exécution : toute action Copilot affiche la commande exacte avant confirmation — jamais d'exécution silencieuse.
2. Local-first et sécurisé par défaut : aucune donnée (jeton, commande) ne quitte la machine du dev au-delà des API strictement nécessaires (Azure DevOps, GitHub Copilot).
3. Zéro prompt à écrire : un dev qui ne connaît pas Copilot CLI doit pouvoir agir en un clic.
4. Moindre privilège : les permissions Copilot sont déclarées explicitement par action, jamais élargies globalement.
5. Conçu pour grandir vers l'équipe : les choix de design doivent rester compréhensibles pour un dev qui découvre l'outil, même si l'usage actuel est individuel.

## Accessibility & Inclusion

Aucune exigence spécifique établie à ce jour.
