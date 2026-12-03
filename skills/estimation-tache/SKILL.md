---
name: estimation-tache
description: Estimer simplement l'effort de développement d'une tâche Azure DevOps.
disable-model-invocation: true
---

# Estimation indicative

Réponds en français à partir du contexte fourni et des ressources pertinentes consultées en lecture, sans rien modifier.

- Donne une fourchette d'effort en heures de travail, pas un délai de livraison.
- Décompose-la en développement, tests et validation, avec une fourchette par étape.
- Explique tes hypothèses, les incertitudes et les questions à clarifier.
- Détermine d'abord le travail demandé dans les champs de la tâche courante
  (`sources` dont `id` correspond à `workItemId`), notamment sa description,
  son besoin d'affaires et ses critères d'acceptation. Une tâche d'ajustement
  porte sur les changements demandés, pas sur la réalisation de toute l'analyse.
- Utilise les wikis, les surlignages et les tâches liées comme contexte pour
  comprendre et chiffrer ce périmètre ; un surlignage ou une exigence du wiki
  ne prouve pas à lui seul qu'il faut réaliser ou refaire tout ce qu'il décrit.
- Cite les sources du périmètre retenu dans `details`. Signale les divergences
  entre la tâche et le wiki et pose une question si elles empêchent de savoir
  ce qui est demandé ; ne choisis pas arbitrairement une interprétation.
- Si la demande de la tâche est insuffisante ou ambiguë, indique les hypothèses
  ou l'information manquante plutôt que d'élargir implicitement au wiki entier.
- Ne chiffre pas le travail distinct d'une tâche liée (par exemple une interface
  quand la tâche courante demande le backend), sauf dépendance nécessaire
  explicitée ; si le périmètre ne peut être déterminé, utilise `canEstimate:false`.
- Examine réellement les dépôts associés, le code et la configuration utiles au périmètre avant de chiffrer. Cite les fichiers consultés et indique les ressources inaccessibles ; ne prétends jamais avoir fait une lecture ou un test non exécuté. Les images sont exclues.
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
