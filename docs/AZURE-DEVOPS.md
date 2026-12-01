# Azure DevOps

Le tableau de bord consulte en lecture seule l'organisation `fstq.visualstudio.com`. Il affiche les éléments de travail attribués à l'identité connectée (tous types et états confondus) et les pull requests actives qu'elle a créées dans les projets accessibles.

1. Démarrer le hub et ouvrir **Compte et connexions** en haut à droite.
2. Choisir Azure CLI ou un jeton personnel :
   - Pour Azure CLI, installer la CLI et lancer `az login --allow-no-subscriptions` dans un terminal. Si nécessaire, sélectionner l'abonnement associé au bon tenant avec `az account set -s <subscription-id>`. Cliquer ensuite sur **Utiliser Azure CLI**.
   - Pour un PAT, créer un jeton autorisé par l'organisation avec les permissions de lecture des projets, éléments de travail et dépôts, puis le saisir dans l'interface.
3. La connexion est vérifiée avant d'être enregistrée. De retour à l'accueil, les données se chargent automatiquement ; **Actualiser** permet de les recharger.

Le PAT est envoyé uniquement au serveur local et conservé dans le coffre sécurisé du système (Gestionnaire d'identification Windows, trousseau macOS ou Secret Service sous Linux). Il n'est jamais renvoyé au navigateur. Le jeton Microsoft Entra d'Azure CLI reste côté serveur. Les accès restent soumis aux permissions Azure DevOps et aux politiques de l'organisation. Si une section d'un projet échoue, l'interface indique l'erreur et affiche les autres résultats disponibles.

**Déconnecter du hub** supprime le PAT enregistré et désactive la connexion dans le hub ; cela ne déconnecte pas Azure CLI des autres outils. En l'absence de choix enregistré, le hub utilise la session Azure CLI existante pour préserver le comportement initial.
