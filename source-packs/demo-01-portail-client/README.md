# Démo 01 — Portail de gestion des fichiers UDCShare

Ce paquet est un exemple autonome de portail web qui permet à une personne authentifiée dans votre application de consulter, envoyer, télécharger et supprimer les fichiers accessibles par une ressource API UDCShare.

## Contenu

- `public/index.html` : interface HTML du portail.
- `public/app.css` : styles propres au portail.
- `public/app.js` : logique navigateur ; aucune clé secrète n'y figure.
- `server.js` : backend Express qui appelle l'API UDCShare.
- `database/schema.sql` : tables facultatives pour préférences et journal d'activité. Les fichiers binaires ne sont jamais stockés dans cette base.
- `.env.example` : paramètres à fournir au serveur.
- `PROMPT-IA.md` : prompt autonome pour demander à une IA de reconstruire et adapter ce portail.

## Prérequis

- Node.js 20 ou plus récent.
- Un projet UDCShare et une ressource API fichiers créés dans la Developer Console.
- Une clé API autorisée à lire, écrire et supprimer les fichiers nécessaires au portail.
- Un Google Drive connecté selon le mode de stockage choisi dans UDCShare.

## Démarrage

1. Copiez `.env.example` vers `.env` et renseignez les paramètres côté serveur.
2. Exécutez `npm install`.
3. Exécutez `npm start`.
4. Ouvrez `http://localhost:3000`.

La démo est volontairement mono-tenant : elle utilise une connexion API configurée sur le serveur. Pour une application multi-entreprises, stockez les identifiants de chaque entreprise dans une configuration chiffrée côté serveur et sélectionnez-les à partir de la session authentifiée. Ne prenez jamais `X-External-User-ID` dans un champ libre envoyé par le navigateur.

## Appels UDCShare utilisés

- `GET /apps/{clientId}/status` — état de la ressource.
- `GET /apps/{clientId}/files` — liste des fichiers.
- `GET /stats` et `GET /usage` — statistiques et consommation.
- `POST /apps/{clientId}/files` — dépôt multipart, champ `file`.
- `GET /apps/{clientId}/files/{fileId}/download` — téléchargement.
- `DELETE /apps/{clientId}/files/{fileId}` — suppression.

Le backend transmet `X-API-Key` et `X-External-User-ID`. La clé reste côté serveur. L'identifiant externe doit être stable, opaque et lié à l'utilisateur réellement authentifié par votre application.

## Base de données

Le fichier SQL fourni est un exemple pour les préférences locales et l'audit. UDCShare conserve les fichiers dans le Google Drive associé au projet ; votre base ne doit enregistrer que les métadonnées métier dont votre application a besoin et les identifiants de fichiers retournés par l'API.

## Production

Ajoutez votre authentification, l'autorisation par utilisateur, une protection CSRF adaptée, une limitation de débit, une politique de conservation et des validations de taille/type côté serveur. Configurez les permissions minimales nécessaires. Ne mettez jamais une clé API dans HTML, CSS, JavaScript navigateur, un dépôt Git ou une archive publique.
