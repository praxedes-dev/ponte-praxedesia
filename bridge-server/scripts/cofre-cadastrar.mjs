#!/usr/bin/env node
/**
 * Cadastra um login no cofre da extensao, de longe. Os valores vem de ARQUIVO (nunca da linha de comando, que fica no
 * historico) e vao direto para a extensao. So cria: nao le, nao troca e nao apaga login que ja existe.
 *
 *   node scripts/cofre-cadastrar.mjs --nome GitHub --site github.com --usuario-de u.txt --senha-de s.txt --2fa-de t.txt
 *   [--perfil trabalho] [--sem-auto] [--so-meu] [--so-codigo]
 *   --sem-auto: nao entra sozinho; --so-meu: agente nao usa; --so-codigo: so o 2 fatores, a entrada e com o dono
 */
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { BridgeLink } from '../src/hub.js';
import { getToken } from '../src/token.js';

const arg = (n) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : undefined; };
const tem = (n) => process.argv.includes(`--${n}`);
const deArquivo = (n) => { const f = arg(n); return f ? readFileSync(f, 'utf8').replace(/\r?\n$/, '') : undefined; };

const nome = arg('nome');
const sites = (arg('site') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
if (!nome || !sites.length) { console.error('informe --nome e --site'); process.exit(2); }
const link = new BridgeLink({ clientId: `cofre-${randomUUID().slice(0, 6)}`, name: 'cofre-cadastrar', token: getToken() });
if (arg('perfil')) link.usarPerfil(arg('perfil'));
try {
  await link.start();
  for (const fim = Date.now() + 70_000; !(await link.estado()).extensaoConectada && Date.now() < fim;) await new Promise((r) => setTimeout(r, 1000));
  const r = await link.send('cap_cofre_cadastrar_admin', {
    params: { nome, sites, usuario: deArquivo('usuario-de'), senha: deArquivo('senha-de'), totp: deArquivo('2fa-de'), auto: !tem('sem-auto'), agente: !tem('so-meu'), soCodigo: tem('so-codigo') },
  }, 20_000);
  console.log(`guardado: ${r.nome} (${r.sites.join(', ')})${r.temSenha ? ', senha' : ''}${r.temCodigo ? ', 2 fatores' : ''}`);
} catch (err) { console.error(`nao guardei: ${err.message}`); process.exitCode = 1; } finally { await link.parar(); }
process.exit(process.exitCode ?? 0);
