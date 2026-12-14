/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_ENGINEERSQUARE_OFFERS_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
