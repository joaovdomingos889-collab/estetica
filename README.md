# Estética Meu Realce — Site, Agendamento Online e Painel

Site da Estética Meu Realce (Cristiana Santos): procedimentos, agendamento online pelo link, agenda, clientes e financeiro. Os dados ficam no Supabase.

## ▶️ Links

- Site: **https://joaovdomingos889-collab.github.io/estetica/**
- Link de agendamento para clientes: **https://joaovdomingos889-collab.github.io/estetica/agendar.html**
- Agenda (somente administração): **https://joaovdomingos889-collab.github.io/estetica/agenda.html**

## 🔐 Painel administrativo

Clique no cadeado no topo do site e entre com o **e-mail e a senha** da conta de administradora criada no Supabase.

Para dar acesso a outra pessoa:
1. Supabase → **Authentication → Users → Add user**: crie o usuário com e-mail e senha.
2. Supabase → **SQL Editor**: `insert into public.admins (email) values ('email@exemplo.com') on conflict do nothing;`

Para remover o acesso, apague o e-mail da tabela `admins`.

## 🗄️ Banco de dados (Supabase)

- `services/config.js`: URL do projeto e chave **publicável** (pode ficar no site; nunca coloque a chave secreta/service_role).
- `supabase/schema.sql`: tabelas, regras de segurança (RLS) e funções. Visitantes só leem a vitrine e os horários ocupados (sem dados pessoais). O agendamento é validado no servidor, então dois agendamentos no mesmo horário são recusados.
- Com `config.js` vazio, o site roda em modo demonstração (dados só no navegador, senha `admin123`).

## 💻 Rodar no computador

```bash
python -m http.server 8080
```
Depois abra http://localhost:8080

## 📁 Estrutura

```
index.html / app.js / styles.css   Site + painel administrativo
agendar.html                       Link de agendamento (abre só o formulário)
agenda.html / agenda.js / .css     Agenda por dia e semana (somente admin)
services/api.js                    Camada de dados (local ou Supabase)
services/config.js                 Configuração do Supabase
supabase/schema.sql                Script do banco de dados
img/                               Imagens da clínica
```
