# Démo 04 — OAuth 2.0 + API fichiers UDCShare

Cette démo associe deux mécanismes distincts : OAuth / OpenID Connect pour authentifier l'utilisateur et une ressource API fichiers UDCShare pour lire, envoyer, télécharger et supprimer des documents.

## Avant le lancement

1. Consultez https://udcshare.com/api/docs et les sections OAuth / OpenID Connect et API fichiers par projet.
2. Dans la Developer Console UDCShare, créez un projet configuré en mode **OAuth + API** et activez l'API fichiers.
3. Créez un client OAuth lié à ce même projet.
4. Le callback calculé par le serveur est `{APP_BASE_URL}/auth/udcshare/callback`. Enregistrez cette URI exacte une seule fois sur le client OAuth UDCShare.
   En mode Drive individuel, enregistrez aussi `{APP_BASE_URL}/drive/callback` dans l'onglet Google Drive du projet : le client y revient après avoir relié son Google Drive.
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

Les quatre valeurs ont des rôles distincts. Les deux secrets restent côté serveur. Le navigateur ne reçoit que les réponses utiles de l'application. La démo vérifie la relation projet/client OAuth/ressource API avant de démarrer le flux de connexion.

## Identité externe et stockage

Le mode `UDCSHARE_DRIVE_MODE=individual` dérive un `X-External-User-ID` opaque et stable à partir du `sub` OIDC vérifié. Pour un Drive entreprise partagé, configurez `UDCSHARE_DRIVE_MODE=enterprise` et fournissez un `UDCSHARE_ENTERPRISE_EXTERNAL_USER_ID` stable au niveau de l'entreprise/tenant ; le serveur ne prend jamais cet identifiant dans un champ candidat. Dans les deux cas, votre application doit appliquer ses propres règles d'accès. Confirmez le mode de stockage dans la Developer Console.

Le fichier binaire reste dans le Google Drive configuré dans UDCShare. La démo permet de lister, envoyer, télécharger et supprimer les fichiers. La base SQL de l'application ne conserve que les correspondances d'identité et traces d'activité éventuelles.

Le magasin de session de ce starter utilise le stockage mémoire par défaut d'Express. Remplacez-le par PostgreSQL ou Redis en production, activez HTTPS, configurez une durée de session adaptée et vérifiez la politique de conservation des jetons.
