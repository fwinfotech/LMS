# Contract — Design Token Names (client artifact)

The single style vocabulary every web (and future mobile) component consumes. Emitted as CSS custom
properties `--nf-<name>`; referenced via `t.<name>` / `var(--nf-<name>)`. Every **themed** token name
exists in BOTH `light` and `dark` (token-name parity invariant).

## Themed (value differs per theme)
- color: `bg`, `surface`, `surfaceAlt`, `border`, `text`, `textMuted`, `accent`, `accentText`,
  `danger`, `dangerText`, `success`, `warning`, `focusRing`, `overlay`
- elevation: `elevation0`, `elevation1`, `elevation2`

## Static (theme-independent)
- space: `space0`..`space6`
- radius: `radiusSm`, `radiusMd`, `radiusLg`, `radiusFull`
- typography: `fontXs`, `fontSm`, `fontMd`, `fontLg`, `fontXl`
- z-index: `zBase`, `zNav`, `zOverlay`, `zModal`, `zToast`

## Guarantees
- WCAG 2.1 AA: text/UI foreground-background pairs meet 4.5:1 (normal) / 3:1 (large/UI) in every theme
  (contrast unit test).
- No component carries a raw hex color in a style prop (ESLint `novaflow/no-style-literals` + test).
