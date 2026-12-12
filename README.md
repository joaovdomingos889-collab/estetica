# Clínica de Estética — Site + Agendamento + Painel Admin

Aplicação web white-label para clínicas de estética: landing page, agendamento online com WhatsApp, cupons de desconto e painel administrativo completo.

## ▶️ Ver online

Depois que o GitHub Pages for ativado, o site fica disponível em:

`https://SEU-USUARIO.github.io/clinica-estetica/`

## 💻 Executar no computador

1. Clique em **Code → Download ZIP** e extraia.
2. Abra o arquivo `index.html` com dois cliques.

Não precisa instalar nada.

## 🔐 Painel administrativo

Clique no ícone de cadeado no topo do site.
Senha padrão: **admin123** (altere em *Configurações*).

## 📁 Estrutura

```
index.html        Estrutura da página
styles.css        Estilos (cores em variáveis CSS para white-label)
app.js            Lógica do site, agendamento e painel
services/api.js   Camada de dados (localStorage) pronta para trocar por uma API/banco
```

## ⚠️ Observações

- Os dados ficam salvos no navegador (`localStorage`). Cada aparelho tem sua própria agenda até a integração com um banco de dados (SQL Server / PostgreSQL) via `services/api.js`.
- A senha do painel é apenas para demonstração; em produção use autenticação no servidor.
- As fotos de exemplo vêm do Unsplash — troque pelas fotos reais da clínica no painel.
