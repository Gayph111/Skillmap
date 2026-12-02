import {defineConfig,globalIgnores} from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTs from 'eslint-config-next/typescript';
export default defineConfig([...nextVitals,...nextTs,globalIgnores(['.next/**','node_modules/**','data/**']),{rules:{'@typescript-eslint/no-explicit-any':'off','@typescript-eslint/no-unused-vars':'off','@next/next/no-html-link-for-pages':'off','@next/next/no-img-element':'off','react-hooks/set-state-in-effect':'off','react-hooks/refs':'off','react-hooks/purity':'off'}}]);
