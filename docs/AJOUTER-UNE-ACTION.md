# Ajouter une action Copilot

`hub.actions.yaml` est la source de vérité des actions. Une action décrit son formulaire, son prompt, les outils autorisés et les commandes de pile permises.

1. Ajoute une action avec un `id` unique en kebab-case.
2. Déclare uniquement les champs et outils nécessaires. Les permissions sont explicites; ne contourne jamais les validations avec `--allow-all`, `--yolo` ou des chemins génériques.
3. Rédige un prompt précis et inclus les critères de validation attendus.
4. Exécute `npm test` et `npm run typecheck`.
5. Vérifie l'aperçu de commande dans le hub avant de démarrer la session.

Les tests du schéma valident le fichier YAML et rejettent les permissions globales dangereuses. Ne demande pas à l'action de committer ou de pousser sans une intention explicite de l'utilisateur.
