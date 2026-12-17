# Rapports d'investigation microservice structurés

Tous les rapports d'investigation retournent ce format JSON pour cohérence avec l'UI Dragon Board.

## Structure complète

```json
{
  "summary": "Description courte de la cause ou absence de conclusion",
  "context": {
    "microservice": "Nom du service",
    "endpoint": "GET /api/v1/resource/{id}",
    "affectedEnvironment": "PROD",
    "workingEnvironment": "DEV",
    "expectedBehavior": "Retourner 200 avec les données complètes",
    "observedBehavior": "Retourner 200 avec champs vides ou 400",
    "exampleIDs": ["user-123", "order-456"],
    "observationTimestamp": "2026-12-16T15:30:00Z"
  },
  "deploymentInfo": {
    "affectedBranch": "main",
    "affectedCommit": "abc1234d5e6f7g8h9i0j",
    "commitMessage": "Fix user endpoint response",
    "commitAuthor": "dev@company.com",
    "commitDate": "2026-12-15T10:00:00Z",
    "pipelineUsed": "continuous-integration",
    "lastDeploymentDate": "2026-12-16T12:00:00Z",
    "baseURL": "https://api-prod.company.com"
  },
  "failures": [
    {
      "symptom": "HTTP 400 - Bad Request",
      "occurrences": 15,
      "firstObserved": "2026-12-16T14:50:00Z",
      "errorMessage": "Invalid field format in request",
      "affectedEndpoints": ["GET /api/v1/users/{id}"]
    },
    {
      "symptom": "Missing field in response",
      "occurrences": "unknown",
      "field": "phone_number",
      "expectedType": "string",
      "actualValue": "null"
    }
  ],
  "rootCauses": [
    {
      "id": "cause-1",
      "description": "Champ retiré du modèle de réponse",
      "status": "confirmed",
      "evidence": {
        "codeChange": {
          "file": "src/services/UserService.cs:45",
          "commit": "abc1234d5e6f7g8h9i0j",
          "diff": "- response.PhoneNumber = user.PhoneNumber;"
        },
        "affectedLayers": ["mapping", "serialization"],
        "linkedWorkItem": "Bug-12345"
      },
      "fix": "Restaurer le mappage du champ PhoneNumber dans UserService"
    }
  ],
  "codeReview": [
    {
      "file": "src/controllers/UserController.cs",
      "lines": "10-50",
      "status": "read",
      "findings": "Le contrôleur appelle UserService.GetUser(). Pas d'authentification explicite."
    },
    {
      "file": "src/services/UserService.cs",
      "lines": "40-60",
      "status": "read",
      "findings": "Le mapping vers UserResponse ne mappe plus PhoneNumber (commit abc1234)."
    }
  ],
  "proposedFix": {
    "baseBranch": "main",
    "changes": [
      {
        "file": "src/services/UserService.cs",
        "change": "Ajouter response.PhoneNumber = user.PhoneNumber; à la ligne 48",
        "justification": "Le champ doit être inclus pour compatibilité avec le contrat d'API"
      }
    ],
    "tests": [
      "Exécuter test unitaire UserServiceTests.MapUserResponse_ShouldIncludePhoneNumber",
      "Appeler GET /api/v1/users/123 en DEV avec un utilisateur connu, vérifier field 'phone_number' présent",
      "Vérifier compatibilité Swagger/OpenAPI"
    ],
    "confidence": "high"
  },
  "decisions": [
    "L'API contrat (Swagger) doit être mis à jour par l'équipe API"
  ],
  "unverified": [
    "Données personnelles en Application Insights (entrées sécurisées non inspectées)",
    "Comportement exact du sérialiseur en PROD (logs limités)"
  ],
  "nextSteps": [
    "Implémenter le correctif sur branche bug/12345",
    "Valider en DEV avec le payload de test fourni au ticket",
    "Faire approuver et merger le PR"
  ],
  "limitations": [
    "Pas d'accès aux logs d'Application Insights détaillés (entrées sécurisées)",
    "Service ne tourne pas localement (dépendances externes)",
    "Pas de test de charge pour vérifier les perfs"
  ]
}
```

## Champs requis minimum

```json
{
  "summary": "string",
  "context": { "microservice": "string", "endpoint": "string", "affectedEnvironment": "string" },
  "deploymentInfo": { "affectedBranch": "string", "affectedCommit": "string" },
  "failures": [ { "symptom": "string", "occurrences": "string|number" } ],
  "rootCauses": [ { "id": "string", "description": "string", "status": "confirmed|hypothesis" } ],
  "proposedFix": { "baseBranch": "string", "changes": [], "confidence": "high|medium|low" },
  "limitations": [ "string" ]
}
```

## Notes

- Toutes les preuves citées doivent avoir été lues (fichiers, logs, commits).
- Pas de secrets, tokens, clés d'API ou valeurs sensibles.
- Rédaction en français, langage clair.
- Status `confirmed` = preuve directe dans le code ou Azure ; `hypothesis` = probable mais non confirmé.
- Confidence `high` = code + telemetry le prouvent ; sinon `medium` ou `low`.
