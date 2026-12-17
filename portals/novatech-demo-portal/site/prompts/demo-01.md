# PROMPT IA — Reconstruire le portail client UDCShare (démo 01)

Agis comme un architecte full-stack senior et construis, dans un nouveau dépôt indépendant, un portail web de gestion de fichiers qui utilise réellement l'API développeur UDCShare. Ne cherche pas à copier le code source de NOVATECH ni à accéder à sa plateforme. Tu dois reconstruire le produit à partir de ce prompt et des sources officielles UDCShare.

## Étape 1 — Recherche obligatoire avant de coder

1. Ouvre la documentation officielle : https://udcshare.com/api/docs
2. Lis les sections API fichiers par projet, authentification par clé API, statuts, liste des fichiers, dépôt, téléchargement, suppression, statistiques, quotas, pagination et erreurs.
3. Consulte la Developer Console UDCShare avec l'accord du propriétaire du projet. Identifie les informations réellement disponibles : propriétaire, projet, ressource API, mode de stockage, environnement, version API, permissions et quotas.
4. Ne devine aucun endpoint, paramètre, champ de réponse ou scope. Si une information ne figure pas dans la documentation ou dans la console, signale-la et demande une vérification plutôt que d'inventer.
5. Fais la différence entre l'identifiant public `api_client_id` et la clé API privée. La clé est un secret serveur.

## Objectif fonctionnel

Construis un portail responsive qui permet à un utilisateur authentifié de :
- voir l'état de sa ressource UDCShare ;
- consulter les fichiers accessibles à son identité externe ;
- envoyer un ou plusieurs fichiers selon les limites et le quota du projet ;
- télécharger un fichier ;
- supprimer un fichier après confirmation explicite ;
- voir des statistiques et l'utilisation/quota lorsque les endpoints et permissions le permettent ;
- filtrer et paginer les résultats si la documentation expose ces capacités.

Le portail ne doit pas stocker les octets des fichiers dans sa propre base. Les fichiers restent sur le Google Drive autorisé dans UDCShare. La base locale peut conserver les préférences, métadonnées métier et traces d'activité, sans dupliquer le stockage.

## Architecture imposée

- Frontend HTML/CSS/JavaScript ou framework adapté.
- Backend serveur (Node.js/Express accepté).
- Tous les appels nécessitant `X-API-Key` passent par le backend.
- Le navigateur ne reçoit jamais la clé API.
- `X-External-User-ID` est dérivé d'une identité déjà authentifiée dans l'application, opaque, stable et non modifiable depuis le formulaire.
- La configuration API est séparée de l'authentification des utilisateurs du portail.
- Utilise les scopes/permissions minimaux nécessaires et confirme-les dans la Developer Console.
- Ne construis pas une fausse API locale pour simuler les fichiers : les actions du portail doivent appeler UDCShare pour de vrai.

## Expérience et sécurité

Prévois états vides, chargement, erreurs lisibles, confirmation de suppression, indication de taille, limite de taille, formats permis et retours API. Ajoute contrôle de type/taille côté serveur, limitation de débit, CSRF adapté à l'authentification, protection des routes et journalisation sans secret. En mode multi-entreprise, associe chaque session à sa propre ressource et stocke les clés chiffrées côté serveur.

## Livrables obligatoires

1. Code source HTML, CSS, JavaScript et backend.
2. `.env.example` sans aucun vrai secret.
3. `database/schema.sql` avec les seules tables locales vraiment utiles ; explique pourquoi les octets des fichiers restent dans Drive.
4. README avec installation, configuration de la ressource dans UDCShare, permissions, lancement, tests et déploiement.
5. Tests des routes backend et des erreurs API.
6. Schéma d'architecture et tableau des endpoints effectivement documentés.

Commence par résumer les endpoints et permissions confirmés par la documentation UDCShare, puis propose l'architecture et code. Si la documentation ne confirme pas un comportement, ne l'invente pas. Le résultat doit être un petit projet autonome, pas la plateforme NOVATECH et pas une copie du code NOVATECH.
