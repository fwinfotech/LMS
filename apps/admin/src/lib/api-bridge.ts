import { type AuthBridge, createApiFetch } from './api';

// No-auth bridge until feature 007 supplies real sessions; tenancy CRUD is platform-admin for now.
const noAuth: AuthBridge = {
  getAccessToken: () => null,
  refresh: async () => false,
  onUnauthorized: () => undefined,
};

const baseUrl = import.meta.env.VITE_API_URL ?? 'http://localhost:3000';

export const apiFetch = createApiFetch(baseUrl, noAuth);
