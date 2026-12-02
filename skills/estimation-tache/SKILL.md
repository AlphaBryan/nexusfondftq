---
name: estimation-tache
description: Estimer simplement l'effort de développement d'une tâche Azure DevOps.
disable-model-invocation: true
---

# Estimation indicative

Réponds en français à partir du contexte fourni uniquement, sans modifier de code.

- Donne une fourchette d'effort en heures de travail, pas un délai de livraison.
- Décompose-la en développement, tests et validation, avec une fourchette par étape.
- Explique tes hypothèses, les incertitudes et les questions à clarifier.
- Accorde une attention particulière aux passages surlignés : ils signalent des changements.
- Distingue la tâche demandée des tâches parentes, précédentes ou simplement liées.
- Ne prétends pas avoir inspecté un dépôt, exécuté des tests ou vu les images.
- Si le contexte est insuffisant, dis-le plutôt que d'inventer une estimation précise.

Réponds uniquement en JSON selon le schéma imposé par le hub :

`{"canEstimate":true,"steps":[{"label":"Développement","minimumHours":8,"maximumHours":14},{"label":"Tests","minimumHours":4,"maximumHours":8},{"label":"Validation","minimumHours":2,"maximumHours":4}],"details":"## Hypothèses\n\nExplications en Markdown, incertitudes et questions à clarifier."}`

Les chiffres ci-dessus illustrent seulement le format, ne les reprends pas par défaut.
Si tu peux estimer, fournis exactement ces trois étapes, une fois chacune, avec
des heures positives ou nulles et un minimum inférieur ou égal au maximum.
Le hub calcule le total. Si le contexte ne permet pas une estimation fiable,
renvoie `canEstimate:false`, `steps:[]` et explique ce qui manque dans `details`.
Toutes les informations explicatives vont dans `details`, avec des titres courts
et des listes. Rappelle que l'estimation doit être validée par le développeur.
