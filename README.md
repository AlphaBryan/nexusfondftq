# Dragon Board

Tableau de bord local pour consulter ses éléments Azure DevOps, suivre ses pull requests et lancer les parcours Copilot.

## Prérequis

- Node.js 20.19+ ou 22.12+
- Git
- Azure CLI (`az`) pour la connexion Microsoft ou CLI existante (facultatif si tu utilises un jeton personnel Azure DevOps)
- GitHub Copilot CLI (`copilot`) pour les actions Copilot
- Accès à l’organisation Azure DevOps configurée

Les connexions Azure DevOps par jeton personnel et par Azure CLI restent disponibles dans **Connexions**. Le jeton personnel est conservé dans le coffre sécurisé du système et n'est jamais envoyé au navigateur.

## Installation locale

Depuis le dépôt :

```powershell
npm ci
npm run build
npm run dev
```

Le navigateur s'ouvre sur `http://localhost:6144/`. Le serveur écoute uniquement sur l'interface locale. Pour choisir un autre port : `npm run dev -- --port 6150`. Pour lancer sans ouvrir un navigateur : `npm run dev -- --no-open`.

Le thème sombre est activé par défaut. Le bouton soleil ou lune dans la barre supérieure change le thème ; le choix est conservé dans le navigateur lorsque le stockage local est disponible.

La salutation suit le cycle **Bonjour → Hello → おはよう → Hola → Ciao → صباح الخير**, à raison d’un changement toutes les **2 secondes**. Chaque transition dure **650 ms** : fondu sortant de **325 ms**, changement du texte à opacité zéro, puis fondu entrant de **325 ms**, sans chevauchement de mots. Les mots sont toujours des blocs entiers, jamais révélés caractère par caractère. Le cycle complet dure 12 secondes; les actualisations ne le remettent pas à zéro. Lorsque les animations sont désactivées ou réduites par le système, « Bonjour » reste statique, sans fondu.

Au démarrage d'une nouvelle instance, l'écran de chargement reste affiché au moins 2,5 secondes et jusqu'à la fin du chargement Azure DevOps. Tu peux aussi choisir de continuer pendant le chargement.

Dans **Compte → Paramètres**, une seule carte **Animations** regroupe **Dans Dragon Board** et **Dans Windows**. Le réglage de l’app est activé par défaut et enregistré via le flag existant. Il s’applique aux animations CSS et JavaScript de toute l’application. La préférence système de réduction des mouvements reste toujours prioritaire : même activé dans l’app, ce réglage ne la contourne jamais.

Le switch **Dans Windows** affiche uniquement le réglage relu du serveur local Windows. Toute activation ou désactivation exige une confirmation dans une modale centrée : elle affecte **toutes les applications de l’utilisateur Windows du serveur**, pas une machine distante, et ne change pas le flag de Dragon Board. Annuler ou appuyer sur Échap conserve le réglage sans envoyer de modification. Une erreur de lecture affiche un état inconnu et propose de réessayer, jamais une fausse désactivation. Ce contrôle n’est pas disponible sur un serveur non Windows.

Les **Statistiques** se préparent dès que la connexion Azure DevOps et le contexte sont connus, au démarrage ou après une connexion, sans attendre l’ouverture de l’onglet ni retarder le tableau de bord. Le cache local reste affichable pendant la synchronisation ; le serveur ne relit Azure DevOps que si ce cache est absent ou périmé. Le suivi continue hors de l’onglet jusqu’à la fin du calcul (il est suspendu quand le document est masqué), et le point des nouveaux badges se met à jour sans visiter Statistiques. Une erreur est signalée par une notification et dans l’onglet, sans nouvelle tentative automatique ; **Actualiser** permet une reprise explicite. Un changement de compte écarte les anciennes réponses et prépare les statistiques du nouveau contexte.

Une installation globale du paquet expose aussi la commande `hub`.

## Configuration facultative

Par défaut, Dragon Board utilise `https://fstq.visualstudio.com`. Pour utiliser une autre organisation, crée `~/.nexus-fondftq/config.json` :

```json
{
  "azureOrganization": "https://dev.azure.com/mon-organisation"
}
```

Les URL d'organisation Azure DevOps en `*.visualstudio.com` sont aussi acceptées. Pour sélectionner un autre fichier, utilise `NEXUS_HUB_CONFIG`. La variable `NEXUS_AZURE_ORGANIZATION` remplace la valeur du fichier et est pratique en CI ou pour un test ponctuel. N'ajoute aucun jeton ni secret à ce fichier.

Les vérifications des outils et des connexions démarrent au chargement ; ouvre **Connexions** pour consulter leurs résultats. La vérification des outils ne se connecte à aucun compte et n'affiche pas la sortie détaillée des commandes locales.

Les PR indiquent les votes, les discussions actives ou en attente et l'état des politiques obligatoires. « Fusion possible » reflète les politiques et les conflits connus au moment du chargement ; les droits et l'état peuvent changer avant la fusion dans Azure DevOps.

L'action de complétion relit la PR et demande une confirmation des branches avant de fusionner en **squash**. La suppression de la branche source est facultative ; les éléments de travail liés ne sont pas modifiés. Azure DevOps vérifie les permissions et politiques sans contournement ; un jeton personnel doit avoir la permission **Code (lecture et écriture)**. Si la réponse est incertaine ou que la fusion est en attente, vérifie son état dans Azure DevOps avant de réessayer.

