# Références d'investigation microservice

## Checklist d'accès Azure DevOps

Certains dépôts et tickets vivent dans différents projets ou organisations. 
Toujours extraire et passer explicitement l'organisation et le projet.

## Checklist : lire le ticket

1. Extraire endpoint : verbe HTTP + route (ex. `GET /api/v1/users/{id}`)
2. Extraire environnement affecté (DEV, TI, PROD)
3. Extraire environnement où ça fonctionne (sinon, probable problème d'env)
4. Extraire comportement attendu vs observé
5. Noter les IDs de test (ID utilisateur, ordre, etc.) et timestamps
6. Télécharger et ouvrir toutes les captures
7. Lire les commentaires et éléments liés

## Checklist : déploiement

1. Lister les branches par activité récente
2. Lire les fichiers de pipeline (Azure Pipelines YAML, GitHub Actions)
3. Lire le déploiement config (appsettings par env, Helm values)
4. Trouver le dernier commit deployé dans l'env affecté
5. Vérifier l'URL de base du service pour cet env

## Checklist : code

1. Trouver l'endpoint (contrôleur, handler)
2. Lire le service qui implémente la logique
3. Lire l'accès aux données (requête DB, client API externe)
4. Vérifier le mapping objet → JSON
5. Vérifier les règles d'authentification/autorisation
6. Vérifier la gestion d'erreurs

## Checklist : telémétrie Application Insights

1. Trouver l'App ID (header ou configuration)
2. Requêter les `requests` autour du timestamp du ticket
3. Vérifier `resultCode` et `duration`
4. Pour les échechs : requêter `exceptions` et `dependencies` avec le même `operation_Id`
5. Ne **jamais** imprimer les tokens, secrets, payloads personnelles
