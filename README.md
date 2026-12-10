# Dragon Slayers Board

Tableau de bord local pour consulter ses éléments Azure DevOps, suivre ses pull requests et lancer les parcours Copilot du hub.

## Prérequis

- Node.js 20.19+ ou 22.12+
- Git
- Azure CLI (`az`) pour la connexion Microsoft ou CLI existante (facultatif si tu utilises un jeton personnel Azure DevOps)
- GitHub Copilot CLI (`copilot`) pour les actions Copilot
- Accès à l’organisation Azure DevOps configurée

Les connexions Azure DevOps par jeton personnel et par Azure CLI restent disponibles dans **Compte et connexions**. Le jeton personnel est conservé dans le coffre sécurisé du système et n'est jamais envoyé au navigateur.

## Installation locale

Depuis le dépôt :

```powershell
npm ci
npm run build
npm run dev
```

Le navigateur s'ouvre sur `http://localhost:6144/`. Le serveur écoute uniquement sur l'interface locale. Pour choisir un autre port : `npm run dev -- --port 6150`. Pour lancer sans ouvrir un navigateur : `npm run dev -- --no-open`.

Une installation globale du paquet expose aussi la commande `hub`.

## Configuration facultative

Par défaut, le hub utilise `https://fstq.visualstudio.com`. Pour utiliser une autre organisation, crée `~/.nexus-fondftq/config.json` :

```json
{
  "azureOrganization": "https://dev.azure.com/mon-organisation"
}
```

Les URL d'organisation Azure DevOps en `*.visualstudio.com` sont aussi acceptées. Pour sélectionner un autre fichier, utilise `NEXUS_HUB_CONFIG`. La variable `NEXUS_AZURE_ORGANIZATION` remplace la valeur du fichier et est pratique en CI ou pour un test ponctuel. N'ajoute aucun jeton ni secret à ce fichier.

Au premier lancement, ouvre **Configuration** pour vérifier les outils requis. La vérification ne se connecte à aucun compte et n'affiche pas la sortie détaillée des commandes locales.

## Développement et validation

```powershell
npm run lint
npm run typecheck
npm test
npm run build
```

`npm test` ne lance que les tests TypeScript/JavaScript source sous `src`; les anciens fichiers compilés de `dist` ne font pas partie de la suite.

## Ajouter une action Copilot

Les actions sont déclarées dans [`hub.actions.yaml`](./hub.actions.yaml). Les étapes de validation, les champs de formulaire et les règles de permissions sont décrits dans [`docs/AJOUTER-UNE-ACTION.md`](./docs/AJOUTER-UNE-ACTION.md).

## Sécurité

Le hub est local-first : aucune écoute réseau externe, jetons gardés côté serveur et outils Copilot limités par action. Consulte [`PRODUCT.md`](./PRODUCT.md) et [`docs/VERIFICATIONS.md`](./docs/VERIFICATIONS.md) pour les limites et vérifications de déploiement.
