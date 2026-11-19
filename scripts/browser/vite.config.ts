import { defineConfig, mergeConfig } from 'vite';
import { fileURLToPath } from 'node:url';
import base from '../../vite.config';

export default defineConfig(async environment => mergeConfig(await base(environment),{
  resolve:{alias:[
    {find:/^(?:\.\.\/)+services\/premium$/,replacement:fileURLToPath(new URL('./premiumFixture.ts',import.meta.url))},
    {find:/^(?:\.{1,2}\/)+(?:services\/)?supabase$/,replacement:fileURLToPath(new URL('./supabaseFixture.ts',import.meta.url))}
  ]},
  server:{hmr:false,watch:null}
}));
