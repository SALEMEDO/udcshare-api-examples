# Démo 05 — Portail de recrutement et Dropzone multi-documents

Ce projet autonome montre comment construire une campagne de recrutement complète avec plusieurs modèles de formulaires, des pièces jointes variables, des questions, des statistiques et un suivi des dossiers.

## Modèles intégrés

- **Offre d'emploi** : CV, lettre de motivation facultative, diplômes/attestations ; expérience, disponibilité, compétences et prétention salariale.
- **Stage professionnel** : CV, lettre de motivation, attestation d'études, convention facultative ; établissement, filière, niveau, durée et date souhaitée.
- **Recrutement marketing** : CV, portfolio, lettre facultative ; expérience, outils, proposition de campagne, public cible, message et indicateurs.
- **Candidature spontanée** : CV, lettre de présentation, portfolio facultatif ; service souhaité, fonction, compétences et disponibilité.
- **Concours ou sélection** : pièce d'identité, diplôme, CV facultatif ; numéro de dossier, spécialité, qualification et centre souhaité.
- **Formulaire personnalisé** : permet de partir de pièces et questions de base et d'adapter le formulaire.

Les modèles sont des points de départ modifiables. Le responsable choisit les pièces activées, les rend obligatoires ou facultatives et peut ajuster/ajouter des questions. Les candidatures déjà reçues conservent la copie de leur schéma de questions.

## Architecture

- `public/manager.html` : connexion et tableau de bord recruteur.
- `public/manager.js` : configuration des campagnes, tableau des dossiers, évaluations, export CSV.
- `public/candidate.html` et `public/candidate.js` : formulaire public en étapes, pièces et questions dynamiques.
- `server.js` : authentification recruteur, validation, base PostgreSQL, upload/download UDCShare.
- `database/schema.sql` : tables métier et index.
- `PROMPT-IA.md` : prompt autonome pour reconstruire un système similaire en consultant d'abord les sources UDCShare.

## Prérequis

- Node.js 20+.
- PostgreSQL (Supabase Postgres ou serveur privé).
- Ressource API UDCShare en mode **Drive entreprise** pour centraliser les dossiers.
- Clé API autorisant au minimum `files:write` et `files:read`.
- HTTPS en production.

## Installation

1. Créez une base PostgreSQL et exécutez `database/schema.sql`.
2. Copiez `.env.example` vers `.env`.
3. Générez un hash de mot de passe bcrypt pour le compte recruteur et configurez `RECRUITER_EMAIL` et `RECRUITER_PASSWORD_HASH`.
4. Créez une ressource API dans UDCShare Developer Console, choisissez le mode Drive entreprise, connectez le Drive de l'entreprise et générez une clé privée avec les autorisations fichiers nécessaires.
5. Renseignez `UDCSHARE_API_CLIENT_ID` et `UDCSHARE_API_KEY` dans le serveur uniquement.
6. Exécutez `npm install`, puis `npm start`.
7. Ouvrez `http://localhost:3000/manager.html`. Le recruteur crée une campagne et partage le lien candidat.

## Parcours

1. Le recruteur choisit un modèle, nomme l'offre, configure ses pièces et ses questions, puis publie.
2. Le candidat ouvre le lien public sans créer de compte Google ou NOVATECH, remplit ses informations, répond aux questions et envoie les documents demandés.
3. Le backend valide chaque document et le transmet via `POST /apps/{clientId}/files`.
4. La base enregistre les réponses et les identifiants de fichiers retournés par UDCShare. Elle ne stocke aucun binaire.
5. Le recruteur voit les dossiers, télécharge chaque pièce via le backend, attribue une étape et une note, ajoute des notes privées et exporte un CSV.

## Étapes de recrutement

Reçu → En examen → Présélectionné → Épreuve → Entretien → Offre → Recruté / Non retenu.

Le modèle marketing inclut des questions métier de première évaluation. Pour un processus plus poussé, ajoutez une étape distincte d'épreuve après présélection et définissez les modalités, échéances et critères avant de demander du travail aux candidats.

## Protection et limites

- Les secrets UDCShare ne quittent jamais le serveur.
- Le lien candidat est un jeton aléatoire dont seul le hash est conservé.
- Les routes de gestion et de téléchargement sont protégées par la session recruteur.
- Les fichiers sont contrôlés en extension et taille, et un honeypot anti-robot est inclus.
- Le consentement est daté ; définissez une politique de confidentialité, de conservation et de suppression adaptée au droit applicable.
- Le rate limit inclus est un garde-fou de démonstration. En production, utilisez une solution distribuée, CAPTCHA et une politique anti-abus robuste.
- Le starter prévoit un compte recruteur unique. Pour plusieurs entreprises ou recruteurs, ajoutez un vrai modèle multi-tenant et des contrôles d'accès par organisation.
- Chaque document est limité par défaut à 15 Mo et huit documents maximum par dossier.

## Stockage

Les CV, lettres et pièces restent dans le Google Drive associé à UDCShare. PostgreSQL conserve uniquement les identités, réponses, métadonnées et références des fichiers. Ne stockez jamais la clé API dans le navigateur ni dans Git.
