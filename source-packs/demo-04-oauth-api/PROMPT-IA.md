# PROMPT IA — Recréer une application OAuth + API fichiers UDCShare (démo 04)

Construis un projet autonome qui permet à un utilisateur de se connecter avec UDCShare, puis de consulter, envoyer et supprimer les fichiers autorisés d'une ressource API liée au même projet UDCShare. Ne copie pas la plateforme NOVATECH et n'essaie pas d'accéder à son code.

## Recherche et vérification obligatoires

1. Ouvre https://udcshare.com/api/docs.
2. Lis les spécifications OAuth 2.0 / OpenID Connect et API fichiers par projet.
3. Consulte la Developer Console UDCShare pour comprendre la configuration projet OAuth + API, le client OAuth, l'API files, les scopes, le Drive, l'environnement, les quotas et la ressource liée.
4. Vérifie dans la doc les endpoints d'autorisation, de token, userinfo, JWKS, vérification du client OAuth, vérification de ressource API, list/upload/download/delete.
5. Vérifie que le `api_client_id` renvoyé par la validation appartient au même projet que le client OAuth. Ne te contente pas de vérifier que chaque secret fonctionne isolément.
6. N'invente aucune route ou réponse. Si une information manque, signale le point.

## Règles de séparation des identifiants

- Client ID OAuth et Client Secret OAuth : authentification du client.
- `api_client_id` : identifiant de la ressource API.
- Clé API privée : secret d'accès à cette ressource.
- Ne remplace jamais la clé API par le Client Secret, ni l'inverse.
- Les deux secrets sont stockés côté serveur, chiffrés au repos dans une configuration multi-tenant.
- Le callback est calculé depuis la configuration canonique du serveur et enregistré une seule fois dans UDCShare ; ne demande pas à l'utilisateur de le recopier dans plusieurs formulaires.

## Fonctionnalités

- Connexion OAuth réelle avec state, nonce, PKCE et validation signature/claims.
- Profil UDCShare via UserInfo.
- Liste des fichiers appartenant au périmètre autorisé de l'utilisateur.
- Dépôt multipart via le backend.
- Téléchargement contrôlé.
- Suppression avec confirmation.
- États de chargement, erreurs API, quotas et permissions.
- Journalisation des actions sans secrets ni jetons.

## Identité et stockage

Dérive `X-External-User-ID` à partir de l'identité OIDC vérifiée ou du tenant authentifié ; elle doit être stable et opaque. Choisis Drive individuel ou Drive entreprise selon le besoin réel. Pour centraliser les fichiers d'une entreprise, utilise un tenant stable et vérifie les droits utilisateur dans ton application. Ne prends pas l'identité externe depuis un input libre.

En Drive individuel, prévois « Relier mon Google Drive » : ton serveur appelle `POST https://udcshare.com/oauth/google/external/authorize` avec la clé API (client_id, external_user_id, redirect_uri, state), redirige vers `authorization_url`, puis compare `state` au retour. L'adresse de retour doit être enregistrée dans l'onglet Google Drive du projet.

Les octets restent dans le Google Drive connecté à UDCShare. N'ajoute pas de stockage de fichiers parallèle dans PostgreSQL.

## Livrables

- HTML, CSS, JavaScript et backend.
- `.env.example`, SQL d'exemple, README et tests.
- Une table expliquant chaque secret et identifiant.
- Une liste des endpoints et scopes effectivement confirmés dans la documentation.
- Instructions de configuration Developer Console et déploiement.

Le résultat doit être un petit starter indépendant et compréhensible. Il ne doit pas contenir le compte, les routes internes, le stockage de secrets ou la plateforme NOVATECH.