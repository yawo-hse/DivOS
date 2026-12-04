// Снимает ?v=… с импортов (кэш-баст в браузере). Node иначе ищет файл «ragdoll.js?v=m107».
import { register } from 'node:module';

register(new URL('./strip-query-hook.mjs', import.meta.url), import.meta.url);
