import { fonts, lightColors, radii } from './tokens';

/** Tailwind / NativeWind preset so web and native resolve identical tokens (Art. XVI, single source). */
export const lumenPreset = {
  theme: {
    extend: {
      colors: { ...lightColors },
      borderRadius: {
        md: `${radii.md}px`,
        lg: `${radii.lg}px`,
        xl: `${radii.xl}px`,
        pill: '999px',
      },
      fontFamily: {
        body: [fonts.body],
        display: [fonts.display],
        mono: [fonts.mono],
      },
    },
  },
} as const;
