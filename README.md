# Dragon Board

Tableau de bord local pour consulter ses éléments Azure DevOps, suivre ses pull requests et lancer les parcours Copilot.

## Prérequis

- Node.js 20.19+ ou 22.12+
- Git
- Azure CLI (`az`) pour la connexion Microsoft ou CLI existante (facultatif si tu utilises un jeton personnel Azure DevOps)
- GitHub Copilot CLI (`copilot`) pour les actions Copilot
- Accès à l’organisation Azure DevOps configurée

Les connexions Azure DevOps par jeton personnel et par Azure CLI restent disponibles dans **Connexions et outils**. Le jeton personnel est conservé dans le coffre sécurisé du système et n'est jamais envoyé au navigateur.

## Installation locale

Depuis le dépôt :

```powershell
npm ci
npm run build
npm run dev
```

Le navigateur s'ouvre sur `http://localhost:6144/`. Le serveur écoute uniquement sur l'interface locale. Pour choisir un autre port : `npm run dev -- --port 6150`. Pour lancer sans ouvrir un navigateur : `npm run dev -- --no-open`.

Le thème sombre est activé par défaut. Le bouton soleil ou lune dans la barre supérieure change le thème ; le choix est conservé dans le navigateur lorsque le stockage local est disponible.

Au démarrage d'une nouvelle instance, l'écran animé reste affiché au moins 2,5 secondes et jusqu'à la fin du chargement Azure DevOps. Tu peux aussi choisir de continuer pendant le chargement. Le logo et la barre restent animés même si la réduction des animations est activée dans le système ; les autres mouvements décoratifs s'arrêtent.

Une installation globale du paquet expose aussi la commande `hub`.

## Configuration facultative

Par défaut, Dragon Board utilise `https://fstq.visualstudio.com`. Pour utiliser une autre organisation, crée `~/.nexus-fondftq/config.json` :

```json
{
  "azureOrganization": "https://dev.azure.com/mon-organisation"
}
```

Les URL d'organisation Azure DevOps en `*.visualstudio.com` sont aussi acceptées. Pour sélectionner un autre fichier, utilise `NEXUS_HUB_CONFIG`. La variable `NEXUS_AZURE_ORGANIZATION` remplace la valeur du fichier et est pratique en CI ou pour un test ponctuel. N'ajoute aucun jeton ni secret à ce fichier.

Les vérifications des outils et des connexions démarrent au chargement ; ouvre **Connexions et outils** pour consulter leurs résultats. La vérification des outils ne se connecte à aucun compte et n'affiche pas la sortie détaillée des commandes locales.

Les PR indiquent les votes, les discussions actives ou en attente et l'état des politiques obligatoires. « Fusion possible » reflète les politiques et les conflits connus au moment du chargement ; les droits et l'état peuvent changer avant la fusion dans Azure DevOps.

Si Azure DevOps ne fournit pas l'état d'une vérification de PR, elle est affichée comme inconnue, et non comme réussie.

Dans **Éléments de travail**, la colonne **Analyste (créateur)** affiche pour l'instant le nom du créateur de chaque élément dans Azure DevOps ; ce n'est pas nécessairement son analyste responsable. Si le nom n'est pas disponible, la colonne l'indique.

Chaque PR affiche aussi la dernière exécution de chaque pipeline Azure Pipelines trouvée pour sa branche de fusion et son dépôt, dans le même projet Azure DevOps. Un résultat sur une autre révision ou dont la révision est inconnue est indiqué comme tel. L'absence d'exécution trouvée ne signifie pas qu'aucun pipeline n'est configuré : les pipelines d'un autre projet ou utilisant une autre branche peuvent ne pas apparaître. L'accès aux builds est nécessaire ; avec un jeton personnel, accorde la permission **Build (lecture)**. Les résultats suivent l'actualisation du tableau de bord et peuvent être mis à jour avec **Actualiser**.

## Investiguer un bug Logic App

Le bouton **Investiguer** apparaît sur les éléments de type Bug ou Issue. L'investigation suit le skill [`skills/investigation-logic-app`](./skills/investigation-logic-app/SKILL.md) : ticket, commentaires et captures, puis code et historique Git, puis exécutions Azure de la Logic App (Azure Portal connecté). Elle est en lecture seule : les écritures, mutations Azure, envois de messages et destinations autres qu'Azure Resource Manager, les sorties Logic Apps et Azure DevOps sont refusés ; les cas ambigus sont soumis au développeur.

Le dépôt est celui retenu dans l'association des tâches. La fonctionnalité **Détection automatique des dépôts**, activée par défaut dans **Connexions et outils → Fonctionnalités**, retient les résultats sans confirmation systématique, sans les présenter comme des validations humaines. Dans **Actions → Configurer le dépôt**, sélectionne les dépôts pertinents ou **Aucun de ces dépôts** pour invalider la suggestion ; ce choix reste prioritaire après actualisation et redémarrage. **Actions → Annuler la validation** rétablit la détection. Désactiver la fonctionnalité arrête les recherches et conserve les validations manuelles ; les résultats automatiques ne sont alors plus retenus pour lancer les parcours Copilot. Cela ne lance pas d'investigation automatiquement : sa fonctionnalité séparée reste désactivée par défaut.

Son clone est cherché dans le dossier parent du hub, puis demandé à l'utilisateur ; son remote `origin` doit correspondre au dépôt Azure DevOps. Les chemins vérifiés sont mémorisés par dépôt dans `~/.nexus-fondftq/repository-paths.json` et redemandés s'ils deviennent invalides. Les captures sont téléchargées dans un dossier temporaire privé, supprimé à la fin. Seuls les dépôts contenant un `workflow.json` de Logic App sont pris en charge pour l'instant.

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

Dragon Board est local-first : aucune écoute réseau externe, jetons gardés côté serveur et outils Copilot limités par action. Consulte [`PRODUCT.md`](./PRODUCT.md) et [`docs/VERIFICATIONS.md`](./docs/VERIFICATIONS.md) pour les limites et vérifications de déploiement.
