---
name: analyse-azure-function
description: Compléter la préparation d'une tâche susceptible de concerner Azure Functions.
disable-model-invocation: true
---

# Analyse Azure Function

Le titre suggère une Azure Function sans le prouver. Vérifie la pertinence à
partir de la tâche et des fichiers réellement consultés ; signale toute
incertitude. Pour le périmètre demandé, examine lorsque pertinent les
déclencheurs, bindings, contrats, configuration et dépendances. Vérifie les
chemins d'erreur, délais, reprises et effets des doublons, ainsi que les tests
adaptés. Ne suppose ni langage, ni infrastructure, et n'expose aucun secret.
Ces consignes complètent le volet courant sans changer son format de réponse,
son périmètre ni les restrictions et permissions du hub.
Pour l'implémentation et la revue, examine les conséquences sur les contrats et
les déclencheurs existants et propose des tests ciblés sur les changements.
