import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import { brand } from '@/lib/brand';
import en from './locales/en.json';

void i18n.use(initReactI18next).init({
  resources: { en: { translation: en } },
  lng: 'en',
  fallbackLng: 'en',
  // Product names come from the brand: {{app}} is the full name, {{product}} the short one.
  interpolation: {
    escapeValue: false,
    defaultVariables: { app: brand.name, product: brand.shortName },
  },
});

export default i18n;
