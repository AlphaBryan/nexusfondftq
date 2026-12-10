---
name: Dragon Slayers Board
description: Tableau de bord d'operations local pour Nexus Innovation / Fonds FTQ — vue Azure DevOps et actions Copilot CLI en un clic
colors:
  ground: "#15171a"
  rail: "#0f1113"
  raised: "#1b1e22"
  raised-elevated: "#20242a"
  border: "#2a2e34"
  border-soft: "#1f2328"
  text: "#e9e7e1"
  text-dim: "#9b9fa6"
  text-faint: "#6c7076"
  interactive: "{colors.text}"
  status-critical: "#d8604a"
  status-critical-ink: "#3a1711"
  status-attention: "#e8a23c"
  status-attention-ink: "#3a2a10"
  status-new: "#5b9fd6"
  status-new-ink: "#122235"
  status-healthy: "#5fae7a"
typography:
  display:
    fontFamily: "IBM Plex Mono, ui-monospace, SFMono-Regular, Consolas, monospace"
    fontSize: "26px"
    fontWeight: 600
    lineHeight: 1.1
  headline:
    fontFamily: "IBM Plex Sans, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif"
    fontSize: "19px"
    fontWeight: 700
    letterSpacing: "-0.01em"
  body:
    fontFamily: "IBM Plex Sans, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "IBM Plex Sans, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif"
    fontSize: "11px"
    fontWeight: 600
    letterSpacing: "0.06em"
rounded:
  sm: "3px"
  md: "6px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "16px"
  lg: "24px"
components:
  button-primary:
    backgroundColor: "{colors.interactive}"
    textColor: "{colors.ground}"
    rounded: "{rounded.md}"
    padding: "8px 14px"
  button-secondary:
    backgroundColor: "{colors.raised}"
    textColor: "{colors.text}"
    rounded: "{rounded.md}"
    padding: "8px 14px"
  nav-item-active:
    backgroundColor: "{colors.raised}"
    textColor: "{colors.text}"
  strip-clip-critical:
    backgroundColor: "{colors.status-critical}"
  strip-clip-attention:
    backgroundColor: "{colors.status-attention}"
  strip-clip-new:
    backgroundColor: "{colors.status-new}"
---

# Design System: Dragon Slayers Board

## Overview

**Creative North Star: "La Rangée" (The Strip Rack)**

Dragon Slayers Board emprunte au rack de bandes de progression de vol des tours de contrôle aérien : chaque élément de travail est une bande dans un rack, et son état se lit à la couleur du taquet qui la tient — jamais à un badge décoratif posé dessus. Le système refuse l'arrangement par défaut des dashboards générés par IA (tuiles arrondies à icône-pastille, badges colorés flottants, un accent qui n'a aucun rapport avec les données) : ici, la couleur ne fait jamais de la décoration, elle porte toujours un sens — l'état d'un élément de travail, et rien d'autre.

C'est un outil d'opérations, pas un produit de persuasion : densité et lisibilité priment sur l'expression. Surfaces plates sans ombre, chiffres réellement tabulaires, une seule famille de traits pour les icônes (dessinées à la main, jamais d'émoji). Le ton des composants est précis et sans décor — chaque élément gagne sa place par la fonction, jamais par l'ornement.

**Key Characteristics:**
- Fond charcoal/graphite sombre, jamais de blanc pur ni de dégradé.
- Trois couleurs réservées exclusivement au sens des données (critique / à surveiller / récent) — jamais utilisées comme accent générique.
- Un accent d'interaction neutre (hors-couleurs-de-statut) pour tout ce qui est action/sélection/focus.
- Chiffres en police mono tabulaire partout où une donnée est comptée ou mesurée.
- Hiérarchie typographique portée par le poids et la casse, pas par une prolifération de tailles.

## Colors

La palette est volontairement restreinte : des neutres charcoal pour la structure, et trois couleurs exclusivement réservées à l'état des données.

