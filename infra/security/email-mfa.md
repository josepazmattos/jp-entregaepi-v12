# Código de acesso do JP EntregaEPI

O cliente web usa `AuthSessionValidity=15` no Cognito. Esse prazo se aplica aos desafios de entrada e não altera a validade dos tokens de uma sessão já iniciada, o intervalo do autenticador ou a exigência de autenticação recente de dez minutos para administrar certificados.

O corpo da mensagem `EmailMfaConfiguration.Message` corresponde a [email-mfa.html](email-mfa.html). O assunto é “JP EntregaEPI | Seu código de acesso”. O Cognito substitui `{####}` pelo código de seis dígitos. O assunto não contém o código. A configuração do Cognito é administrada separadamente da publicação do site. Ao alterar o prazo, mantenha o modelo e a ajuda de entrada em `assets/security.js` alinhados com o valor efetivo do cliente.
