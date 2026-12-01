# PROMPT IA — Recréer une connexion « Continuer avec UDCShare » (démo 03)

Tu dois construire un nouveau projet autonome de connexion avec UDCShare en OAuth 2.0 / OpenID Connect. Ne copie pas le projet NOVATECH, ne cherche pas à le récupérer et ne demande pas son code source. Ce prompt doit suffire pour définir le projet ; utilise les sources officielles UDCShare pour confirmer chaque détail technique.

## Recherche documentaire obligatoire

- Ouvre https://udcshare.com/api/docs et trouve la section OAuth 2.0 / OpenID Connect.
- Vérifie les endpoints authorize, token, userinfo, JWKS et logout/revocation s'ils sont documentés.
- Vérifie le format de l'ID Token, l'algorithme de signature accepté, l'issuer, les claims obligatoires et les durées.
- Consulte la Developer Console UDCShare pour créer un client OAuth, vérifier les URI de redirection autorisées et identifier les scopes permis.
- Ne fabrique pas de scopes ni d'URL. Si un endpoint ou un claim n'est pas décrit, signale-le.

## Objectif exact

Créer le bouton « Continuer avec UDCShare » pour qu'un utilisateur du site puisse s'authentifier avec son compte UDCShare et partager seulement les informations de profil qu'il accepte. L'application doit récupérer et afficher l'identité confirmée et conserver une session locale sécurisée.

## Règles de sécurité

- Utilise Authorization Code Flow avec PKCE S256 si confirmé par la documentation.
- Génère et vérifie state et nonce.
- Calcule l'URI callback côté serveur à partir de l'URL canonique de l'application. Cette URI doit être enregistrée une seule fois dans le client OAuth UDCShare ; ne demande pas au visiteur de la ressaisir.
- Le Client Secret reste dans les variables d'environnement du backend.
- Vérifie la signature ID Token avec les clés JWKS UDCShare ; vérifie issuer, audience, expiration, nonce et subject.
- Appelle UserInfo avec le jeton d'accès et vérifie que son `sub` est identique à celui de l'ID Token.
- N'invente jamais une identité à partir d'un paramètre navigateur. Ne stocke pas les jetons dans localStorage.
- Demande seulement les scopes nécessaires à l'identité : `openid profile email`, sauf si la documentation impose autre chose.
- Ne demande pas de scope `files:*`, de clé API ou d'accès Google Drive dans cette démo OAuth-only.

## Livrables

- Frontend HTML/CSS/JavaScript indépendant.
- Backend Node.js/Express avec routes login, callback, session, `/api/me` et logout.
- `.env.example`, SQL facultatif pour relier le `sub` OIDC à un compte local, README de configuration et tests du callback.
- Flux mobile-responsive avec états de chargement, erreur, annulation et session expirée.
- Vérification réelle contre UDCShare ; aucun faux login simulé.

L'application doit être simple à comprendre : une identité OAuth, pas une connexion API fichiers. Explique clairement où enregistrer l'URI callback une fois dans UDCShare et comment le backend la calcule automatiquement.
