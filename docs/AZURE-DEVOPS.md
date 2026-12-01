# Azure DevOps

Le tableau de bord consulte en lecture seule l'organisation `fstq.visualstudio.com` avec l'identité Azure CLI active. Il affiche les éléments de travail attribués à cette identité (tous types et états confondus) et les pull requests actives qu'elle a créées dans les projets accessibles.

1. Installer Azure CLI si nécessaire, puis se connecter : `az login`.
2. Si plusieurs tenants ou abonnements sont disponibles, sélectionner celui associé à l'organisation avec `az account set -s <subscription-id>`.
3. Démarrer le hub : les données se chargent automatiquement à l'accueil. Le bouton **Actualiser** permet de les recharger.

Le jeton Microsoft Entra reste côté serveur local et n'est ni enregistré par le hub ni transmis au navigateur. Les accès restent soumis aux permissions Azure DevOps et aux politiques de l'organisation. Si une section d'un projet échoue, l'interface indique l'erreur et affiche les autres résultats disponibles.
