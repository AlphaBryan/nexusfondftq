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

<!-- impeccable:design-map -->
Name: Dragon Board
Colors: ground #0e1a2a, field #101f32, surface #192a3e, surface-hover #22364d, border #344a62, text #f0f5fc, text-secondary #bdcbdb, navigation #163253, navigation-active #274c79, action #2266ff, action-text #ffffff, brand-orange #ff714b (+1 more in the frontmatter)
Fonts: IBM Plex Sans (headline, body, label)
Spacing: small 8px, medium 16px, large 24px
Radius: card 8px, navigation 6px
Don't:
- Ne pas présenter de données fictives ou incomplètes comme des résultats réels.
- Ne pas faire dépendre la compréhension d'un état uniquement de sa couleur.
Do:
- Préserver le contraste, le focus clavier et les noms accessibles dans les deux thèmes.
- Réutiliser les variables et composants existants pour garder une interface cohérente.
- Afficher explicitement les erreurs et les données partielles.
- Aligner les cartes en grilles compactes et adaptatives sans comprimer leurs contrôles.
Map: public/style.css
Full: .impeccable/design-full.md (read a section when you need its detail)