### Primary
- **Interactive Off-White** (#e9e7e1) : la seule couleur d'action générique — boutons primaires, focus clavier, curseur de saisie, liens, icône de nav active. N'est jamais un indicateur de statut.

### État des données (rôle dédié, jamais générique)
- **Taquet Critique** (#d8604a) : élément sans activité depuis 14 jours ou plus — "a besoin d'attention immédiate".
- **Taquet À Surveiller** (#e8a23c) : élément sans activité depuis 7 à 13 jours.
- **Taquet Récent** (#5b9fd6) : élément modifié il y a moins de 48 heures.
- **Vert Sain** (#5fae7a) : réservé aux tuiles KPI en bon état (actuellement non affiché par défaut, disponible pour un futur indicateur "sain").

### Neutral
- **Ground Charcoal** (#15171a) : fond de page.
- **Rail Charcoal Profond** (#0f1113) : fond de la sidebar, légèrement plus sombre que le fond principal.
- **Raised Surface** (#1b1e22) : fond des tuiles, du rack, des cartes.
- **Raised Surface Elevated** (#20242a) : survol de ligne, scrollbar.
- **Border** (#2a2e34) / **Border Soft** (#1f2328) : séparateurs — border pour les contours de blocs, border-soft pour les séparateurs internes de lignes.
- **Text** (#e9e7e1) : texte principal, chaud et légèrement cassé plutôt que blanc pur.
- **Text Dim** (#9b9fa6) : texte secondaire (libellés de tuiles, cellules de données secondaires).
- **Text Faint** (#6c7076) : texte tertiaire (libellés de groupe de navigation, en-têtes de colonnes).

### Named Rules
**La Règle de la Donnée Seule.** Les trois couleurs de statut (critique / à surveiller / récent) ne décorent jamais un bouton, un lien, un focus ou une sélection de navigation. Si une couleur n'encode pas un état réel d'un élément de travail, c'est `--interactive` (neutre) ou un gris de la famille `--text-*`, jamais une couleur de statut.

## Typography

**Display Font:** IBM Plex Mono (ui-monospace, SFMono-Regular, Consolas, monospace)
**Body Font:** IBM Plex Sans (-apple-system, BlinkMacSystemFont, Segoe UI, sans-serif)

**Character:** Une paire utilitaire et sans affectation — Plex Sans pour la prose et les contrôles, Plex Mono réservé aux données chiffrées (jamais comme costume "technique" décoratif). Auto-hébergées en `woff2`, jamais une police système en secours visible.

### Hierarchy
- **Display** (600, 26px, 1.1) : les grands nombres des tuiles KPI, toujours en mono tabulaire.
- **Headline** (700, 19px) : titre de page (`h1`).
- **Body** (400, 13px, 1.5) : tout le texte de contenu — navigation, boutons, champs, cellules de rack, états vides.
- **Label** (600, 11px, lettre-espacée 0.06em) : libellés de groupe de nav, en-têtes de colonnes de rack, libellés de tuiles, compteurs.

### Named Rules
**La Règle du Rang par le Poids.** La hiérarchie entre deux textes du même registre (ex. un titre de section et un item de navigation) se joue au poids et à la casse, jamais à une taille intermédiaire inventée. Échelle fermée à 4 crans : 11 / 13 / 19 / 26px — aucune valeur en dehors de cette liste.

## Layout

Coquille fixe à deux colonnes : une sidebar (`232px`, repliable à icônes seules sous `700px`) et une zone de contenu fluide. Les tuiles KPI s'alignent en grille de 4 colonnes (2 sous `860px`, 1 sous `700px`). Le rack de données est une liste dense à lignes de `1px` de séparation, sans espacement généreux entre lignes — la densité prime sur le confort visuel, cohérent avec un outil d'opérations consulté plusieurs fois par jour.

## Elevation & Depth

Système entièrement plat : aucune ombre portée nulle part dans l'interface. La profondeur se lit par la teinte de fond (`--ground` → `--raised` → `--raised-elevated`) et par les bordures `1px`, jamais par un `box-shadow`.

### Named Rules
**La Règle du Plat par Défaut.** Aucun `box-shadow` n'apparaît dans le système. Une surface se distingue par sa teinte de fond et sa bordure, jamais par une ombre.

## Shapes

Rayon de coin modeste et constant : `3px` pour les petits éléments (badge, scrollbar), `6px` pour les blocs (tuiles, rack, cartes, boutons, champs). Pas de coins pointus (0px) ni arrondis prononcés (>8px) nulle part — cohérent avec le registre "précis, sans décor".

## Components

### Buttons
- **Shape:** rayon `6px` constant.
- **Primary:** fond `--interactive` (off-white #e9e7e1), texte `--ground` (inversé, foncé sur clair) — jamais une couleur de statut.
- **Secondary:** fond `--raised`, texte `--text`, bordure `--border`.
- **Hover / Focus:** `filter: brightness(1.06)` au survol du primaire ; `:focus-visible` affiche un contour `2px` en `--interactive`, jamais une couleur de statut.

### Cards / Containers
- **Corner Style:** `6px`.
- **Background:** `--raised`.
- **Shadow Strategy:** aucune (voir Elevation & Depth).
- **Border:** `1px solid --border`.
- **Internal Padding:** `14–20px` selon le bloc.

### Inputs / Fields
- **Style:** fond `--rail` (plus sombre que la carte qui les contient), bordure `1px solid --border`, rayon `6px`.
- **Focus:** bordure et curseur de saisie passent à `--interactive` ; jamais une couleur de statut.

### Navigation
- Sidebar fixe, groupée par section (libellés en casse `Label`, `--text-faint`). Item inactif : `--text-dim`. Survol/actif : fond `--raised`, texte `--text`, icône passant à `--interactive` sur l'item actif (jamais un trait coloré sur le bord — voir la règle ci-dessous). Sous `700px`, la sidebar se replie en icônes seules.

### La Bande de Rack (composant signature)
Chaque ligne du rack (élément de travail ou pull request) porte un vrai taquet structurel : un élément `div` plein, `6px` de large, étiré sur toute la hauteur de la ligne, coloré selon l'état réel de la donnée (critique / à surveiller / récent / neutre). Ce n'est jamais une bordure, une ombre interne ou un pseudo-élément simulant une barre — c'est un enfant flex réel avec sa propre largeur, parce que c'est un objet (le taquet physique d'une bande de progression de vol), pas une décoration. Le libellé d'état à côté reste un texte simple, sans icône ni pastille redondante : le signal de couleur ne vit qu'à un seul endroit.

## Do's and Don'ts

### Do:
- **Do** réserver `--amber` / `--red` / `--blue` exclusivement à l'état réel d'un élément de travail (tuiles KPI d'alerte, taquets de rack).
- **Do** utiliser `--interactive` pour toute action générique (bouton primaire, focus, curseur, lien, sélection de navigation).
- **Do** afficher tout nombre compté ou mesuré en `IBM Plex Mono` avec `font-variant-numeric: tabular-nums`.
- **Do** construire un taquet d'état comme un vrai élément structurel (largeur fixe, couleur de fond), jamais comme une bordure ou une ombre interne.
- **Do** porter la hiérarchie de rang par le poids/la casse, en restant dans l'échelle fermée à 4 tailles.

### Don't:
- **Don't** réutiliser une couleur de statut (`--amber`/`--red`/`--blue`) comme accent de marque, de focus ou de bouton générique.
- **Don't** ajouter une barre sur un bord via `border-left`, `box-shadow: inset` ou un pseudo-élément pour simuler un indicateur — c'est l'anti-pattern "side-tab" que le détecteur du projet signale.
- **Don't** utiliser un emoji ou un glyphe Unicode comme icône — le système a sa propre famille de traits authentiques.
- **Don't** introduire une ombre portée (`box-shadow` non-nul) nulle part dans l'interface.
- **Don't** ajouter une taille de police en dehors de l'échelle `11 / 13 / 19 / 26px`.