Les PR récentes sont les PR terminées créées par le compte connecté : la semaine en cours et les trois précédentes, du lundi au dimanche en heure locale, fins de semaine incluses. La navigation les présente une semaine à la fois ; les PR actives restent séparées. Les résultats s'arrêtent au moment du chargement et les erreurs par projet signalent un historique incomplet.

Dans **Actions → Déploiement**, choisis **TI** ou **TI MIG** dans la modale. La confirmation ferme la modale et lance la vérification en arrière-plan, sans quitter les PR. La ligne et une notification persistante permettent de suivre le traitement et de consulter ses preuves, ses limites ou ses erreurs.

Une autorisation Copilot ouvre une modale et reste accessible dans cette notification. **Décider plus tard** laisse la demande en attente ; seule une réponse explicite autorise ou refuse l'action. Pour une lecture ou une commande de lecture admissible, l'option **Autoriser cette lecture/commande pour ce traitement** mémorise uniquement le chemin ou la commande exacte pendant la vérification courante. Elle ne s'applique pas aux autres vérifications ni aux opérations sensibles et ne survit pas à la fin du traitement. Une même demande n'ouvre pas la modale à répétition.

La fonctionnalité **Vérification automatique des MR récentes**, désactivée par défaut dans **Compte → IA Feature flags**, applique ce même parcours aux MR terminées créées **cette semaine**, du lundi local à maintenant, fins de semaine incluses. Son activation demande de choisir explicitement **TI** ou **TI MIG** pour le compte Azure DevOps courant ; aucun environnement n'est deviné. Le choix est conservé après redémarrage, mais n'est pas réutilisé pour un autre compte.

Les vérifications automatiques démarrent en arrière-plan après le chargement du tableau de bord, une à la fois, quand Copilot est connecté. Une MR qui a déjà une vérification enregistrée, quel qu'en soit l'état ou l'environnement, n'est pas relancée automatiquement : les résultats et les choix manuels restent prioritaires. Les files d'attente et les prérequis manquants sont affichés dans les statuts de déploiement ; les autorisations restent explicites dans la modale et les notifications. Désactiver la fonctionnalité arrête les nouveaux lancements sans annuler une vérification déjà en cours. Les MR des trois semaines précédentes restent vérifiables manuellement.

Si Azure DevOps ne fournit pas l'état d'une vérification de PR, elle est affichée comme inconnue, et non comme réussie.

Dans **Éléments de travail**, la colonne **Analyste (créateur)** affiche pour l'instant le nom du créateur de chaque élément dans Azure DevOps ; ce n'est pas nécessairement son analyste responsable. Si le nom n'est pas disponible, la colonne l'indique.

Dans le menu **Actions** d’un élément, **PR liées** lit à la demande ses relations Azure DevOps et affiche les PR associées, y compris terminées ou abandonnées, sans se limiter à l’historique récent. L’accès en lecture aux éléments de travail et aux dépôts des projets concernés est nécessaire ; avec un jeton personnel, accorde **Work Items (lecture)** et **Code (lecture)**. Si une relation ou une PR est inaccessible, une erreur permet de réessayer ; elle n’est pas présentée comme une liste vide.

Chaque PR affiche aussi la dernière exécution de chaque pipeline Azure Pipelines trouvée pour sa branche de fusion et son dépôt, dans le même projet Azure DevOps. Un résultat sur une autre révision ou dont la révision est inconnue est indiqué comme tel. L'absence d'exécution trouvée ne signifie pas qu'aucun pipeline n'est configuré : les pipelines d'un autre projet ou utilisant une autre branche peuvent ne pas apparaître. L'accès aux builds est nécessaire ; avec un jeton personnel, accorde la permission **Build (lecture)**. Les résultats suivent l'actualisation du tableau de bord et peuvent être mis à jour avec **Actualiser**.

## Investiguer un bug Logic App

Le bouton **Investiguer** apparaît sur les éléments de type Bug ou Issue. L'investigation suit le skill [`skills/investigation-logic-app`](./skills/investigation-logic-app/SKILL.md) : ticket, commentaires et captures, puis code et historique Git, puis exécutions Azure de la Logic App (Azure Portal connecté). Elle est en lecture seule : les écritures, mutations Azure, envois de messages et destinations autres qu'Azure Resource Manager, les sorties Logic Apps et Azure DevOps sont refusés ; les cas ambigus sont soumis au développeur.

Le dépôt est celui retenu dans l'association des tâches. La fonctionnalité **Détection automatique des dépôts**, activée par défaut dans **Compte → IA Feature flags**, retient les résultats sans confirmation systématique, sans les présenter comme des validations humaines. Dans **Actions → Configurer le dépôt**, sélectionne les dépôts pertinents ou **Aucun de ces dépôts** pour invalider la suggestion ; ce choix reste prioritaire après actualisation et redémarrage. Dans ce même panneau, **Annuler la validation** supprime le choix manuel et revient au résultat automatique, sans activer la fonctionnalité si elle est désactivée. Désactiver la fonctionnalité arrête les recherches et conserve les validations manuelles ; les résultats automatiques ne sont alors plus retenus pour lancer les parcours Copilot. Cela ne lance pas d'investigation automatiquement : sa fonctionnalité séparée reste désactivée par défaut.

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
