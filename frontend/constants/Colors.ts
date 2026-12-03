const purpPrimary = '#B072BB';
const purpAccent = '#49264F';
const darkBg = '#0A0A0A';
const cardBg = '#1A1A1A';

const tintColorLight = purpPrimary;
const tintColorDark = purpPrimary;

export default {
  light: {
    text: '#000',
    background: '#fff',
    tint: tintColorLight,
    tabIconDefault: '#999',
    tabIconSelected: tintColorLight,
  },
  dark: {
    text: '#EBEBEB',
    background: darkBg,
    tint: tintColorDark,
    tabIconDefault: '#858585',
    tabIconSelected: purpPrimary,
    card: cardBg,
    border: '#2A2A2A',
    purp: purpPrimary,
    purpAccent: purpAccent,
    success: '#00D66F',
    danger: '#FF3B5C',
    warning: '#D4AF37',
    statUp: '#4CAF50',
    statDown: '#DE6170',
    textPrimary: '#EBEBEB',
    // Secondary text tiers. Both pass WCAG AA (4.5:1) on #0A0A0A, #1A1A1A and #242424;
    // pinned by constants/__tests__/Colors.test.ts.
    textSecondary: 'rgba(255,255,255,0.7)',
    textMuted: 'rgba(255,255,255,0.5)',
  },
};
