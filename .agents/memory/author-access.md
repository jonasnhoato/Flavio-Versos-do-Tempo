---
name: Publicação do autor
description: Limite de segurança da primeira versão e compromisso de acesso exclusivo.
---
Não tornar a edição pública, nem na prévia. O usuário exigiu que adicionar, editar, excluir e reorganizar os poemas sejam ações exclusivas do autor, com acesso por e-mail e senha.

**Why:** É um blog de um único autor; habilitar escrita sem autorização permitiria que visitantes alterassem os poemas.

**How to apply:** Não usar a primeira conta cadastrada como proprietária. A identidade do autor deve ser indicada explicitamente pelo responsável pelo blog. Leitura e compartilhamento devem continuar públicos; nenhuma tela de demonstração pode funcionar como autorização.

Manter retirados a página e os links de cadastro público do blog; preservar o login e a recuperação de senha.

**Why:** O usuário escolheu manter apenas o login depois de configurar o acesso do autor.

**How to apply:** Não reintroduzir cadastro na interface ao atualizar os componentes de autenticação. Isso não significa que o cadastro foi desativado no provedor; a autorização exclusiva do autor continua sendo uma regra do servidor.

O usuário testou e confirmou que os controles de edição e exclusão atendem ao pedido na prévia.

**Why:** confirmação explícita do usuário após testar o fluxo.

**How to apply:** Preserve essa experiência ao alterar as ferramentas do autor; não exponha ações de escrita a visitantes.