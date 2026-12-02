# Azure DevOps

Le tableau de bord consulte en lecture seule l'organisation `fstq.visualstudio.com`. Il affiche les éléments de travail attribués à l'identité connectée (tous types et états confondus) et les pull requests actives qu'elle a créées dans les projets accessibles.

Par défaut, la liste affiche le filtre **Dans ma cour**. Le filtre **Tous** ou un filtre d'état permet d'afficher les autres éléments.

Les éléments assignés de type **Task** sont regroupés sous leur parent Azure DevOps, même si ce parent est assigné à une autre personne. Seules les sous-tâches assignées à l'identité connectée sont affichées ; le bouton **Sous-tâches** les déplie. Les autres liens de hiérarchie ne sont pas regroupés. Si un parent est inaccessible, son numéro reste visible et l'interface indique l'erreur.

Les groupes sont triés du plus récemment mis à jour au plus ancien selon la date du parent affiché. Les sous-tâches sont triées de la même façon dans leur groupe. Les dates inconnues sont indiquées et placées en dernier.

Les compteurs et les filtres classent chaque groupe selon l'état du parent affiché, même si ses sous-tâches assignées ont un autre état ou sont terminées. Pour un élément sans parent regroupé, ils utilisent son propre état. **Dans ma cour** comprend les états **Active** (ou **Actif**), **Revue de code**, **Prêt au sprint** et **New**. **Testable par l’analyste** comprend les états contenant le code distinct **TI**, par exemple **Actif - TI-MIG** ou **QA TI**. Les indicateurs de dernière mise à jour utilisent la date du parent affiché dans ma cour : 7 jours et plus ou moins de 48 heures. Les sous-tâches assignées restent visibles sous leur parent, quel que soit leur état. Un parent inaccessible reste consultable dans **Tous**, mais ne peut pas être classé sans son état.

1. Démarrer le hub et ouvrir **Compte et connexions** en haut à droite.
2. Choisir Azure CLI ou un jeton personnel :
   - Pour Azure CLI, installer la CLI et lancer `az login --allow-no-subscriptions` dans un terminal. Si nécessaire, sélectionner l'abonnement associé au bon tenant avec `az account set -s <subscription-id>`. Cliquer ensuite sur **Utiliser Azure CLI**.
   - Pour un PAT, créer un jeton autorisé par l'organisation avec les permissions de lecture des projets, éléments de travail et dépôts, puis le saisir dans l'interface.
3. La connexion est vérifiée avant d'être enregistrée. De retour à l'accueil, les données se chargent automatiquement ; **Actualiser** permet de les recharger. Les vues réutilisent les dernières données chargées et les actualisent en arrière-plan à la navigation après une minute. Les filtres ne déclenchent pas de requête.

Les dernières données du tableau de bord sont conservées dans le stockage de session de l'onglet, sans jeton, pour rester visibles lors d'un rechargement pendant l'actualisation en arrière-plan. Un changement de connexion dans le hub ou un redémarrage du serveur invalide ce cache. Si le compte Azure CLI est modifié en dehors du hub, redémarrer le hub avant de recharger la page.

## Calendrier personnel

Dans **Calendrier**, la semaine de travail est présentée du lundi au vendredi. À l'ouverture du calendrier et toutes les cinq minutes tant qu'il reste affiché, les tâches actuellement **Dans ma cour** sont ajoutées au jour courant s'il est ouvrable, après une actualisation Azure réussie ; les jours passés ne sont jamais remplis rétroactivement. Une tâche supprimée ne sera pas ajoutée de nouveau le même jour. Les tâches automatiques restent modifiables ou supprimables et ne signifient pas nécessairement que tu as travaillé dessus : vérifie-les avant de déclarer tes heures. Le hub doit être ouvert et connecté pour effectuer l'ajout automatique.

Tu peux aussi inscrire une tâche Azure DevOps chargée dans le tableau de bord ou saisir un nom manuellement. Le choix Azure présente les tâches principales plutôt que leurs sous-tâches regroupées ; une tâche sans parent regroupé reste sélectionnable. Choisis un jour et, si souhaité, un nombre d'heures ; les entrées peuvent être modifiées ou supprimées. Les jours futurs ne sont pas acceptés. Seules la semaine courante et la précédente sont conservées ; les entrées plus anciennes sont supprimées lors de l'accès au calendrier. Les jours de fin de semaine ne s'affichent que lorsqu'ils contiennent une entrée.

Les données sont enregistrées localement dans `~/.nexus-fondftq/calendar.json`, sans jeton et sans envoi à Azure DevOps. Elles restent disponibles après le redémarrage du hub et la saisie manuelle fonctionne sans connexion Azure. Après un arrêt inattendu, si le calendrier reste occupé alors que tous les hubs sont fermés, supprime uniquement le fichier `calendar.json.lock` situé dans le même dossier.

Le PAT est envoyé uniquement au serveur local et conservé dans le coffre sécurisé du système (Gestionnaire d'identification Windows, trousseau macOS ou Secret Service sous Linux). Il n'est jamais renvoyé au navigateur. Le jeton Microsoft Entra d'Azure CLI reste côté serveur. Les accès restent soumis aux permissions Azure DevOps et aux politiques de l'organisation. Si une section d'un projet échoue, l'interface indique l'erreur et affiche les autres résultats disponibles.

**Déconnecter du hub** supprime le PAT enregistré et désactive la connexion dans le hub ; cela ne déconnecte pas Azure CLI des autres outils. En l'absence de choix enregistré, le hub utilise la session Azure CLI existante pour préserver le comportement initial.
