/** @type {import('tailwindcss').Config} */
const defaultTheme = require('tailwindcss/defaultTheme');

const brand = {
  DEFAULT: '#1f7fb6',
  light: '#d9ecf7',
};

module.exports = {
  content: ['./src/**/*.{html,ts,tsx,vue}'],
  darkMode: ['class', '[data-theme="dark"]'],
  theme: {
    extend: {
      colors: {
        brand,
        primary: 'var(--color-primary)',
        surface: 'var(--color-surface)',
      },
      fontFamily: {
        sans: ['Inter', ...defaultTheme.fontFamily.sans],
        display: ['"Acme Display"', 'Georgia', 'serif'],
      },
      borderRadius: ({ theme }) => ({
        card: '12px',
        panel: theme('borderRadius.card'),
      }),
      boxShadow: {
        overlay: '0 8px 24px -4px rgb(30 27 22 / 0.24)',
      },
      spacing: {
        18: '4.5rem',
      },
      transitionDuration: {
        slow: '300ms',
      },
    },
  },
  plugins: [],
};
