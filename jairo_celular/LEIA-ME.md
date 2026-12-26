# Jairo no celular

App web de conversa por voz com a mesma IA do Jairo do PC. No modo Computador, o que a pessoa fala vai
para o Jairo do PC, pelo carteiro (pasta `jairo_carteiro`), cifrado de ponta a ponta.

## Testar no PC

```
node dev/server.js
```

Abra http://localhost:4330 e use a chave de teste `gsk_teste-local-do-jairo-celular`. O servidor de teste troca
essa chave pela do `.env` do `jairo_new` na hora de chamar o Groq. No site publicado ela não funciona.

Para rodar os testes: `node --test`

Para testar o modo Computador, deixe o carteiro local na porta 8797 (`npx wrangler dev --port 8797`) e o Jairo em
modo simulado (veja o LEIA-ME do `jairo_remoto`).

## Conexão com o computador

O QR code do painel abre o app com um convite no endereço, que é apagado da barra na hora. O convite vale uma vez.
Depois, o celular guarda a própria chave no IndexedDB, em um formato que a página usa mas não consegue ler.
O endereço do carteiro precisa estar no `connect-src` do `vercel.json`.

## Chave do Groq

Cada pessoa cola a própria chave na primeira tela e gasta o próprio limite. A chave fica em um cookie do aparelho
que a página não consegue ler. O servidor só repassa ao Groq: não guarda nem registra.

## Publicar na Vercel

```
npx vercel deploy --prod
```

Nenhuma variável é obrigatória. As opcionais estão no `.env.exemplo`.

## Pastas

- `public/`: tela, voz e ícones
- `api/`: chave, conversa e transcrição
- `lib/`: persona, cliente do Groq e leitura da chave
- `dev/` e `tests/`: só para o PC, não são publicados
