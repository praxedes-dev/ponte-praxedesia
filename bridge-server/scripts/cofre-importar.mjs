#!/usr/bin/env node
/**
 * Traz para o cofre os logins da extensao antiga "PJe - login automatico" (ligada no mesmo perfil do Chrome).
 * A copia e de extensao para extensao: aqui so chegam os nomes. Login que ja existe no cofre nao e trocado.
 *   node scripts/cofre-importar.mjs [--ver] [--perfil trabalho]      --ver: mostra o que viria, sem gravar
 */
import { randomUUID } from 'node:crypto';
import { BridgeLink } from '../src/hub.js';
import { getToken } from '../src/token.js';

const perfil = process.argv.includes('--perfil') ? process.argv[process.argv.indexOf('--perfil') + 1] : undefined;
const link = new BridgeLink({ clientId: `importar-${randomUUID().slice(0, 6)}`, name: 'cofre-importar', token: getToken() });
if (perfil) link.usarPerfil(perfil);
try {
  await link.start();
  for (const fim = Date.now() + 70_000; !(await link.estado()).extensaoConectada && Date.now() < fim;) await new Promise((r) => setTimeout(r, 1000));
  console.log(JSON.stringify(await link.send('cap_cofre_importar_admin', { params: { so_ver: process.argv.includes('--ver') } }, 30_000), null, 1));
} catch (err) { console.error(`nao trouxe: ${err.message}`); process.exitCode = 1; } finally { await link.parar(); }
process.exit(process.exitCode ?? 0);
