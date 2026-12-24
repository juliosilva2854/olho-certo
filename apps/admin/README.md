# Olho Certo — Painel master (desenvolvedor/vendedor)

Plataforma **separada** do sistema do cliente (`apps/web`): aqui o
dono do SaaS controla estabelecimentos, planos, assinaturas,
cobrança (simulada), notas, auditoria e "ver como" somente-leitura.

- Porta dev: **5174** (`npm run dev`), acessível também pelo IP da rede.
- Login próprio: só entra quem é admin da plataforma
  (`platform_role = 'admin'`, bootstrap por `PLATFORM_ADMIN_EMAILS`
  no `.env` da API). Não-admin é recusado no login, sem ver tela
  nenhuma; a API responde 404 em `/admin/*` para os demais.
- Sem `VITE_API_URL`, chama a API no mesmo host, porta 3333.
- Produção: hospedar em subdomínio próprio (ex.:
  `admin.olhocerto.com.br`), separado do `app.` do cliente — ver
  `docs/plataforma-vendedor.md` na raiz do projeto.

Componentes/identidade visual são cópias dos do `apps/web` (mesma
cara, deploy independente); ao mudar o design system, replique aqui.
