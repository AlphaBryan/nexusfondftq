---
name: Dragon Board
description: Tableau de bord local pour le travail Azure DevOps et les actions Copilot
colors:
  ground: "#0e1a2a"
  field: "#101f32"
  surface: "#192a3e"
  surface-hover: "#22364d"
  border: "#344a62"
  text: "#f0f5fc"
  text-secondary: "#bdcbdb"
  navigation: "#163253"
  navigation-active: "#274c79"
  action: "#2266ff"
  action-text: "#ffffff"
  brand-orange: "#ff714b"
  link: "#a8c4ff"
typography:
  headline:
    fontFamily: "IBM Plex Sans, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif"
    fontSize: "22px"
    fontWeight: 700
  body:
    fontFamily: "IBM Plex Sans, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "IBM Plex Sans, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif"
    fontSize: "11px"
    fontWeight: 600
rounded:
  card: "8px"
  navigation: "6px"
spacing:
  small: "8px"
  medium: "16px"
  large: "24px"
components:
  button-primary:
    backgroundColor: "{colors.action}"
    textColor: "{colors.action-text}"
  nav-item-active:
    backgroundColor: "{colors.navigation-active}"
    textColor: "{colors.action-text}"
    rounded: "{rounded.navigation}"
  card:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.text}"
    rounded: "{rounded.card}"
---

# Design System: Dragon Board

## Overview

Dragon Board est un espace de travail opérationnel : les tâches, les révisions et les actions restent faciles à repérer. La navigation marine, le bleu Nexus et une touche orange donnent une identité commune aux vues, sans remplacer les informations par des éléments décoratifs.

- Mode sombre par défaut et mode clair au choix.
- Surfaces bordées, typographie utilitaire et densité adaptée aux données.
- Les données manquantes ou partielles restent distinguables d'une valeur nulle.

## Colors

Le frontmatter décrit les couleurs du thème sombre. La navigation reste marine dans les deux thèmes ; le bleu sert aux actions et l'orange à des accents de marque. Les couleurs de statut accompagnent les libellés, sans être l'unique moyen de comprendre l'information.

Le thème clair remplace notamment le fond par `#f2f5fa`, les surfaces par `#fff`, le texte principal par `#16283d` et les liens par `#1c52c7`. Les deux thèmes sont définis par les variables de `public/style.css`.

## Typography

IBM Plex Sans est la police de contenu et de navigation ; IBM Plex Mono est utilisée notamment pour les identifiants et les données tabulaires. Les polices sont fournies localement avec des polices système en repli.

## Layout

La navigation occupe un rail de 240 px sur grand écran, avec une barre supérieure et une zone de travail fluide. Sur l'accueil, les indicateurs précèdent les éléments de travail et les demandes de révision ; les raccourcis Copilot et calendrier suivent. La grille se replie sur les écrans plus étroits et le rail devient une navigation à icônes sous 700 px.

## Elevation & Depth

Les surfaces et leurs bordures distinguent les groupes d'information. Les états de survol et de focus restent perceptibles dans les deux thèmes.

## Shapes

Les cartes utilisent principalement un rayon de 8 px ; les éléments de navigation sont légèrement moins arrondis. Les listes conservent leurs repères colorés et leurs libellés d'état.

## Components

- **Navigation** : sections regroupées, page active identifiée et focus visible ; les icônes conservent un nom accessible en mode compact.
- **Indicateurs** : valeurs lisibles, avec `—` si les données nécessaires sont incomplètes.
- **Listes et cartes** : titres, liens et états issus des données réelles ; la mise en page s'adapte aux petits écrans.
- **Actions** : boutons et champs utilisent les variables du thème ; les raccourcis ouvrent les parcours existants.
- **Thème** : le choix sombre ou clair est conservé localement lorsque le stockage est disponible.
- **Connexions** : les connexions et leurs actions précèdent les diagnostics locaux et l'organisation Azure DevOps, sans répéter les statuts des services. Aligner les cartes en grille compacte et adaptative, sans comprimer leurs contrôles.
- **Démarrage** : le logo officiel Dragon Slayers, fourni avec l'application, accompagne les vrais messages de chargement. Le flag Animations et la préférence système s'appliquent aussi au démarrage : la réduction des mouvements reste toujours prioritaire, sans exception pour le logo ou la barre. Les états de chargement restent visibles lorsque les animations s'arrêtent. En cas d'erreur, la scène devient statique.

## Do's and Don'ts

### Do:
- Préserver le contraste, le focus clavier et les noms accessibles dans les deux thèmes.
- Réutiliser les variables et composants existants pour garder une interface cohérente.
- Afficher explicitement les erreurs et les données partielles.

### Don't:
- Ne pas présenter de données fictives ou incomplètes comme des résultats réels.
- Ne pas faire dépendre la compréhension d'un état uniquement de sa couleur.
