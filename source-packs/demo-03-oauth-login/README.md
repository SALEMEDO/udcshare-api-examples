# Démo 03 — Connexion UDCShare (OAuth 2.0 / OpenID Connect)

Ce projet est un exemple autonome de connexion utilisateur « Continuer avec UDCShare ». Il utilise OAuth 2.0 Authorization Code Flow avec PKCE et OpenID Connect. Il ne demande aucune clé API et aucun scope fichiers.

## Configuration une seule fois

1. Dans UDCShare, créez un client OAuth pour votre application.
2. Consultez la documentation : https://udcshare.com/api/docs
3. Définissez dans votre serveur `APP_BASE_URL`. Le callback calculé est `{APP_BASE_URL}/auth/udcshare/callback`.
4. Enregistrez cette URI exacte une seule fois dans les URI de redirection autorisées du client OAuth UDCShare.
5. Copiez côté serveur le Client ID et le Client Secret OAuth dans `.env`. Ne mettez jamais le Client Secret dans le navigateur.

L'exemple ne présente aucun champ pour saisir l'URI à chaque connexion. Le backend la calcule à partir de `APP_BASE_URL` et l'utilise à l'autorisation et à l'échange de code.

## Démarrage

```bash
cp .env.example .env
npm install
npm start
```

Ouvrez `http://localhost:3000`. En développement local, configurez dans UDCShare une URI de callback HTTPS publique de test ou un tunnel HTTPS ; les URI autorisées doivent correspondre exactement.

## Flux et contrôles inclus

- state aléatoire et vérification au callback.
- nonce et vérification ID Token.
- PKCE S256.
- échange du code côté serveur.
- récupération JWKS et vérification de signature RS256.
- vérification issuer, audience, expiration, nonce et sujet.
- appel UserInfo et comparaison du `sub`.
- session serveur HttpOnly ; aucune clé secrète ni jeton n'est exposé au JavaScript navigateur.

Le magasin de session fourni par `express-session` est mémoire pour simplifier la démo. Remplacez-le par Redis ou PostgreSQL en production. Configurez HTTPS et une clé de session longue et aléatoire.

## Scopes

La démo demande uniquement `openid profile email`. Il n'y a aucune opération API fichiers dans ce projet. Pour une application qui doit aussi manipuler des fichiers, utilisez le modèle distinct OAuth + API de la démo 04.
