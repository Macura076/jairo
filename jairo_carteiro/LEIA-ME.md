# Carteiro do Jairo

Entrega as mensagens entre o app do celular e o Jairo do computador, que se ligam a ele por WebSocket. É um Worker
do Cloudflare com um Durable Object por computador. As mensagens chegam cifradas e ele não tem a chave.

## Testar no PC

```
node --test
```

O teste sobe uma cópia local na porta 8797. Não precisa de conta.

## Publicar

```
npx wrangler login
npx wrangler deploy
npx wrangler secret put CHAVE_PC
```

`CHAVE_PC` é uma senha longa e aleatória. O mesmo valor vai em `JAIRO_REMOTO_CHAVE`, no `.env` do Jairo. Depois,
ponha o endereço do carteiro em `JAIRO_REMOTO_URL` e no `connect-src` do `vercel.json` do app.

## Regras

- Só entra como computador quem tem a `CHAVE_PC` e o segredo daquela sala.
- Só entra como celular quem o computador permitiu, a partir do endereço em `ORIGENS`.
- Mensagem grande demais, em excesso ou fora do formato derruba a conexão.
- Nada é guardado além da lista de celulares permitidos (só o resumo da senha de cada um).
