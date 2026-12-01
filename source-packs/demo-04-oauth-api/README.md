# Démo 04 — OAuth 2.0 + API fichiers UDCShare

Cette démo associe deux mécanismes distincts : OAuth / OpenID Connect pour authentifier l'utilisateur et une ressource API fichiers UDCShare pour lire, envoyer et supprimer des documents.

## Avant le lancement

1. Consultez https://udcshare.com/api/docs et les sections OAuth / OpenID Connect et API fichiers par projet.
2. Dans la Developer Console UDCShare, créez un projet configuré en mode **OAuth + API** et activez l'API fichiers.
3. Créez un client OAuth lié à ce même projet.
4. Le callback calculé par le serveur est `{APP_BASE_URL}/auth/udcshare/callback`. Enregistrez cette URI exacte une seule fois sur le client OAuth UDCShare.
5. Associez la ressource API au client OAuth et activez les scopes requis : `openid profile email files:read files:write files:delete`.
6. Générez la clé API privée de cette ressource. Elle est distincte du Client Secret OAuth.

Le serveur vérifie la relation entre le client OAuth, le projet et la ressource API via `POST /oauth/client/verify`, puis vérifie `api_client_id` et la clé API sur `GET /apps/{clientId}/verify`. Cette vérification est exposée sur `/health/udcshare`.

## Démarrage

```bash
cp .env.example .env
npm install
npm start
```

Ouvrez `http://localhost:3000`. Le serveur calcule le callback depuis `APP_BASE_URL`. Il ne demande pas au visiteur de ressaisir l'URI.

## Identifiants : ne pas confondre

- **Client ID OAuth** : identifie le client OAuth.
- **Client Secret OAuth** : authentifie ce client auprès du serveur OAuth.
- **api_client_id** : identifie la ressource API fichiers.
- **Clé API privée** : autorise les opérations API sur cette ressource.

Les quatre valeurs ont des rôles distincts. Les deux secrets restent côté serveur. Le navigateur ne reçoit que les réponses utiles de l'application.

## Identité externe et stockage

L'exemple dérive un `X-External-User-ID` opaque et stable à partir du `sub` OIDC vérifié. Pour un Drive individuel, liez chaque identité au consentement et à l'espace Drive correspondant. Pour un Drive entreprise partagé, choisissez plutôt une identité externe stable au niveau de l'entreprise/tenant et appliquez votre propre contrôle d'accès utilisateur au-dessus. Confirmez toujours le mode de stockage dans la Developer Console.

Le fichier binaire reste dans le Google Drive configuré dans UDCShare. La base SQL de l'application ne conserve que les correspondances d'identité et traces d'activité éventuelles.
